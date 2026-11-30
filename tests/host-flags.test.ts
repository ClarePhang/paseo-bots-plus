/** M1（2026-11-30 全量审查）：host flags.json 的 read-modify-write 并发串行化——
 *  多 client 并发 flags.set(host) 不同 flag 时不得整份覆盖丢 flag。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hostFlagsFile, loadHostFlags, saveHostFlag } from "../server/host-flags.ts";

function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-hostflags-"));
}

test("saveHostFlag：串行追加/删除单个 flag", async () => {
  const root = await tmpRoot();
  const file = hostFlagsFile(root);
  await saveHostFlag(file, "F10", false);
  await saveHostFlag(file, "F21", true);
  assert.deepEqual(await loadHostFlags(file), { F10: false, F21: true });
  await saveHostFlag(file, "F21", null);
  assert.deepEqual(await loadHostFlags(file), { F10: false });
});

test("M1 并发 saveHostFlag：10 个不同 flag 并发写全部落盘（无整份覆盖）", async () => {
  const root = await tmpRoot();
  const file = hostFlagsFile(root);
  const ids = Array.from({ length: 10 }, (_, i) => `F${String(i + 1).padStart(2, "0")}`);
  await Promise.all(ids.map((id) => saveHostFlag(file, id, true)));
  const flags = await loadHostFlags(file);
  for (const id of ids) assert.equal(flags[id], true, `${id} 不被并发覆盖丢失`);
  assert.equal(Object.keys(flags).length, 10);
});
