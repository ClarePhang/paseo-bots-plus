import { useState } from "react";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { Loading, Markdown, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, ScrollView, Text, View } from "react-native";
import { approvalsDecideRpc, approvalsPendingRpc, dreamApplyRpc } from "../shared/contracts.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";

const pollMs = 4_000;

const kindLabels: Record<string, string> = {
  "memory-write": "记忆写回",
  "routine-disabled": "例行停用",
  "fix-script": "脚本修复",
  custom: "自定义",
};

/** apply 结果 reason → 用户文案（E·复核 R1：批准≠已应用，按 reason 如实提示）。 */
function applyReasonText(reason: string): string {
  switch (reason) {
    case "applied":
      return "已写回 MEMORY";
    case "archived-only":
      return "已归档（无索引变更）";
    case "conflict":
      return "MEMORY 已漂移（conflict）——请重新运行 dream";
    case "not-approved":
      return "卡未处于已批准状态";
    case "card-missing":
      return "卡不存在";
    default:
      return `应用失败（${reason}）`;
  }
}

/** UI3：审批卡——pending 全量（含 body）+ kind 区分动作（F08/F11）。
 *  memory-write：批准 → decide → dream.apply（服务端 data 绑定）；apply 失败保留「重试应用」。
 *  其余 kind：确认/关闭（仅改状态，无应用语义）。 */
export function ApprovalsScreen({ theme, layout, client }: PluginScreenProps & { client: PluginClientContext }) {
  const pending = useRpcPoll(client, approvalsPendingRpc, {}, pollMs);
  const [busyCard, setBusyCard] = useState<string | null>(null);
  const [failedApplies, setFailedApplies] = useState<Record<string, { botId: string }>>({});
  const toast = useToast();

  async function decideAndApply(cardId: string, botId: string, approve: boolean, isMemoryWrite: boolean) {
    setBusyCard(cardId);
    try {
      const res = await client.rpc(approvalsDecideRpc, { cardId, approve });
      if (res.status === "already-decided") {
        toast.show("该卡已被处理（刷新后消失）", { variant: "warning" });
        return;
      }
      if (res.status === "not-found") {
        toast.error("卡片不存在");
        return;
      }
      if (!approve) {
        toast.show("已关闭");
        return;
      }
      if (!isMemoryWrite) {
        toast.show("已确认", { variant: "success" });
        return;
      }
      const applied = await client.rpc(dreamApplyRpc, { botId, cardId });
      if (applied.applied || applied.reason === "archived-only") {
        toast.show(applyReasonText(applied.reason), { variant: "success" });
        setFailedApplies((prev) => {
          const { [cardId]: _drop, ...rest } = prev;
          return rest;
        });
      } else {
        toast.error(applyReasonText(applied.reason));
        setFailedApplies((prev) => ({ ...prev, [cardId]: { botId } }));
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      if (isMemoryWrite && approve) setFailedApplies((prev) => ({ ...prev, [cardId]: { botId } }));
    } finally {
      setBusyCard(null);
      pending.refresh();
    }
  }

  async function retryApply(cardId: string, botId: string) {
    setBusyCard(cardId);
    try {
      const applied = await client.rpc(dreamApplyRpc, { botId, cardId });
      if (applied.applied || applied.reason === "archived-only") {
        toast.show(applyReasonText(applied.reason), { variant: "success" });
        setFailedApplies((prev) => {
          const { [cardId]: _drop, ...rest } = prev;
          return rest;
        });
      } else {
        toast.error(applyReasonText(applied.reason));
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyCard(null);
    }
  }

  const cards = pending.data?.cards ?? [];
  const isWrite = (kind: string) => kind === "memory-write";
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 12 }}>
      {pending.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{pending.error}</Text> : null}
      {pending.loading ? <Loading /> : null}
      {!pending.loading && cards.length === 0 && Object.keys(failedApplies).length === 0 && !pending.error ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, paddingVertical: 20 }}>暂无待审批提案卡。</Text>
      ) : null}
      {cards.map((card) => {
        const write = isWrite(card.kind);
        const busy = busyCard !== null;
        return (
          <View key={card.cardId} style={{ backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 14, gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>{card.title}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {kindLabels[card.kind] ?? card.kind} · {card.botId} · {new Date(card.createdAt).toLocaleString()}
            </Text>
            <View style={{ backgroundColor: theme.colors.surface0, borderRadius: 8, padding: 10 }}>
              <Markdown>{card.body || "（无正文）"}</Markdown>
            </View>
            <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${write ? "批准并应用" : "确认"} ${card.title}`}
                disabled={busy}
                onPress={() => void decideAndApply(card.cardId, card.botId, true, write)}
                style={{ flex: 1, backgroundColor: theme.colors.accent, borderRadius: 8, paddingVertical: 10, opacity: busy ? 0.5 : 1 }}
              >
                <Text style={{ color: theme.colors.accentForeground, textAlign: "center", fontSize: 14, fontWeight: "600" }}>
                  {busyCard === card.cardId ? "处理中…" : write ? "批准并应用" : "确认"}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${write ? "拒绝" : "关闭"} ${card.title}`}
                disabled={busy}
                onPress={() => void decideAndApply(card.cardId, card.botId, false, write)}
                style={{ flex: 1, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, paddingVertical: 10, opacity: busy ? 0.5 : 1 }}
              >
                <Text style={{ color: theme.colors.foreground, textAlign: "center", fontSize: 14 }}>{write ? "拒绝" : "关闭"}</Text>
              </Pressable>
            </View>
          </View>
        );
      })}
      {Object.entries(failedApplies)
        .filter(([cardId]) => !cards.some((c) => c.cardId === cardId))
        .map(([cardId, { botId }]) => (
          <View key={cardId} style={{ backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 14, gap: 8, borderWidth: 1, borderColor: theme.colors.statusWarning }}>
            <Text style={{ color: theme.colors.statusWarning, fontSize: 14, fontWeight: "600" }}>已批准 · 应用失败</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{cardId} · {botId}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`重试应用 ${cardId}`}
              disabled={busyCard !== null}
              onPress={() => void retryApply(cardId, botId)}
              style={{ backgroundColor: theme.colors.accent, borderRadius: 8, paddingVertical: 10, marginTop: 4, opacity: busyCard !== null ? 0.5 : 1 }}
            >
              <Text style={{ color: theme.colors.accentForeground, textAlign: "center", fontSize: 14, fontWeight: "600" }}>
                {busyCard === cardId ? "处理中…" : "重试应用（幂等）"}
              </Text>
            </Pressable>
          </View>
        ))}
    </ScrollView>
  );
}
