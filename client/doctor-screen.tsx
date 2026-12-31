import { useEffect, useRef, useState } from "react";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Loading, SettingsAction, SettingsCard } from "@getpaseo/plugin/client/ui";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { RpcOutput } from "@getpaseo/plugin";
import { botsListRpc, doctorRunRpc, flagsListRpc } from "../shared/contracts.ts";
import { t } from "../shared/locales.ts";
import { fmt } from "./editors/index.ts";
import { Button } from "./controls/index.ts";
import { errorText, MONO_FONT, MONO_PROPS } from "./controls/native.ts";
import { FlagOffNote } from "./bots-screen.tsx";
import { useRpcPoll } from "./use-rpc-poll.ts";
import { BRIDGE_OFF_SENTINEL, bridgeStatusKind, circuitTone, flagStatusKind, summarizeDoctor } from "./doctor-model.ts";

type DoctorReport = RpcOutput<typeof doctorRunRpc>;
type Colors = PluginScreenProps["theme"]["colors"];

function dotColor(colors: Colors, kind: "ok" | "warn" | "muted" | "accent"): string {
  if (kind === "ok") return colors.statusSuccess;
  if (kind === "warn") return colors.statusWarning;
  if (kind === "accent") return colors.accent;
  return colors.foregroundMuted;
}

function CollapseHeader({
  colors,
  title,
  open,
  onToggle,
}: {
  colors: Colors;
  title: string;
  open: boolean;
  onToggle(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      style={({ pressed }) => ({
        minHeight: 46,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 12,
        borderRadius: 10,
        backgroundColor: pressed ? colors.surface1 : colors.surface1,
        borderWidth: 1,
        borderColor: colors.border,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600", flex: 1 }}>{title}</Text>
      <Icon name={open ? "ChevronUp" : "ChevronDown"} size={16} color={colors.foregroundMuted} />
    </Pressable>
  );
}

/** UI4：Doctor 自检面（F16）——进页自动体检一次；结论摘要 + 异常置顶；flag 明细、桥/例行明细、审计尾默认折叠。 */
export function DoctorScreen({ theme, layout, client }: PluginScreenProps & { client: PluginClientContext }) {
  const flags = useRpcPoll(client, flagsListRpc, { botId: null }, 30_000);
  const f16On = flags.data?.flags.find((f) => f.id === "F16")?.effective ?? true;
  const bots = useRpcPoll(client, botsListRpc, {}, f16On ? 30_000 : null);
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const autoRanRef = useRef(false);
  const [openFlags, setOpenFlags] = useState(false);
  const [openRuntime, setOpenRuntime] = useState(false);
  const [openAudit, setOpenAudit] = useState(false);

  async function run() {
    setRunning(true);
    try {
      setReport(await client.rpc(doctorRunRpc, {}));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRunning(false);
    }
  }

  useEffect(() => {
    if (autoRanRef.current || !f16On || !flags.data) return;
    autoRanRef.current = true;
    void run();
  }, [f16On, flags.data]);

  const botNameOf = (botId: string): string => {
    const b = (bots.data?.bots ?? []).find((row) => row.id === botId);
    return b ? b.title || b.name || botId : botId;
  };

  const bridgeOffSentinel = BRIDGE_OFF_SENTINEL;
  const summary = report ? summarizeDoctor({ ...report, bridgeOffSentinel }) : null;
  const circuitEntries = Object.entries(report?.circuitStates ?? {});
  const attentionCircuits = circuitEntries.filter(([, s]) => circuitTone(s) === "warn");
  const bridgeEntries = Object.entries(report?.bridgeHealth ?? {}).filter(([k]) => k !== "audit");
  const attentionBridges = bridgeEntries.filter(([, v]) => bridgeStatusKind(v, bridgeOffSentinel) === "warn");

  const renderCircuitRow = (key: string, state: string) => {
    const slash = key.indexOf("/");
    const botId = slash > 0 ? key.slice(0, slash) : key;
    const routineId = slash > 0 ? key.slice(slash + 1) : key;
    const tone = circuitTone(state);
    const toneLabel = tone === "ok" ? t("doctor.status.ok") : tone === "active" ? t("doctor.status.active") : t("doctor.status.warn");
    return (
      <View key={key} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dotColor(theme.colors, tone === "ok" ? "ok" : tone === "active" ? "accent" : "warn") }} />
        <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }} numberOfLines={1}>
          {botNameOf(botId)} · {routineId}
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{toneLabel}（{state}）</Text>
      </View>
    );
  };

  const renderBridgeRow = (key: string, value: string) => {
    const kind = bridgeStatusKind(value, bridgeOffSentinel);
    const label = key === "audit" ? t("doctor.bridge.auditName") : key;
    const statusLabel = kind === "ok" ? t("doctor.status.ok") : kind === "off" ? t("doctor.status.off") : t("doctor.status.warn");
    return (
      <View key={key} style={{ gap: 2, paddingVertical: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dotColor(theme.colors, kind === "ok" ? "ok" : kind === "off" ? "muted" : "warn") }} />
          <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }}>{label}</Text>
          <Text style={{ color: kind === "warn" ? theme.colors.statusWarning : theme.colors.foregroundMuted, fontSize: 12 }}>{statusLabel}</Text>
        </View>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, marginLeft: 16 }}>{value}</Text>
      </View>
    );
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 10 }}>
      {!f16On ? <FlagOffNote theme={theme} flagId="F16" /> : null}
      {f16On ? (
        <>
          <SettingsAction
            label={t("doctor.action.label")}
            hint={t("doctor.action.hint")}
            actionLabel={running ? t("doctor.action.running") : report ? t("doctor.action.rerun") : t("doctor.action.run")}
            disabled={running}
            onPress={() => void run()}
          />
          {error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{error}</Text> : null}
          {running && !report ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 16 }}>
              <Loading />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{t("doctor.action.running")}</Text>
            </View>
          ) : null}
          {report && summary ? (
            <>
              <SettingsCard>
                <View style={{ padding: 12, gap: 6 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Icon name={summary.hasIssues ? "AlertTriangle" : "CheckCircle2"} size={18} color={summary.hasIssues ? theme.colors.statusWarning : theme.colors.statusSuccess} />
                    <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600", flex: 1 }}>
                      {summary.hasIssues ? t("doctor.summary.issues") : t("doctor.summary.ok")}
                    </Text>
                  </View>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                    {fmt(t("doctor.summary.flagsLine"), { on: summary.effectiveCount, total: summary.totalFlags, off: summary.totalFlags - summary.effectiveCount })}
                  </Text>
                  {summary.flagUnmetCount > 0 ? (
                    <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>
                      {fmt(t("doctor.summary.flagUnmetLine"), { count: summary.flagUnmetCount })}
                    </Text>
                  ) : null}
                </View>
              </SettingsCard>

              {summary.circuitWarnCount > 0 || summary.bridgeWarnCount > 0 || summary.auditBroken || summary.daemonExposureWarn ? (
                <SettingsCard>
                  <View style={{ padding: 12, gap: 4 }}>
                    <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "700", marginBottom: 4 }}>{t("doctor.section.attention")}</Text>
                    {summary.auditBroken ? (
                      <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{report.bridgeHealth.audit}</Text>
                    ) : null}
                    {summary.daemonExposureWarn ? (
                      <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>
                        {fmt(t("doctor.daemon.exposure"), { listen: report.environment?.listen ?? "" })}
                      </Text>
                    ) : null}
                    {attentionCircuits.map(([k, s]) => renderCircuitRow(k, s))}
                    {attentionBridges.map(([k, v]) => renderBridgeRow(k, v))}
                  </View>
                </SettingsCard>
              ) : null}

              <CollapseHeader
                colors={theme.colors}
                open={openFlags}
                title={fmt(t("doctor.collapse.flags"), { on: summary.effectiveCount, total: summary.totalFlags })}
                onToggle={() => setOpenFlags((v) => !v)}
              />
              {openFlags ? (
                <SettingsCard>
                  <View style={{ padding: 12, gap: 6 }}>
                    {report.unimplementedFlags.length > 0 ? (
                      <View style={{ paddingBottom: 6, gap: 2 }}>
                        <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>{t("doctor.unimplemented.note")}</Text>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{report.unimplementedFlags.join("、")}</Text>
                      </View>
                    ) : null}
                    {report.flags.map((f) => {
                      const kind = flagStatusKind(f);
                      return (
                        <View key={f.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}>
                          <View
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 4,
                              backgroundColor: dotColor(theme.colors, kind === "on" ? "ok" : kind === "unmet" ? "warn" : "muted"),
                            }}
                          />
                          <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }} numberOfLines={1}>
                            {f.id} {t(`flags.title.${f.id}`)}
                            {report.unimplementedFlags.includes(f.id) ? t("doctor.flags.unimplementedSuffix") : ""}
                          </Text>
                          <Text style={{ color: kind === "unmet" ? theme.colors.statusWarning : theme.colors.foregroundMuted, fontSize: 11 }}>
                            {f.effective ? t(`common.source.${f.source}`) : kind === "unmet" ? fmt(t("doctor.flags.unmet"), { deps: f.requiresUnmet.join(t("common.listSeparator")) }) : t("doctor.flags.offLabel")}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </SettingsCard>
              ) : null}

              <CollapseHeader
                colors={theme.colors}
                open={openRuntime}
                title={t("doctor.collapse.runtime")}
                onToggle={() => setOpenRuntime((v) => !v)}
              />
              {openRuntime ? (
                <SettingsCard>
                  <View style={{ padding: 12, gap: 4 }}>
                    {bridgeEntries.map(([k, v]) => renderBridgeRow(k, v))}
                    {bridgeEntries.length > 0 && circuitEntries.length > 0 ? <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: 4 }} /> : null}
                    {circuitEntries.length === 0 ? (
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("doctor.circuits.empty")}</Text>
                    ) : (
                      circuitEntries.map(([k, s]) => renderCircuitRow(k, s))
                    )}
                  </View>
                </SettingsCard>
              ) : null}

              <CollapseHeader
                colors={theme.colors}
                open={openAudit}
                title={fmt(t("doctor.collapse.audit"), { count: report.auditTail.length })}
                onToggle={() => setOpenAudit((v) => !v)}
              />
              {openAudit ? (
                <SettingsCard>
                  <View style={{ padding: 12, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 4 }}>
                      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: summary.auditBroken ? theme.colors.statusDanger : theme.colors.statusSuccess }} />
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{summary.auditBroken ? report.bridgeHealth.audit : t("doctor.audit.chainOk")}</Text>
                    </View>
                    {report.auditTail.map((line, i) => (
                      <Text key={i} {...MONO_PROPS} style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontFamily: MONO_FONT, paddingVertical: 1 }} selectable>
                        {line}
                      </Text>
                    ))}
                  </View>
                </SettingsCard>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}
