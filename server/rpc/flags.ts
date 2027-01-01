// server/rpc/flags.ts
/** A1 领域拆分：flags.list / flags.set（含 F21/F33/F12 kill-switch 联动）——自 index.server.ts 纯移动。 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { flagsListRpc, flagsSetRpc } from "../../shared/contracts.ts";
import { FLAGS, FLAG_BY_ID } from "../../shared/flags.ts";
import { computeFlags } from "../flag-engine.ts";
import { loadHostFlags, saveHostFlag } from "../host-flags.ts";
import { getBot, setBotFlagOverride } from "../registry.ts";
import type { RpcHandlerDeps } from "./context.ts";
import { bizError } from "../../shared/biz-error.ts";

export function registerFlagsRpc(server: PluginServerContext, deps: RpcHandlerDeps): void {
  const { hostFlags, registryDir, hostFlagsFile, auditMutation, usageWrite } = deps;

  server.handle(flagsListRpc, async ({ botId }) => {
    const host = await hostFlags();
    const botFlags = botId ? (await getBot(registryDir, botId, host))?.bot.flags ?? {} : {};
    return {
      flags: computeFlags(botFlags, host, FLAGS).map((s) => ({
        id: s.id,
        // requested 为解析序 bot ?? host ?? 默认的真实请求态（不叠 requires 闭包），避免 UI 开关把未生效误显示成已关闭。
        requested: botFlags[s.id] ?? host[s.id] ?? (FLAGS.find((d) => d.id === s.id)?.default === "on"),
        effective: s.effective,
        source: s.source,
        requiresUnmet: s.requiresUnmet,
      })),
    };
  });

  server.handle(flagsSetRpc, async ({ scope, botId, id, value }) => {
    if (!FLAG_BY_ID.has(id)) throw bizError("E_FLAG_UNKNOWN", `未知 flag：${id}`, { id });
    // M2（2026-11-30 全量审查）：F11 锁死——审计先于动作是铁律 5，允许显式 off 等于给绕过面留门
    // （flags.md off 语义改为"不允许关闭"；value=null 清覆盖回落默认 on 仍允许）。
    if (id === "F11" && value === false) throw bizError("E_F11_FORCE_OFF", "F11 审计为铁律（先于动作+哈希链），不允许显式关闭");
    if (scope !== "host" && !botId) throw new Error("scope=bot 需要 botId");
    const previous = scope === "host"
      ? (await loadHostFlags(hostFlagsFile))[id] ?? null
      : (await getBot(registryDir, botId ?? "", {}))?.bot.flags[id] ?? null;
    // M18：所有子步骤（flag 写 + F12 清理）在 auditMutation 内完成，子审计先于父 result(ok:true) 落盘。
    const result = await auditMutation("flags.set", { scope, botId: botId ?? null, id, value, previous }, async () => {
      if (scope === "host") {
        const updated = await saveHostFlag(hostFlagsFile, id, value);
        if (id === "F12") {
          await deps.cleanupF12InactiveSkillsSafe("host", botId ?? null, "flags.set.F12").catch((e) =>
            console.warn("[skills] F12 关闭清理副本失败：", String(e).slice(0, 120)),
          );
        }
        return { ok: value === null ? !(id in updated) : updated[id] === value };
      }
      const bot = await setBotFlagOverride(registryDir, botId!, id, value);
      if (id === "F12") {
        await deps.cleanupF12InactiveSkillsSafe("bot", botId ?? null, "flags.set.F12").catch((e) =>
          console.warn("[skills] F12 关闭清理副本失败：", String(e).slice(0, 120)),
        );
      }
      return { ok: value === null ? !(id in bot.flags) : bot.flags[id] === value };
    });
    await usageWrite({ flag: id, botId: scope === "host" ? "__host__" : botId ?? "__host__", event: value === true ? "enabled" : value === false ? "disabled" : "cleared", value: { scope, previous } });
    // F21 运行时 kill-switch：OFF → 关监听器；ON → 签发+启动（§3.2 OFF=不建端口/不注册桥）。
    if (scope === "host" && id === "F21") {
      if (value === true) {
        await deps.startWebhook().catch((error) => console.warn("[webhook] 重启失败：", String(error).slice(0, 120)));
      } else {
        await deps.stopWebhook();
      }
    }
    // F33 运行时 kill-switch：host F33 不再生效 → 收掉 relay 监听端口（否则可见工具虽空但端口常驻）。
    if (scope === "host" && id === "F33") {
      const hostF33 = computeFlags({}, await hostFlags()).find((f) => f.id === "F33")?.effective ?? false;
      if (!hostF33) await deps.relay.close().catch((error) => console.warn("[relay] 关闭失败：", String(error).slice(0, 120)));
    }
    deps.syncImTargetsSafe(`flags.set.${scope}`);
    return result;
  });
}
