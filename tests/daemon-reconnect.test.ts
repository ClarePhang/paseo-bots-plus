/** Q4 daemon 重启跨实例凭据恢复与回环边界测试（无真实 daemon，全用临时 home 目录）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readCurrentLocalCredential } from "../server/daemon-client.ts";

const TOKEN_A = "A".repeat(43);
const TOKEN_B = "b".repeat(43);

test("readCurrentLocalCredential：daemon 重启 pid/listen 改变后读取新实例 token，不再因旧实例锁定拒绝", async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "bp-daemon-home-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  await fs.writeFile(path.join(home, "paseo.pid"), JSON.stringify({ pid: 1001, listen: "127.0.0.1:41001" }));
  await fs.writeFile(path.join(home, "local-credential"), `${TOKEN_A}\n`);
  assert.equal(await readCurrentLocalCredential(home), TOKEN_A);

  // 模拟 daemon 重启：pid 与 listen 端口均变化
  await fs.writeFile(path.join(home, "paseo.pid"), JSON.stringify({ pid: 2002, listen: "127.0.0.1:42002" }));
  await fs.writeFile(path.join(home, "local-credential"), TOKEN_B);
  assert.equal(await readCurrentLocalCredential(home), TOKEN_B, "应返回当前新实例的凭据");
});

test("readCurrentLocalCredential：保留 fail-closed 凭据边界（非回环 listen / 坏 token / 缺文件拒绝）", async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "bp-daemon-sec-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  await fs.writeFile(path.join(home, "local-credential"), TOKEN_A);

  // 非回环 listen：防 paseo.pid 篡改把 local-credential 发往远端
  await fs.writeFile(path.join(home, "paseo.pid"), JSON.stringify({ pid: 1, listen: "ssh://evil.example:22" }));
  assert.equal(await readCurrentLocalCredential(home), undefined);
  await fs.writeFile(path.join(home, "paseo.pid"), JSON.stringify({ pid: 1, listen: "10.9.9.9:6767" }));
  assert.equal(await readCurrentLocalCredential(home), undefined);

  // 坏 token 长度
  await fs.writeFile(path.join(home, "paseo.pid"), JSON.stringify({ pid: 1, listen: "127.0.0.1:6767" }));
  await fs.writeFile(path.join(home, "local-credential"), "too-short");
  assert.equal(await readCurrentLocalCredential(home), undefined);

  // 缺 paseo.pid / 缺 credential
  await fs.rm(path.join(home, "paseo.pid"));
  assert.equal(await readCurrentLocalCredential(home), undefined);
  await fs.writeFile(path.join(home, "paseo.pid"), JSON.stringify({ pid: 1, listen: "127.0.0.1:6767" }));
  await fs.rm(path.join(home, "local-credential"));
  assert.equal(await readCurrentLocalCredential(home), undefined);
});
