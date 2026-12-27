/** ① 吸收批 2 测试：O_NOFOLLOW 安全读写、onlyCleanup 技能副本清理（保用户改动）、PASEO_PASSWORD 与 CLI listen 回退。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readRegularFileSafe, readRegularTextSafe } from "../server/file-guard.ts";
import { appendChatLog, chatLogsDir, readChatLog } from "../server/logs.ts";
import { addSkill, listSkillsDetailed, materializeSkills, reviewSkill, enableSkill } from "../server/library.ts";
import { memoryPaths } from "../server/memory.ts";
import { localAuthExtras, resolveLocalListen } from "../server/daemon-client.ts";

async function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-b23-"));
}

test("file-guard：正常读通过；符号链接 O_NOFOLLOW 拒绝（ELOOP）且不读目标内容；超限拒绝", async () => {
  const dir = await tmp();
  const secret = path.join(dir, "secret.txt");
  await fs.writeFile(secret, "TOP-SECRET-VALUE");
  const link = path.join(dir, "link.txt");
  await fs.symlink(secret, link);
  await assert.rejects(() => readRegularTextSafe(link, 1024), (e: NodeJS.ErrnoException) => e.code === "ELOOP");

  const big = path.join(dir, "big.txt");
  await fs.writeFile(big, "x".repeat(2048));
  await assert.rejects(() => readRegularFileSafe(big, 1024), /超过.*上限/);
  assert.equal(await readRegularTextSafe(path.join(dir, "missing"), 1024), null);
  assert.equal(await readRegularTextSafe(big, 4096), "x".repeat(2048));
  await fs.rm(dir, { recursive: true, force: true });
});

test("日志写入不跟随符号链接：预置链接文件时 appendChatLog 抛错且不污染目标文件，readChatLog 返回空串", async () => {
  const root = await tmp();
  const mp = memoryPaths("bot-a", root);
  const target = path.join(root, "target.txt");
  await fs.writeFile(target, "KEEP-ME", { mode: 0o644 });
  const dir = chatLogsDir(mp);
  await fs.mkdir(dir, { recursive: true });
  await fs.symlink(target, path.join(dir, "2026-05-01.md"));

  await assert.rejects(() => appendChatLog(mp, "injected line", new Date(2026, 4, 1, 12, 0, 0)));
  assert.equal(await fs.readFile(target, "utf8"), "KEEP-ME", "symlink 目标内容未被追加污染");
  assert.equal(await readChatLog(mp, "2026-05-01"), "", "读取符号链接文件不泄露目标内容");
  await fs.rm(root, { recursive: true, force: true });
});

test("materializeSkills onlyCleanup：清掉本插件未改副本，保留 bot 改过的副本，无清单时不建目录", async () => {
  const lib = await tmp();
  await addSkill(lib, { id: "keep-me", title: "K", body: "original body" });
  await reviewSkill(lib, "keep-me");
  await enableSkill(lib, "keep-me");

  const ws1 = path.join(lib, "ws-clean");
  await materializeSkills(lib, ws1);
  await materializeSkills(lib, ws1, { onlyCleanup: true });
  assert.equal(await fs.readFile(path.join(ws1, ".claude/skills/keep-me/SKILL.md"), "utf8").catch(() => null), null, "onlyCleanup 清掉未改副本");

  const ws2 = path.join(lib, "ws-edited");
  await materializeSkills(lib, ws2);
  await fs.writeFile(path.join(ws2, ".claude/skills/keep-me/SKILL.md"), "bot customized version");
  const r = await materializeSkills(lib, ws2, { onlyCleanup: true });
  assert.equal(r.removed, 0);
  assert.equal(await fs.readFile(path.join(ws2, ".claude/skills/keep-me/SKILL.md"), "utf8"), "bot customized version", "bot 改过的副本不被删");

  const wsEmpty = path.join(lib, "ws-never");
  const r3 = await materializeSkills(lib, wsEmpty, { onlyCleanup: true });
  assert.equal(r3.removed, 0);
  assert.equal(await fs.stat(path.join(wsEmpty, ".claude")).catch(() => null), null, "无历史清单时不创建 .claude 目录");

  // listSkillsDetailed 对 symlink 正文返回空且不读目标
  await addSkill(lib, { id: "lnk-skill", title: "L", body: "real" });
  const outside = path.join(lib, "outside-secret.md");
  await fs.writeFile(outside, "OUTSIDE-SECRET");
  const skillMd = path.join(lib, "skills", "lnk-skill", "SKILL.md");
  await fs.unlink(skillMd);
  await fs.symlink(outside, skillMd);
  const list = await listSkillsDetailed(lib);
  const lnk = list.find((s) => s.id === "lnk-skill")!;
  assert.equal(lnk.body, "");
  assert.equal(lnk.reviewCurrent, false);
  await fs.rm(lib, { recursive: true, force: true });
});

test("daemon 连接认证：PASEO_PASSWORD 非空透传 password、空白省略；resolveLocalListen 主路径与 CLI 回退", async () => {
  assert.deepEqual(localAuthExtras({ PASEO_PASSWORD: "  s3cret-pass  " } as NodeJS.ProcessEnv), { password: "s3cret-pass" });
  assert.deepEqual(localAuthExtras({ PASEO_PASSWORD: "   " } as NodeJS.ProcessEnv), {});
  assert.deepEqual(localAuthExtras({} as NodeJS.ProcessEnv), {});

  const home = await tmp();
  // 1) paseo.pid 主路径直接命中，不调用 CLI
  await fs.writeFile(path.join(home, "paseo.pid"), JSON.stringify({ pid: 777, listen: "127.0.0.1:17001", serverId: "srv_1" }));
  let called = 0;
  const r1 = await resolveLocalListen(home, { runStatus: async () => { called += 1; return {}; } });
  assert.deepEqual(r1, { listen: "127.0.0.1:17001", serverId: "srv_1", pid: 777 });
  assert.equal(called, 0);

  // 2) paseo.pid 缺 listen → 回落 CLI status 的 unix socket
  await fs.writeFile(path.join(home, "paseo.pid"), JSON.stringify({ pid: 777 }));
  const r2 = await resolveLocalListen(home, {
    runStatus: async () => ({ listen: "/run/user/1000/paseo.sock", connectedDaemon: "reachable" }),
  });
  assert.deepEqual(r2, { listen: "/run/user/1000/paseo.sock", serverId: null, pid: null });

  // 3) CLI 也不可达 → 抛带两段原因的错误
  await assert.rejects(
    resolveLocalListen(home, { runStatus: async () => ({ listen: "127.0.0.1:1", connectedDaemon: "not_probed" }) }),
    /CLI status 回落亦失败/,
  );
  await fs.rm(home, { recursive: true, force: true });
});
