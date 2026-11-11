import { useState } from "react";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Loading, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { ReactNode } from "react";
import {
  approvalsPendingRpc,
  botsGetRpc,
  botsListRpc,
  flagsListRpc,
  flagsSetRpc,
} from "../shared/contracts.ts";
import { FLAGS } from "../shared/flags.ts";
import type { Bot, RoutineSchedule } from "../shared/bot-schema.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";

const pollMs = 5_000;
const ringLabels = { core: "核心环", guard: "守护环", channel: "渠道环", smart: "智能环" } as const;

function scheduleText(s: RoutineSchedule): string {
  if ("daily" in s) return `daily ${s.daily.time}${s.daily.weekdays.length > 0 ? ` · 星期${s.daily.weekdays.join("/")}` : ""}`;
  if ("interval" in s) return `interval ${s.interval.minutes} 分钟`;
  if ("once" in s) return `once ${s.once.at}`;
  if ("cron" in s) return `cron ${s.cron.expr}`;
  return "webhook";
}

function Row({ theme, label, value, tone }: { theme: PluginScreenProps["theme"]; label: string; value: string; tone?: "warn" | "ok" }) {
  return (
    <View style={{ flexDirection: "row", paddingVertical: 5, gap: 12 }}>
      <Text style={{ color: theme.colors.foregroundMuted, width: 120, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: tone === "warn" ? theme.colors.statusWarning : tone === "ok" ? theme.colors.statusSuccess : theme.colors.foreground, fontSize: 13, flex: 1 }} selectable>
        {value}
      </Text>
    </View>
  );
}

function Card({ theme, title, children }: { theme: PluginScreenProps["theme"]; title: string; children: ReactNode }) {
  return (
    <View style={{ backgroundColor: theme.colors.surface1, borderRadius: 10, padding: 12, gap: 4 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, marginBottom: 4 }}>{title}</Text>
      {children}
    </View>
  );
}

/** UI1：Bots 面板——bot 列表 + 审批/Doctor 入口（02-design UI1）。 */
export function BotsScreen({ theme, layout, client }: PluginScreenProps & { client: PluginClientContext }) {
  const bots = useRpcPoll(client, botsListRpc, {}, pollMs);
  const approvals = useRpcPoll(client, approvalsPendingRpc, {}, pollMs);
  const list = bots.data?.bots ?? [];
  const sorted = [...list].sort((a, b) => Number(a.archived) - Number(b.archived) || a.id.localeCompare(b.id));
  const pendingCount = approvals.data?.cards.length ?? 0;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 10 }}>
      <Pressable
        accessibilityRole="button"
        onPress={() => client.openScreen({ screenId: "approvals" })}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: pendingCount > 0 ? theme.colors.surface1 : "transparent", borderRadius: 10, padding: 10 }}
      >
        <Icon name="ShieldCheck" size={16} color={pendingCount > 0 ? theme.colors.statusWarning : theme.colors.foregroundMuted} />
        <Text style={{ color: pendingCount > 0 ? theme.colors.statusWarning : theme.colors.foregroundMuted, fontSize: 14 }}>
          待审批{pendingCount > 0 ? ` · ${pendingCount}` : " · 无"}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => client.openScreen({ screenId: "doctor" })}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 10, padding: 10 }}
      >
        <Icon name="Stethoscope" size={16} color={theme.colors.foregroundMuted} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14 }}>Doctor 自检</Text>
      </Pressable>
      {bots.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{bots.error}</Text> : null}
      {approvals.error ? <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>审批面不可用：{approvals.error}</Text> : null}
      {bots.loading ? <Loading /> : null}
      {sorted.map((bot) => {
        const flagsOn = Object.values(bot.effectiveFlags).filter(Boolean).length;
        const unmet = Object.keys(bot.unmetRequires);
        return (
          <Pressable
            key={bot.id}
            accessibilityRole="button"
            onPress={() => client.openScreen({ screenId: "bot-detail", params: { botId: bot.id } })}
            style={{ backgroundColor: theme.colors.surface1, borderRadius: 10, padding: 12, gap: 4 }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>{bot.title || bot.name}</Text>
              {bot.archived ? (
                <Text style={{ color: theme.colors.statusDanger, fontSize: 11, borderWidth: 1, borderColor: theme.colors.statusDanger, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 }}>已归档</Text>
              ) : null}
            </View>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{bot.id} · {bot.name}</Text>
            <View style={{ flexDirection: "row", gap: 14, marginTop: 2 }}>
              <Text style={{ color: flagsOn > 0 ? theme.colors.statusSuccess : theme.colors.foregroundMuted, fontSize: 12 }}>flags {flagsOn}/{FLAGS.length}</Text>
              {unmet.length > 0 ? (
                <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>缺依赖 {unmet.length}</Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
      {!bots.loading && sorted.length === 0 && !bots.error ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, padding: 12 }}>暂无 bot——先在 agent 里用 bots.create 创建，或从上游导入。</Text>
      ) : null}
    </ScrollView>
  );
}

const sourceLabels: Record<string, string> = { default: "默认", host: "全局", bot: "bot 覆盖" };

function FlagSwitches({ theme, client, botId }: { theme: PluginScreenProps["theme"]; client: PluginClientContext; botId: string }) {
  const flags = useRpcPoll(client, flagsListRpc, { botId }, pollMs);
  // 整组串行：并发 flags.set 会撞服务端乐观锁（getBot→updateBot 同 revision）——写期间禁用全部开关。
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function toggle(id: string, current: boolean) {
    setBusy(true);
    try {
      await client.rpc(flagsSetRpc, { scope: "bot", botId, id, value: !current });
      flags.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const rings = ["core", "guard", "channel", "smart"] as const;
  return (
    <>
      {flags.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{flags.error}</Text> : null}
      {flags.loading ? <Loading /> : null}
      {rings.map((ring) => (
        <Card key={ring} theme={theme} title={`${ringLabels[ring]} · ${FLAGS.filter((f) => f.ring === ring).length} 项`}>
          {(flags.data?.flags ?? [])
            .filter((f) => FLAGS.find((d) => d.id === f.id)?.ring === ring)
            .map((f) => {
              const unmet = f.requiresUnmet;
              const locked = unmet.length > 0 && !f.effective;
              return (
                <Pressable
                  key={f.id}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: f.effective, disabled: locked }}
                  disabled={busy || locked}
                  onPress={() => void toggle(f.id, f.effective)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, opacity: locked ? 0.5 : 1 }}
                >
                  <Icon name={f.effective ? "ToggleRight" : "ToggleLeft"} size={20} color={f.effective ? theme.colors.statusSuccess : theme.colors.foregroundMuted} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{f.id} {FLAGS.find((d) => d.id === f.id)?.title ?? f.id}</Text>
                    <Text style={{ color: unmet.length > 0 ? theme.colors.statusWarning : theme.colors.foregroundMuted, fontSize: 11 }}>
                      {unmet.length > 0 ? `先开启依赖: ${unmet.join("、")}` : `来源: ${sourceLabels[f.source] ?? f.source}`}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
        </Card>
      ))}
    </>
  );
}

/** UI1：Bot 详情——基本信息/例行/聊天入口/per-bot flags（flags 走已审计 flags.set）。 */
export function BotDetailScreen({ theme, layout, params, navigation, client }: PluginScreenProps & { client: PluginClientContext }) {
  const botId = params.botId ?? "";
  const detail = useRpcPoll(client, botsGetRpc, { id: botId }, pollMs);
  // SDK RpcOutput 是 z.input 侧（default 字段可选）；服务端 output 校验后实发全量——边界处按 output 断言。
  const bot = (detail.data?.bot ?? null) as Bot | null;
  const canOpenAgent = typeof navigation?.openAgent === "function";
  function ChatLink({ label, agentId }: { label: string; agentId: string }) {
    if (!canOpenAgent) return null;
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => navigation?.openAgent({ agentId })}
        style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12 }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 10 }}>
      {detail.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{detail.error}</Text> : null}
      {detail.loading ? <Loading /> : null}
      {bot ? (
        <>
          <Text style={{ color: theme.colors.foreground, fontSize: 22, fontWeight: "700" }}>{bot.title || bot.name}</Text>
          <Card theme={theme} title="基本信息">
            <Row theme={theme} label="id" value={bot.id} />
            <Row theme={theme} label="provider" value={bot.provider} />
            <Row theme={theme} label="model" value={bot.model ?? "默认"} />
            <Row theme={theme} label="modeId" value={bot.modeId ?? "默认"} />
            <Row theme={theme} label="thinking" value={bot.thinkingOptionId ?? "默认"} />
            <Row theme={theme} label="workspace" value={bot.workspaceId ?? "未 provision"} tone={bot.workspaceId ? "ok" : "warn"} />
            <Row theme={theme} label="主聊天" value={bot.primaryChatId ?? "未 provision"} tone={bot.primaryChatId ? "ok" : "warn"} />
            <Row theme={theme} label="例行聊天" value={bot.routineChatId ?? "未迁移（回落主聊天）"} tone={bot.routineChatId ? "ok" : "warn"} />
            <Row theme={theme} label="revision" value={String(bot.revision)} />
          </Card>
          <Card theme={theme} title={`例行 · ${bot.routines.length} 项`}>
            {bot.routines.length === 0 ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>无 routine</Text> : null}
            {bot.routines.map((r) => (
              <View key={r.id} style={{ paddingVertical: 6 }}>
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Text style={{ color: r.enabled ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 14, fontWeight: "500" }}>{r.name}</Text>
                  <Text style={{ color: r.enabled ? theme.colors.statusSuccess : theme.colors.foregroundMuted, fontSize: 11 }}>{r.enabled ? "启用" : "停用"}</Text>
                </View>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{scheduleText(r.schedule)} · 熔断阈值 {r.circuitBreaker.maxConsecutiveFailures}</Text>
              </View>
            ))}
          </Card>
          {canOpenAgent && (bot.primaryChatId || bot.routineChatId) ? (
            <Card theme={theme} title="聊天">
              <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
                {bot.primaryChatId ? <ChatLink label="打开主聊天" agentId={bot.primaryChatId} /> : null}
                {bot.routineChatId ? <ChatLink label="打开例行聊天" agentId={bot.routineChatId} /> : null}
              </View>
            </Card>
          ) : null}
          <FlagSwitches theme={theme} client={client} botId={botId} />
        </>
      ) : null}
    </ScrollView>
  );
}
