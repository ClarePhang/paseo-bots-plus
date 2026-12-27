import { useState } from "react";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Loading, Markdown, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, ScrollView, Text, View } from "react-native";
import { approvalsDecideRpc, approvalsPendingRpc, botsListRpc, dreamApplyRpc, flagsListRpc } from "../shared/contracts.ts";
import { t } from "../shared/locales.ts";
import { fmt } from "./editors/index.ts";
import { errorText } from "./controls/native.ts";
import { Button } from "./controls/index.ts";
import { FlagOffNote } from "./bots-screen.tsx";
import { useRpcPoll } from "./use-rpc-poll.ts";

const pollMs = 10_000;

/** kind 标签：approvals.kind.* 有键用键，未知 kind 原样回显（fail-open 数据面）。 */
function kindLabel(kind: string): string {
  const key = `approvals.kind.${kind}`;
  const value = t(key);
  return value === key ? kind : value;
}

/** apply 结果 reason → 用户文案（E·复核 R1：批准≠已应用，按 reason 如实提示）。 */
function applyReasonText(reason: string): string {
  switch (reason) {
    case "applied":
      return t("approvals.reason.applied");
    case "archived-only":
      return t("approvals.reason.archived-only");
    case "conflict":
      return t("approvals.reason.conflict");
    case "not-approved":
      return t("approvals.reason.not-approved");
    case "card-missing":
      return t("approvals.reason.card-missing");
    default:
      return fmt(t("approvals.reason.failed"), { reason });
  }
}

/** UI3：审批卡——pending 全量（含 body）+ kind 区分动作（F08/F11）。
 *  memory-write：批准 → decide → dream.apply（服务端 data 绑定）；apply 失败保留「重试应用」。
 *  其余 kind：确认/关闭（仅改状态，无应用语义）。 */
export function ApprovalsScreen({ theme, layout, client }: PluginScreenProps & { client: PluginClientContext }) {
  const pending = useRpcPoll(client, approvalsPendingRpc, {}, pollMs);
  const flags = useRpcPoll(client, flagsListRpc, { botId: null }, 30_000);
  const bots = useRpcPoll(client, botsListRpc, {}, 30_000);
  const f08On = flags.data?.flags.find((f) => f.id === "F08")?.effective ?? true;
  const [busyCard, setBusyCard] = useState<string | null>(null);
  const [failedApplies, setFailedApplies] = useState<Record<string, { botId: string }>>({});
  const toast = useToast();

  async function decideAndApply(cardId: string, botId: string, approve: boolean, isMemoryWrite: boolean) {
    setBusyCard(cardId);
    try {
      const res = await client.rpc(approvalsDecideRpc, { cardId, approve });
      if (res.status === "already-decided") {
        toast.show(t("approvals.toast.alreadyDecided"), { variant: "warning" });
        return;
      }
      if (res.status === "not-found") {
        toast.error(t("approvals.toast.notFound"));
        return;
      }
      if (!approve) {
        toast.show(t("approvals.toast.closed"));
        return;
      }
      if (!isMemoryWrite) {
        toast.show(t("approvals.toast.recorded"), { variant: "success" });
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
      toast.error(errorText(e));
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
      toast.error(errorText(e));
    } finally {
      setBusyCard(null);
    }
  }

  const cards = pending.data?.cards ?? [];
  const botNameOf = (botId: string): string => {
    const row = (bots.data?.bots ?? []).find((b) => b.id === botId);
    return row ? row.title || row.name || botId : botId;
  };
  const isWrite = (kind: string) => kind === "memory-write";
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 12 }}>
      {!f08On ? <FlagOffNote theme={theme} flagId="F08" /> : null}
      {pending.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{pending.error}</Text> : null}
      {pending.loading ? <Loading /> : null}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("approvals.scopeNote")}</Text>
      {!pending.loading && cards.length === 0 && Object.keys(failedApplies).length === 0 && !pending.error ? (
        <View style={{ alignItems: "center", justifyContent: "center", paddingVertical: 48, paddingHorizontal: 20, gap: 10, borderRadius: 12, backgroundColor: theme.colors.surface1 }}>
          <Icon name="ShieldCheck" size={34} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>{t("approvals.emptyTitle")}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, textAlign: "center" }}>{t("approvals.emptyHint")}</Text>
          <View style={{ marginTop: 6 }}>
            <Button colors={theme.colors} variant="outline" label={t("approvals.backToBots")} onPress={() => client.openScreen({ screenId: "bots" })} />
          </View>
        </View>
      ) : null}
      {cards.map((card) => {
        const write = isWrite(card.kind);
        const busy = busyCard !== null || !f08On;
        return (
          <View key={card.cardId} style={{ backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 14, gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>{card.title}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {kindLabel(card.kind)} · {botNameOf(card.botId)} · {new Date(card.createdAt).toLocaleString()}
            </Text>
            <View style={{ backgroundColor: theme.colors.surface0, borderRadius: 8, padding: 10 }}>
              <Markdown>{card.body || t("approvals.body.empty")}</Markdown>
            </View>
            {!write ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("approvals.note.recordOnly")}</Text>
            ) : null}
            <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={fmt(t(write ? "approvals.a11y.approveWrite" : "approvals.a11y.confirm"), { title: card.title })}
                disabled={busy}
                onPress={() => void decideAndApply(card.cardId, card.botId, true, write)}
                style={({ pressed }) => ({ flex: 1, minHeight: 44, justifyContent: "center", backgroundColor: theme.colors.accent, borderRadius: 8, paddingVertical: 10, opacity: busy ? 0.5 : pressed ? 0.85 : 1 })}
              >
                <Text style={{ color: theme.colors.accentForeground, textAlign: "center", fontSize: 14, fontWeight: "600" }}>
                  {busyCard === card.cardId ? t("common.processing") : write ? t("approvals.approveWrite") : t("approvals.recordDecision")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={fmt(t(write ? "approvals.a11y.reject" : "approvals.a11y.close"), { title: card.title })}
                disabled={busy}
                onPress={() => void decideAndApply(card.cardId, card.botId, false, write)}
                style={({ pressed }) => ({ flex: 1, minHeight: 44, justifyContent: "center", borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, paddingVertical: 10, opacity: busy ? 0.5 : pressed ? 0.85 : 1 })}
              >
                <Text style={{ color: theme.colors.foreground, textAlign: "center", fontSize: 14 }}>{write ? t("approvals.reject") : t("approvals.close")}</Text>
              </Pressable>
            </View>
          </View>
        );
      })}
      {Object.entries(failedApplies)
        .filter(([cardId]) => !cards.some((c) => c.cardId === cardId))
        .map(([cardId, { botId }]) => (
          <View key={cardId} style={{ backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 14, gap: 8, borderWidth: 1, borderColor: theme.colors.statusWarning }}>
            <Text style={{ color: theme.colors.statusWarning, fontSize: 14, fontWeight: "600" }}>{t("approvals.failed.title")}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{cardId} · {botId}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={fmt(t("approvals.a11y.retry"), { cardId })}
              disabled={busyCard !== null}
              onPress={() => void retryApply(cardId, botId)}
              style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", backgroundColor: theme.colors.accent, borderRadius: 8, paddingVertical: 10, marginTop: 4, opacity: busyCard !== null ? 0.5 : pressed ? 0.85 : 1 })}
            >
              <Text style={{ color: theme.colors.accentForeground, textAlign: "center", fontSize: 14, fontWeight: "600" }}>
                {busyCard === cardId ? t("common.processing") : t("approvals.retry")}
              </Text>
            </Pressable>
          </View>
        ))}
    </ScrollView>
  );
}
