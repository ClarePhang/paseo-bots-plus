import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerLibraryRpc } from "../server/rpc/library.ts";
import type { RpcHandlerDeps } from "../server/rpc/context.ts";
import { appendAudit } from "../server/audit.ts";
import { librarySkillsImportRpc } from "../shared/contracts.ts";
import { bizError, clipBizMessage, parseBizErrorTag } from "../shared/biz-error.ts";
import { registerLocale, setActiveLocale } from "../shared/locales.ts";
import { localizeServerError } from "../client/srv-error-i18n.ts";

registerLocale("zh-CN", JSON.parse(await fs.readFile(path.resolve(import.meta.dirname, "../shared/i18n/zh-CN.json"), "utf8")));
registerLocale("en", JSON.parse(await fs.readFile(path.resolve(import.meta.dirname, "../shared/i18n/en.json"), "utf8")));

function makeDeps(root: string): RpcHandlerDeps {
  const auditDir = path.join(root, "audit");
  const libraryDir = path.join(root, "library");
  const auditMutation = async <T>(action: string, payload: Record<string, unknown>, fn: () => Promise<T>): Promise<T> => {
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "intent", payload });
    try {
      const result = await fn();
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ok: true } });
      return result;
    } catch (error) {
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ok: false } });
      throw error;
    }
  };
  return { auditDir, libraryDir, f12On: async () => true, auditMutation } as unknown as RpcHandlerDeps;
}

type ImportFn = (input: { source: string; selected?: string[] }) => Promise<{ imported: unknown[]; skipped: Array<{ id: string; reason: string }>; revision: string | null }>;

function captureImportHandler(deps: RpcHandlerDeps): ImportFn {
  const handlers: ImportFn[] = [];
  const server = {
    handle(def: { name: string }, fn: unknown) {
      if (def.name === librarySkillsImportRpc.name) handlers.push(fn as ImportFn);
    },
  } as unknown as PluginServerContext;
  registerLibraryRpc(server, deps);
  assert.equal(handlers.length, 1, "library.skills.import handler 未注册");
  return handlers[0]!;
}

async function readFetchAuditRows(auditDir: string) {
  const days = await fs.readdir(auditDir);
  const rows: Array<{ action: string; phase?: string; payload: { ok?: boolean } }> = [];
  for (const d of days) {
    const raw = await fs.readFile(path.join(auditDir, d, `${d}.jsonl`), "utf8");
    for (const line of raw.split("\n").filter(Boolean)) rows.push(JSON.parse(line));
  }
  return rows.filter((r) => r.action === "library.skills.fetch");
}

test("library.skills.import：URL 校验失败写 intent + ok:false result 审计配对，报错在英文界面本地化", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-skill-rpc-fail-"));
  try {
    const fn = captureImportHandler(makeDeps(root));
    const caught: Error[] = [];
    await assert.rejects(fn({ source: "http://evil.example/x" }), (err: unknown) => {
      assert.ok(err instanceof Error);
      caught.push(err);
      return /技能来源不符合 URL 白名单/.test(err.message);
    });
    const rows = await readFetchAuditRows(path.join(root, "audit"));
    assert.equal(rows.length, 2);
    assert.equal(rows[0]!.phase, "intent");
    assert.equal(rows[1]!.phase, "result");
    assert.equal(rows[1]!.payload.ok, false);

    setActiveLocale("en");
    assert.match(localizeServerError(caught[0]!.message), /^Skill source violates the URL allowlist/);
    setActiveLocale("zh-CN");
    assert.match(localizeServerError(caught[0]!.message), /^技能来源不符合 URL 白名单/);
  } finally {
    setActiveLocale("zh-CN");
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("skipped reason：BPE 标签经 160 字截断后仍可按英文界面翻译（与 UI 汇总渲染同路径）", () => {
  const longName = `${"a".repeat(60)}-${"b".repeat(60)}`;
  const reason = clipBizMessage(bizError("E_SKILL_RES_COUNT", `技能 ${longName} 附属文件超过 24 个上限`, { name: longName, max: "24" }).message, 160);
  assert.equal(parseBizErrorTag(reason)?.code, "E_SKILL_RES_COUNT");
  try {
    setActiveLocale("en");
    assert.equal(localizeServerError(reason), `Skill ${longName} has more than 24 companion files`);
    assert.equal(localizeServerError(bizError("E_SKILL_SKIP_EXISTS", "技能 id 已存在，未覆盖").message), "Skill id already exists and was not overwritten");
  } finally {
    setActiveLocale("zh-CN");
  }
});
