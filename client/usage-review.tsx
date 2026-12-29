// P4·F15 周评审面（设计 §3.16）：宿主级 usage.weekly 只读聚合 + 评审提案卡。
// 评审面放设置页而非 bot 详情：weeklyStats 的启用/停用样本是宿主级，bot 级过滤几乎恒为
// insufficient；P4 的「TOP 高频 / 裁剪清单」也是宿主口径。提案卡复用 approvals.propose
// （kind=flag-promotion，仅记录结论，decide 不会自动改 flag）；锚定 bot 只决定卡片归属。
import { useState } from "react";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, SettingsAction, SettingsCard, SettingsRow, SettingsSection, SettingsSelect, useToast } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { approvalsProposeRpc, botsListRpc, flagsListRpc, usageWeeklyRpc } from "../shared/contracts.ts";
import { t } from "../shared/locales.ts";
import { CardNote } from "./controls/index.ts";
import { errorText } from "./controls/native.ts";
import { fmt } from "./editors/index.ts";
import { rankByTriggered, splitVerdicts, type VerdictName, type VerdictRow, type WeeklyStatRow } from "./usage-model.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";

function verdictLabel(verdict: VerdictName): string {
  switch (verdict) {
    case "promote":
      return t("usage.verdict.promote");
    case "keep":
      return t("usage.verdict.keep");
    case "demote":
      return t("usage.verdict.demote");
    case "retire":
      return t("usage.verdict.retire");
    case "insufficient":
      return t("usage.verdict.insufficient");
  }
}

function reasonText(row: VerdictRow, stat: WeeklyStatRow | undefined): string {
  switch (row.code) {
    case "failures":
      return fmt(t("usage.reason.failures"), { n: stat?.failures ?? 0 });
    case "insufficient-samples":
      return fmt(t("usage.reason.insufficientSamples"), { n: stat?.enabledSamples ?? 0 });
    case "insufficient-window":
      return t("usage.reason.insufficientWindow");
    case "promote-retention":
      return fmt(t("usage.reason.promoteRetention"), { pct: pctOf(stat) });
    case "keep-retention":
      return fmt(t("usage.reason.keepRetention"), { pct: pctOf(stat) });
    case "demote-retention":
      return fmt(t("usage.reason.demoteRetention"), { pct: pctOf(stat) });
    default:
      return row.code;
  }
}

function pctOf(stat: WeeklyStatRow | undefined): number {
  return stat?.retained7d == null ? 0 : Math.round(stat.retained7d * 100);
}

/** 设置 → 插件 → 用量评审：TOP 触发 / 调整建议 / 提案卡。host 设置面自带滚动，不套 ScrollView。 */
export function UsageReviewScreen({ theme, client }: PluginSurfaceProps & { client: PluginClientContext }) {
  const weekly = useRpcPoll(client, usageWeeklyRpc, {}, 60_000);
  const flags = useRpcPoll(client, flagsListRpc, { botId: null }, 30_000);
  const bots = useRpcPoll(client, botsListRpc, {}, 30_000);
  const [anchorId, setAnchorId] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const f15 = flags.data?.flags.find((flag) => flag.id === "F15")?.effective ?? false;
  const week = weekly.data?.week ?? "";
  const stats = weekly.data?.stats ?? [];
  const verdictRows = weekly.data?.verdicts ?? [];
  const statByFlag = new Map(stats.map((stat) => [stat.flag, stat]));
  const verdictByFlag = new Map(verdictRows.map((row) => [row.flag, row]));
  const top = rankByTriggered(stats, 5);
  const split = splitVerdicts(verdictRows);
  const actionable = [...split.promotions, ...split.demotions];
  const activeBots = (bots.data?.bots ?? []).filter((bot) => !bot.archived);
  const anchor = activeBots.find((bot) => bot.id === anchorId) ?? null;
  const botOption = (bot: { title: string; name: string; id: string }) =>
    fmt(t("flags.scope.botOption"), { title: bot.title || bot.name, id: bot.id });

  function cardBody(): string {
    const lines: string[] = [];
    if (split.promotions.length > 0) {
      lines.push(fmt(t("usage.propose.linePromote"), { flags: split.promotions.map((row) => row.flag).join(", ") }));
    }
    if (split.demotions.length > 0) {
      lines.push(fmt(t("usage.propose.lineDemote"), { flags: split.demotions.map((row) => row.flag).join(", ") }));
    }
    if (split.insufficient.length > 0) {
      lines.push(fmt(t("usage.propose.lineInsufficient"), { n: split.insufficient.length }));
    }
    if (lines.length === 0) lines.push(t("usage.propose.none"));
    lines.push(t("usage.propose.note"));
    return lines.join("\n");
  }

  /** 发卡走 approvals.propose（审计由 propose 内部先写）；失败 toast 可见，不静默。 */
  async function createCard() {
    if (!anchor || busy || !weekly.data) return;
    setBusy(true);
    try {
      const card = await client.rpc(approvalsProposeRpc, {
        botId: anchor.id,
        kind: "flag-promotion",
        title: fmt(t("usage.propose.title"), { week }),
        body: cardBody(),
      });
      toast.show(fmt(t("usage.propose.done"), { cardId: card.cardId }), { variant: "success" });
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 12, paddingVertical: 8 }}>
      <SettingsSection title={t("usage.section.top")} info={fmt(t("usage.section.top.info"), { week: week || "…" })}>
        <SettingsCard>
          {weekly.loading && !weekly.data ? <Loading /> : null}
          {weekly.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{weekly.error}</Text> : null}
          {weekly.data && stats.length === 0 ? <CardNote colors={theme.colors} text={t("usage.empty")} /> : null}
          {weekly.data && stats.length > 0 && top.length === 0 ? <CardNote colors={theme.colors} text={t("usage.noTop")} /> : null}
          {top.map((stat) => {
            const row = verdictByFlag.get(stat.flag);
            return (
              <SettingsRow
                key={stat.flag}
                label={`${stat.flag} · ${fmt(t("usage.row.triggered"), { n: stat.triggered })}`}
                hint={row ? `${verdictLabel(row.verdict)} · ${reasonText(row, stat)}` : undefined}
              />
            );
          })}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("usage.section.verdicts")} info={t("usage.section.verdicts.info")}>
        <SettingsCard>
          {actionable.length === 0 ? <CardNote colors={theme.colors} text={t("usage.noActions")} /> : null}
          {actionable.map((row) => (
            <SettingsRow
              key={row.flag}
              label={`${row.flag} · ${verdictLabel(row.verdict)}`}
              hint={reasonText(row, statByFlag.get(row.flag))}
            />
          ))}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("usage.section.propose")} info={t("usage.section.propose.info")}>
        <SettingsCard>
          {!f15 ? <CardNote colors={theme.colors} text={t("usage.f15.off")} /> : null}
          <SettingsSelect
            label={t("usage.propose.anchor")}
            value={anchorId}
            options={[{ label: t("usage.propose.anchorPlaceholder"), value: "" }, ...activeBots.map((bot) => ({ label: botOption(bot), value: bot.id }))]}
            onValueChange={setAnchorId}
            disabled={!f15 || busy || activeBots.length === 0}
          />
          <SettingsAction
            label={fmt(t("usage.propose.title"), { week: week || "…" })}
            hint={!f15 ? t("usage.f15.off") : !anchor ? t("usage.propose.anchorEmpty") : actionable.length === 0 ? t("usage.propose.none") : botOption(anchor)}
            actionLabel={busy ? t("usage.propose.busy") : t("usage.propose.action")}
            disabled={!f15 || !anchor || actionable.length === 0 || busy || !weekly.data}
            onPress={() => void createCard()}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
