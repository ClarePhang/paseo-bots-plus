import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, SettingsCard, useToast } from "@getpaseo/plugin/client/ui";
import { routinesRetryRpc, routinesTriggerRpc, runsTailRpc } from "../shared/contracts.ts";
import { t } from "../shared/locales.ts";
import { Button } from "./controls/index.ts";
import { errorText } from "./controls/native.ts";
import { fmt } from "./editors/index.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";
import { formatRunTime, runStateTone, type RunTone } from "./run-history-model.ts";

function toneColor(theme: PluginSurfaceProps["theme"], tone: RunTone): string {
  const c = theme.colors;
  switch (tone) {
    case "ok": return c.statusSuccess ?? c.accent;
    case "active": return c.accent;
    case "warn": return c.statusWarning;
    case "danger": return c.statusDanger;
    default: return c.foregroundMuted;
  }
}

function stateLabel(state: string): string {
  const key = `runs.state.${state}`;
  const val = t(key);
  return val === key ? state : val;
}

/** F05 例行运行历史：最近 8 次 run 状态、脱敏摘要、interrupted 重试与查看对话直达（复用既有 RPC，不增法数）。 */
export function RunHistorySection({ theme, client, bot, onOpenAgent }: {
  theme: PluginSurfaceProps["theme"];
  client: PluginClientContext;
  bot: { id: string; routines: readonly { id: string; name: string }[] };
  onOpenAgent?: (agentId: string) => void;
}) {
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(bot.routines[0]?.id ?? null);
  useEffect(() => {
    if (!bot.routines.some((r) => r.id === selectedId)) setSelectedId(bot.routines[0]?.id ?? null);
  }, [bot.routines, selectedId]);
  const routineId = selectedId ?? bot.routines[0]?.id ?? null;
  const runs = useRpcPoll(
    client,
    runsTailRpc,
    { botId: bot.id, routineId: routineId ?? "", limit: 8 },
    routineId !== null ? 10_000 : null,
  );
  const [retrying, setRetrying] = useState(false);
  const [triggering, setTriggering] = useState(false);

  if (bot.routines.length === 0 || !routineId) return null;
  const list = runs.data?.runs ?? [];

  async function retry() {
    if (!routineId || retrying) return;
    setRetrying(true);
    try {
      const r = await client.rpc(routinesRetryRpc, { botId: bot.id, routineId });
      if (!r.ok) {
        toast.error(r.reason ?? t("runs.retry.unavailable"));
        return;
      }
      toast.show(t("runs.retry.started"), { variant: "success" });
      runs.refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setRetrying(false);
    }
  }

  function reasonText(reason: string | null): string {
    switch (reason) {
      case "not-found": return t("runs.trigger.notFound");
      case "f05-off": return t("runs.trigger.f05Off");
      case "circuit-open": return t("runs.trigger.circuit");
      case "agent-busy": return t("runs.trigger.busy");
      default: return reason ?? t("runs.retry.unavailable");
    }
  }

  async function triggerNow() {
    if (!routineId || triggering || retrying) return;
    setTriggering(true);
    try {
      const r = await client.rpc(routinesTriggerRpc, { botId: bot.id, routineId });
      if (r.triggered) {
        toast.show(t("runs.trigger.started"), { variant: "success" });
        runs.refresh();
      } else if (r.ok && r.reason === "agent-busy") {
        toast.error(reasonText("agent-busy"));
      } else {
        toast.error(reasonText(r.reason));
      }
      runs.refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setTriggering(false);
    }
  }

  return (
    <SettingsCard>
      <View style={{ padding: 14, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{t("runs.history.title")}</Text>
          <Button
            colors={theme.colors}
            size="xs"
            variant="outline"
            label={t("runs.trigger.action")}
            loading={triggering}
            disabled={triggering || retrying}
            onPress={() => void triggerNow()}
          />
        </View>
        {bot.routines.length > 1 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {bot.routines.map((rt) => (
              <Button
                key={rt.id}
                colors={theme.colors}
                size="xs"
                variant={rt.id === routineId ? "default" : "outline"}
                label={rt.name || rt.id}
                onPress={() => setSelectedId(rt.id)}
              />
            ))}
          </View>
        ) : null}
        {runs.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{runs.error}</Text> : null}
        {runs.loading && !runs.data ? <Loading /> : null}
        {runs.data && list.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("runs.history.empty")}</Text>
        ) : null}
        <View style={{ gap: 8 }}>
          {list.map((r) => {
            const color = toneColor(theme, runStateTone(r.state));
            return (
              <View key={r.runId} style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, padding: 10, gap: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
                  <Text style={{ color, fontSize: 12, fontWeight: "600" }}>{stateLabel(r.state)}</Text>
                  <Text style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: 11 }}>{formatRunTime(r.startedAt ?? r.endedAt)}</Text>
                  {r.consecutiveFailures > 0 ? (
                    <Text style={{ color: theme.colors.statusWarning, fontSize: 11 }}>{fmt(t("runs.failuresCount"), { count: r.consecutiveFailures })}</Text>
                  ) : null}
                </View>
                {r.summary ? (
                  <Text numberOfLines={4} style={{ color: theme.colors.foreground, fontSize: 12, lineHeight: 18 }}>{r.summary}</Text>
                ) : r.state === "done" ? (
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{t("runs.noSummary")}</Text>
                ) : null}
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {r.state === "interrupted" ? (
                    <Button colors={theme.colors} size="xs" variant="outline" icon="RotateCcw" label={t("runs.retry.action")} loading={retrying} disabled={retrying} onPress={() => void retry()} />
                  ) : null}
                  {r.agentId && onOpenAgent ? (
                    <Button colors={theme.colors} size="xs" variant="ghost" icon="MessageSquare" label={t("runs.openChat")} onPress={() => onOpenAgent(r.agentId!)} />
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      </View>
    </SettingsCard>
  );
}
