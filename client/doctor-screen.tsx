import { useState } from "react";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsSection } from "@getpaseo/plugin/client/ui";
import type { RpcOutput } from "@getpaseo/plugin";
import { ScrollView, Text, View } from "react-native";
import { doctorRunRpc } from "../shared/contracts.ts";
import { FLAGS } from "../shared/flags.ts";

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
        label="doctor.run"
        hint="运行自检：flag 依赖、熔断、桥健康、审计尾"
        actionLabel={running ? "检查中…" : report ? "重新体检" : "运行体检"}
        disabled={running}
        onPress={() => void run()}
      />
      {error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{error}</Text> : null}
      {report ? (
        <>
          <SettingsSection title={`Flags（host 视图，不含 bot 覆盖）· ${report.flags.filter((f) => f.effective).length}/${report.flags.length} 生效`}>
            {report.flags.map((f) => {
              const unmet = f.requiresUnmet;
              return (
                <View key={f.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 5 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: f.effective ? theme.colors.statusSuccess : theme.colors.statusDanger }} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }}>{f.id} {FLAGS.find((d) => d.id === f.id)?.title ?? f.id}</Text>
                  <Text style={{ color: unmet.length > 0 ? theme.colors.statusWarning : theme.colors.foregroundMuted, fontSize: 11 }}>
                    {unmet.length > 0 ? `缺 ${unmet.join("、")}` : f.source}
                  </Text>
                </View>
              );
            })}
          </SettingsSection>
          <SettingsSection title="熔断状态">
            {Object.keys(report.circuitStates).length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>无熔断记录。</Text>
            ) : (
              Object.entries(report.circuitStates).map(([botId, state]) => (
                <View key={botId} style={{ flexDirection: "row", gap: 10, paddingVertical: 5 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }}>{botId}</Text>
                  <Text style={{ color: state === "closed" || state === "ok" ? theme.colors.statusSuccess : theme.colors.statusDanger, fontSize: 13 }}>{state}</Text>
                </View>
              ))
            )}
          </SettingsSection>
          <SettingsSection title="桥健康">
            {Object.keys(report.bridgeHealth).length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>无桥。</Text>
            ) : (
              Object.entries(report.bridgeHealth).map(([bridge, state]) => (
                <View key={bridge} style={{ flexDirection: "row", gap: 10, paddingVertical: 5 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }}>{bridge}</Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{state}</Text>
                </View>
              ))
            )}
          </SettingsSection>
          <SettingsSection title={`审计尾 · 最近 ${report.auditTail.length} 行`}>
            {report.auditTail.map((line, i) => (
              <Text key={i} style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontFamily: "monospace", paddingVertical: 1 }} selectable>
                {line}
              </Text>
            ))}
          </SettingsSection>
        </>
      ) : !running ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>尚未运行——点上方「运行体检」。</Text>
      ) : null}
    </ScrollView>
  );
}
