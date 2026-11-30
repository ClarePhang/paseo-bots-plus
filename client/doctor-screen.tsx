import { useState } from "react";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsSection } from "@getpaseo/plugin/client/ui";
import type { RpcOutput } from "@getpaseo/plugin";
import { ScrollView, Text, View } from "react-native";
import { doctorRunRpc } from "../shared/contracts.ts";
import { FLAGS } from "../shared/flags.ts";
import { t } from "../shared/locales.ts";
import { fmt } from "./editors/index.ts";
import { MONO_FONT, MONO_PROPS } from "./controls/native.ts";

type DoctorReport = RpcOutput<typeof doctorRunRpc>;

/** UI4：Doctor 页（F16）——flag 生效/依赖、熔断态、桥健康、审计尾。手动触发（无轮询）。 */
export function DoctorScreen({ theme, layout, client }: PluginScreenProps & { client: PluginClientContext }) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  async function run() {
    setRunning(true);
    try {
      setReport(await client.rpc(doctorRunRpc, {}));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 12 }}>
      <SettingsAction
        label={t("doctor.action.label")}
        hint={t("doctor.action.hint")}
        actionLabel={running ? t("doctor.action.running") : report ? t("doctor.action.rerun") : t("doctor.action.run")}
        disabled={running}
        onPress={() => void run()}
      />
      {error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{error}</Text> : null}
      {report ? (
        <>
          <SettingsSection title={fmt(t("doctor.flags.title"), { on: report.flags.filter((f) => f.effective).length, total: report.flags.length })}>
            {report.flags.map((f) => {
              const unmet = f.requiresUnmet;
              const unimplemented = report.unimplementedFlags.includes(f.id);
              return (
                <View key={f.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 5 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: f.effective ? theme.colors.statusSuccess : theme.colors.statusDanger }} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }}>
                    {f.id} {FLAGS.find((d) => d.id === f.id)?.title ?? f.id}
                    {unimplemented ? t("doctor.flags.unimplementedSuffix") : ""}
                  </Text>
                  <Text style={{ color: unmet.length > 0 ? theme.colors.statusWarning : theme.colors.foregroundMuted, fontSize: 11 }}>
                    {unmet.length > 0 ? fmt(t("doctor.flags.unmet"), { deps: unmet.join("、") }) : f.source}
                  </Text>
                </View>
              );
            })}
          </SettingsSection>
          {report.unimplementedFlags.length > 0 ? (
            <SettingsSection title={t("doctor.unimplemented.title")}>
              <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>{t("doctor.unimplemented.note")}</Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{report.unimplementedFlags.join("、")}</Text>
            </SettingsSection>
          ) : null}
          <SettingsSection title={t("doctor.circuits.title")}>
            {Object.keys(report.circuitStates).length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{t("doctor.circuits.empty")}</Text>
            ) : (
              Object.entries(report.circuitStates).map(([botId, state]) => (
                <View key={botId} style={{ flexDirection: "row", gap: 10, paddingVertical: 5 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }}>{botId}</Text>
                  <Text style={{ color: state === "closed" || state === "ok" ? theme.colors.statusSuccess : theme.colors.statusDanger, fontSize: 13 }}>{state}</Text>
                </View>
              ))
            )}
          </SettingsSection>
          <SettingsSection title={t("doctor.bridges.title")}>
            {Object.keys(report.bridgeHealth).length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{t("doctor.bridges.empty")}</Text>
            ) : (
              Object.entries(report.bridgeHealth).map(([bridge, state]) => (
                <View key={bridge} style={{ flexDirection: "row", gap: 10, paddingVertical: 5 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }}>{bridge}</Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{state}</Text>
                </View>
              ))
            )}
          </SettingsSection>
          <SettingsSection title={fmt(t("doctor.audit.title"), { count: report.auditTail.length })}>
            {report.auditTail.map((line, i) => (
              <Text key={i} {...MONO_PROPS} style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontFamily: MONO_FONT, paddingVertical: 1 }} selectable>
                {line}
              </Text>
            ))}
          </SettingsSection>
        </>
      ) : !running ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{t("doctor.idle")}</Text>
      ) : null}
    </ScrollView>
  );
}
