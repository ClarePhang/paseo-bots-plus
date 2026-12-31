import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { parse as parseYaml } from "yaml";

const root = path.resolve(import.meta.dirname, "..");

function readText(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

function listTsFiles(dirRel: string): string[] {
  const abs = path.join(root, dirRel);
  const out: string[] = [];
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dirRel, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(rel));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

/** 宿主 esbuild 编译插件服务端时 external 并由 bundle-evaluator 注入的包（compiler-esbuild.ts: SERVER_HOST_MODULES）。 */
const HOST_PROVIDED_PACKAGES = new Set(["zod", "@getpaseo/plugin"]);

function rootPackage(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

test("生产依赖守卫：服务端/共享代码的非宿主裸包 import 必须声明在 package.json dependencies", () => {
  const pkg = JSON.parse(readText("package.json")) as { dependencies?: Record<string, string> };
  const declared = new Set(Object.keys(pkg.dependencies ?? {}));
  const files = ["index.server.ts", ...listTsFiles("server"), ...listTsFiles("shared")];
  const importRe = /(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g;
  const missing: string[] = [];
  for (const file of files) {
    const src = readText(file);
    for (const m of src.matchAll(importRe)) {
      const spec = m[1]!;
      if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:")) continue;
      const rootPkg = rootPackage(spec);
      if (HOST_PROVIDED_PACKAGES.has(rootPkg) || declared.has(rootPkg)) continue;
      missing.push(`${file}: ${spec}`);
    }
  }
  assert.deepEqual(missing, [], `以下包未声明在 dependencies 且非宿主 external（干净安装会解析失败）：${missing.join(", ")}`);
});

test("发布版本与文档一致：manifest requirements.paseo 在 README/OVERVIEW 同步且不含过期版本上限", () => {
  const manifest = JSON.parse(readText("paseo-plugin.json")) as {
    requirements: { paseo: string };
    icon: string;
    media?: string[];
    translations?: Record<string, { media?: string[] }>;
  };
  assert.match(manifest.requirements.paseo, /^>=\d+\.\d+\.\d+$/);
  for (const doc of ["README.md", "README.zh-CN.md", "OVERVIEW.md", "OVERVIEW.zh-CN.md"]) {
    const text = readText(doc);
    assert.ok(text.includes(manifest.requirements.paseo), `${doc} 未声明 manifest 的 Paseo 版本要求 ${manifest.requirements.paseo}`);
    assert.ok(!text.includes("<0.19.0"), `${doc} 仍残留过期的 <0.19.0 版本上限`);
  }

  const iconAbs = path.join(root, manifest.icon);
  assert.ok(existsSync(iconAbs), `manifest icon 不存在: ${manifest.icon}`);
  const media = [...(manifest.media ?? []), ...Object.values(manifest.translations ?? {}).flatMap((t) => t.media ?? [])];
  for (const rel of media) {
    assert.ok(existsSync(path.join(root, rel)), `manifest media 文件不存在: ${rel}`);
  }
});

test("开源门面完整：CI workflow YAML 合法且覆盖核心门禁，README 本地相对链接与截图文件存在", () => {
  const ci = readText(".github/workflows/ci.yml");
  for (const cmd of ["npm run typecheck", "npm test", "scripts/check-i18n.mjs", "npm run design-check", "scripts/check-redaction.mjs"]) {
    assert.ok(ci.includes(cmd), `CI workflow 缺少门禁步骤: ${cmd}`);
  }
  // 真实 YAML 解析守卫：防止 run: 内联脚本中的 ": " 或引号导致 workflow 在 GitHub 0s 解析失败
  const parsed = parseYaml(ci, { version: "1.2" }) as { on?: Record<string, unknown>; jobs?: Record<string, { steps: { run?: unknown }[] }> };
  assert.ok(parsed.on && "push" in parsed.on, "CI workflow 缺 push 触发器");
  assert.ok(parsed.jobs && Object.keys(parsed.jobs).length >= 2, "CI workflow 应至少包含 verify 与 manifest-build 两个 job");
  for (const [jobName, job] of Object.entries(parsed.jobs ?? {})) {
    for (const step of job.steps) {
      if (step.run !== undefined) assert.equal(typeof step.run, "string", `${jobName} 的 run 步骤必须是字符串`);
    }
  }
  for (const doc of ["README.md", "README.zh-CN.md"]) {
    const text = readText(doc);
    const linkRe = /\]\((?!https?:|#|mailto:)([^)#\s]+)(?:#[^)]*)?\)/g;
    for (const m of text.matchAll(linkRe)) {
      const rel = decodeURIComponent(m[1]!);
      assert.ok(existsSync(path.join(root, rel)), `${doc} 存在失效的本地链接: ${rel}`);
    }
  }
});

test("上架 overview 契约：英文 OVERVIEW.md 与中文 OVERVIEW.zh-CN.md 配对且不含官方拒收的安装命令字面量", () => {
  for (const doc of ["OVERVIEW.md", "OVERVIEW.zh-CN.md"]) {
    assert.ok(existsSync(path.join(root, doc)), `缺少上架说明文件: ${doc}`);
    const text = readText(doc);
    assert.doesNotMatch(
      text,
      /\bpaseo plugin add\b|\bnpm install\b|\bnpm i\b/,
      `${doc} 含官方 publication validator 拒收的安装命令字面量（安装说明只放 README）`,
    );
    assert.doesNotMatch(text, /\bQ\d+\b/, `${doc} 含内部问题编号`);
    assert.ok(text.includes("daemon.manage") || text.includes("Owner"), `${doc} 未声明 Owner-only RPC 权限边界`);
  }
});

test("manifest 构建契约：无运行时依赖时不声明多余 build，有运行时依赖时必须声明锁文件安装命令", () => {
  const manifest = JSON.parse(readText("paseo-plugin.json")) as { build?: string[][] };
  const pkg = JSON.parse(readText("package.json")) as { dependencies?: Record<string, string> };
  const runtimeDeps = Object.keys(pkg.dependencies ?? {});
  const build = manifest.build ?? [];
  if (runtimeDeps.length === 0) {
    assert.deepEqual(build, [], "运行时无第三方依赖时不应要求安装期 build（只用宿主库的插件无需 preparation command）");
  } else {
    assert.deepEqual(build, [["npm", "ci", "--omit=dev", "--ignore-scripts"]], "存在运行时依赖时必须锁定 npm ci --omit=dev 安装步骤");
  }
  const ci = readText(".github/workflows/ci.yml");
  assert.ok(ci.includes("paseo-plugin.json") && ci.includes("runtime dependencies"), "CI 需校验 manifest build 与运行时依赖的一致性");
});

test("D1-A 占位 flag 退役：矩阵与 UI 无残留，roadmap 承接未来方向", () => {
  const retired = ["F22", "F27", "F28", "F29", "F30", "F32"];
  const flagsSource = readText("shared/flags.ts");
  for (const id of retired) assert.ok(!flagsSource.includes(`id: "${id}"`), `${id} 仍在 flag 矩阵`);
  assert.ok(!readText("client/flags-settings.tsx").includes("flags.preview.title"), "全局 Flags 页仍渲染占位预览卡");
  assert.ok(!readText("client/bots-screen.tsx").includes("flags.preview.title"), "详情 Flags 分区仍渲染占位预览卡");
  assert.ok(!readText("client/editors/access-editor.tsx").includes("access.compatFields.toggle"), "访问控制死字段编辑面未清理");
  const roadmap = readText("docs/roadmap.md");
  for (const id of retired) assert.ok(roadmap.includes(id), `docs/roadmap.md 缺 ${id} 承接记录`);
});
