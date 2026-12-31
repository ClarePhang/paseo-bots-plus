/** 安装形态门禁：外部安装不安装 devDependencies（manifest 无构建准备命令），devDeps（含
 * @getpaseo/client）不存在，daemon 运行时仅注入 `@getpaseo/plugin` + zod。本文件模拟该
 * 最小运行时树加载 server 入口，防止对 `@getpaseo/client` 的运行时静态导入回归——直连必须走
 * 宿主加载（server/daemon-client.ts，沿 paseo-im 先例；版本兼容决策见 docs/research/p0-log.md）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** omit=dev 树：源码复制 + 仅宿主注入包（@getpaseo/plugin + zod）的 node_modules。 */
async function makeOmitDevTree(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bots-plus-install-"));
  await fs.cp(path.join(repo, "index.server.ts"), path.join(root, "index.server.ts"));
  await fs.cp(path.join(repo, "server"), path.join(root, "server"), { recursive: true });
  await fs.cp(path.join(repo, "shared"), path.join(root, "shared"), { recursive: true });
  await fs.mkdir(path.join(root, "node_modules", "@getpaseo"), { recursive: true });
  await fs.symlink(
    path.join(repo, "node_modules", "@getpaseo", "plugin"),
    path.join(root, "node_modules", "@getpaseo", "plugin"),
  );
  await fs.symlink(path.join(repo, "node_modules", "zod"), path.join(root, "node_modules", "zod"));
  return root;
}

const LOAD_OK = (url: string, probe: string) => `const mod = await import(${JSON.stringify(url)}); ${probe};`;

test("omit=dev 安装形态：server 入口在无 @getpaseo/client 的树上可加载", async () => {
  const root = await makeOmitDevTree();
  const url = pathToFileURL(path.join(root, "index.server.ts")).href;
  const probe = `assert.equal(typeof mod.default, "function")`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", LOAD_OK(url, probe)], {
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(run.status, 0, `加载失败：${run.stderr || run.stdout}`);
});

test("omit=dev 安装形态：daemon-client 无 @getpaseo/client 运行时静态导入", async () => {
  const root = await makeOmitDevTree();
  const url = pathToFileURL(path.join(root, "server", "daemon-client.ts")).href;
  const probe = [
    `assert.equal(typeof mod.connectLocalDaemon, "function")`,
    `assert.equal(typeof mod.resolveHostClient, "function")`,
    `assert.equal(typeof mod.installAnchors, "function")`,
    `assert.equal(typeof mod.sharedConnection, "function")`,
  ].join("; ");
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", LOAD_OK(url, probe)], {
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(run.status, 0, `加载失败：${run.stderr || run.stdout}`);
});

test("负向护栏：omit=dev 树确实缺 @getpaseo/client（防假通过）", async () => {
  const root = await makeOmitDevTree();
  const code = `try { await import("@getpaseo/client"); process.exit(0); } catch { process.exit(3); }`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    cwd: root,
    timeout: 30_000,
  });
  assert.equal(run.status, 3, "该树上 @getpaseo/client 意外可解析——门禁环境失真，先修环境");
});

test("installAnchors：PATH 上的 paseo 符号链接经 realpath 解析（fnm/nvm shim 布局）", async () => {
  const { installAnchors, resolveHostClient } = await import("../server/daemon-client.ts");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bots-plus-anchor-"));
  // 真实安装布局：<root>/real/node_modules/@getpaseo/client + <root>/real/bin/paseo
  const nm = path.join(root, "real", "node_modules", "@getpaseo");
  await fs.mkdir(nm, { recursive: true });
  await fs.symlink(path.join(repo, "node_modules", "@getpaseo", "client"), path.join(nm, "client"));
  const entry = path.join(root, "real", "bin", "paseo");
  await fs.mkdir(path.dirname(entry), { recursive: true });
  await fs.writeFile(entry, "#!/usr/bin/env node\n");
  // PATH 上的 shim：<root>/shim/bin/paseo -> 真实入口（fnm/nvm 形态）
  const shimDir = path.join(root, "shim", "bin");
  await fs.mkdir(shimDir, { recursive: true });
  await fs.symlink(entry, path.join(shimDir, "paseo"));

  const anchors = await installAnchors({ PATH: shimDir }, []);
  assert.deepEqual(anchors, [await fs.realpath(entry)], "PATH 锚点必须 realpath（symlink 起点会 MODULE_NOT_FOUND）");
  const resolved = await resolveHostClient(anchors);
  assert.match(resolved.nodeEntry, /@getpaseo[/\\]client/);
});

test("connectLocalDaemon：非回环 listen 在连接前拒绝（paseo.pid 篡改防线）", async () => {
  const { connectLocalDaemon } = await import("../server/daemon-client.ts");
  for (const listen of ["ssh://evil.example", "10.1.2.3:6767", "0.0.0.0:0"]) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "bots-plus-listen-"));
    await fs.writeFile(path.join(root, "paseo.pid"), JSON.stringify({ pid: 12345, listen }));
    await assert.rejects(connectLocalDaemon(root), /回环/, `listen=${listen} 应被拒绝`);
  }
});

test("requirements 只写下界（无 `<` 上界）——daemon 升级不拒装", async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(repo, "paseo-plugin.json"), "utf8")) as {
    requirements?: { paseo?: string };
  };
  const req = manifest.requirements?.paseo ?? "";
  assert.match(req, /^>=/, "requirements.paseo 应为下界语义");
  assert.doesNotMatch(req, /</, "禁止上界——上层兼容由宿主加载 + 验收保证，上界会让 daemon 升级立即拒装");
});

test("@getpaseo/client 保持 devDep——生产树永不打包 client 副本", async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(repo, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(pkg.dependencies?.["@getpaseo/client"], undefined);
  assert.ok(pkg.devDependencies?.["@getpaseo/client"], "typecheck 仍需 client 类型（devDep）");
});

test("server/shared/client 链无任何 @getpaseo/client 导入（type-only 也算）", async () => {
  // daemon 的 client boundary 构建要求所有导入可解析——omit=dev 树上 client 不是注入包，
  // 连 import type 都会编译失败（0.19.1 隔离安装实证）。类型一律走本地派生模块
  // （server/paseo-types.ts / client/host-types.ts）。
  const files: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.tsx?$/.test(entry.name)) files.push(full);
    }
  };
  await walk(path.join(repo, "server"));
  await walk(path.join(repo, "shared"));
  await walk(path.join(repo, "client"));
  files.push(path.join(repo, "index.server.ts"), path.join(repo, "index.client.tsx"));
  // 三种形态全禁：具名 import from、副作用 import、字面量动态 import()
  const FORBIDDEN = /(?:from\s*["']@getpaseo\/client|import\s*\(\s*["']@getpaseo\/client|import\s*["']@getpaseo\/client)/;
  for (const file of files) {
    const source = await fs.readFile(file, "utf8");
    assert.doesNotMatch(
      source,
      FORBIDDEN,
      `${path.relative(repo, file)} 导入了 @getpaseo/client——改走本地派生模块（类型）或宿主加载（运行时）`,
    );
  }
});

test("readDaemonLock：启动竞态有界重试——文件晚写/半写 JSON/缺 listen 均等到就绪", async () => {
  const { readDaemonLock } = await import("../server/daemon-client.ts");
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "daemon-lock-"));
  const file = path.join(home, "paseo.pid");

  // 1) 文件不存在 → 第 2 次轮询写入完整 lock
  let writes = 0;
  const l1 = await readDaemonLock(home, {
    maxWaitMs: 1000,
    intervalMs: 10,
    sleep: async () => {
      writes += 1;
      if (writes === 1) await fs.writeFile(file, JSON.stringify({ pid: 4321, listen: "0.0.0.0:6767" }));
    },
  });
  assert.equal(l1.pid, 4321);

  // 2) 半写 JSON → 后续补齐
  await fs.writeFile(file, "{");
  let n = 0;
  const l2 = await readDaemonLock(home, {
    maxWaitMs: 1000,
    intervalMs: 10,
    sleep: async () => {
      n += 1;
      if (n === 2) await fs.writeFile(file, JSON.stringify({ pid: 99, listen: "127.0.0.1:1234" }));
    },
  });
  assert.equal(l2.listen, "127.0.0.1:1234");

  // 3) 恒缺 listen → 超时抛错（保留可识别前缀）
  await fs.writeFile(file, JSON.stringify({ pid: 99 }));
  await assert.rejects(readDaemonLock(home, { maxWaitMs: 30, intervalMs: 10 }), /等待本地 Paseo daemon 监听信息/);

  // 4) 已就绪 → 零 sleep
  await fs.writeFile(file, JSON.stringify({ pid: 7, listen: "127.0.0.1:1234" }));
  let slept = 0;
  await readDaemonLock(home, { sleep: async () => { slept += 1; } });
  assert.equal(slept, 0, "已就绪时立即返回、不 sleep");
  await fs.rm(home, { recursive: true, force: true });
});
