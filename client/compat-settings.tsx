import { useState } from "react";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, SettingsAction, SettingsCard, SettingsSection, SettingsSelect, useToast } from "@getpaseo/plugin/client/ui";
import { copyText } from "@getpaseo/plugin/client/react-native";
import { Text, View } from "react-native";
import { botsListRpc, compatExportUpstreamRpc, compatImportUpstreamRpc } from "../shared/contracts.ts";
import { t } from "../shared/locales.ts";
import { Button, FormTextArea, SheetActions } from "./controls/index.ts";
import { fmt } from "./editors/index.ts";
import { errorText } from "./controls/native.ts";
import { OwnerGate, isOwnerGateError } from "./owner-gate.tsx";
import { useRpcPoll } from "./use-rpc-poll.ts";

/** L2 UX 对齐（上游 BotsSettings TeamSection 形态）：compat.import-upstream/export-upstream 的设置面闭环。
 *  compat 契约为**单 bot** 文件包（v2：{id} 导出 / {json} 导入→{botId}），故无上游 Include memory 类选项开关
 *  （契约 input 无可选项）；导出经 bot 选择器逐个复制，导入只新增 bot（server 端 botSchemaWithIronLaws 校验）。
 *  host 设置面自带滚动（同 FlagsSettingsScreen，不套 ScrollView）。 */
export function CompatSettingsScreen({ theme, client }: PluginSurfaceProps & { client: PluginClientContext }) {
  const bots = useRpcPoll(client, botsListRpc, {}, 30_000);
  const [exportId, setExportId] = useState("");
  const [json, setJson] = useState("");
  const [busy, setBusy] = useState<"export" | "import" | null>(null);
  const toast = useToast();

  const shareable = (bots.data?.bots ?? []).filter((b) => !b.archived);
  const selected = shareable.find((b) => b.id === exportId) ?? null;
  const botOption = (b: { title: string; name: string; id: string }) => fmt(t("flags.scope.botOption"), { title: b.title || b.name, id: b.id });

  /** 导出→copyText→toast（上游 copyTeam 同构；错误走 toast.error，busy 终态复位）。 */
  async function copyBotFile() {
    if (!selected || busy) return;
    setBusy("export");
    try {
      const file = await client.rpc(compatExportUpstreamRpc, { id: selected.id });
      await copyText(file.json);
      toast.show(fmt(t("compat.export.toast"), { title: selected.title || selected.name }), { variant: "success" });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  /** 导入→toast（含 bot 名统计文案）→清空输入+刷新 bot 清单；失败保留输入可改后重试。 */
  async function addBot() {
    if (!json.trim() || busy) return;
    setBusy("import");
    try {
      const imported = await client.rpc(compatImportUpstreamRpc, { json });
      bots.refresh();
      const created = (bots.data?.bots ?? []).find((b) => b.id === imported.botId);
      toast.show(fmt(t("compat.import.toast"), { title: created?.title || created?.name || imported.botId }), { variant: "success" });
      setJson("");
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={{ gap: 12, paddingVertical: 8 }}>
      <SettingsSection title={t("compat.export.section")} info={t("compat.export.info")}>
        <SettingsCard>
          {bots.loading ? <Loading /> : null}
          {isOwnerGateError(bots.error) ? <OwnerGate colors={theme.colors} error={bots.error} /> : bots.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{bots.error}</Text> : null}
          <SettingsSelect
            label={t("compat.export.label")}
            value={exportId}
            options={[{ label: t("compat.export.placeholder"), value: "" }, ...shareable.map((b) => ({ label: botOption(b), value: b.id }))]}
            onValueChange={setExportId}
            disabled={shareable.length === 0 || busy !== null}
          />
          <SettingsAction
            label={t("compat.export.action")}
            hint={shareable.length === 0 ? t("compat.export.empty") : selected ? botOption(selected) : t("compat.export.pickHint")}
            actionLabel={busy === "export" ? t("compat.export.actionBusy") : t("compat.export.action")}
            disabled={!selected || busy !== null}
            onPress={() => void copyBotFile()}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t("compat.import.section")} info={t("compat.import.info")}>
        <SettingsCard>
          <View style={{ padding: 12, gap: 12 }}>
            <FormTextArea
              colors={theme.colors}
              monospace
              accessibilityLabel={t("compat.import.label")}
              value={json}
              onChangeText={setJson}
              autoCapitalize="none"
              autoCorrect={false}
              minHeight={120}
              placeholder={t("compat.import.placeholder")}
              editable={busy === null}
            />
            <SheetActions>
              <Button
                colors={theme.colors}
                variant="default"
                label={busy === "import" ? t("compat.import.actionBusy") : t("compat.import.action")}
                loading={busy === "import"}
                disabled={!json.trim() || busy !== null}
                onPress={() => void addBot()}
              />
            </SheetActions>
          </View>
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
