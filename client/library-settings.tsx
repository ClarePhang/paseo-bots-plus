/** F12/F13/F14 库设置面：技能与 MCP 的评审/启用管理（RPC 于接线批就绪；本屏=最小可用 UI）。
 * 评审门语义见 design §3.1：待评审 → 评审（登记基线）→ 启用；description/内容变更回待评审。 */
import { useState } from "react";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, SettingsCard, SettingsSection, useToast } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import {
  flagsListRpc,
  libraryMcpEnableRpc,
  libraryMcpListRpc,
  libraryMcpReviewRpc,
  librarySkillsEnableRpc,
  librarySkillsAddRpc,
  librarySkillsListRpc,
  librarySkillsReviewRpc,
} from "../shared/contracts.ts";
import { t } from "../shared/locales.ts";
import { Button, FormTextArea, SheetActions } from "./controls/index.ts";
import { errorText } from "./controls/native.ts";
import { fmt } from "./editors/index.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";

type SkillRow = { id: string; title: string; description: string; enabled: boolean; reviewedSha: string | null; origin: "manual" | "import" | "learn"; scanHits: string[] };
type McpRow = { id: string; title: string; transport: "stdio" | "http"; pin: string; tools: unknown[]; enabled: boolean; reviewedFingerprint: string | null };

function statusKey(row: { enabled: boolean; reviewedSha?: string | null; reviewedFingerprint?: string | null }): string {
  if (row.enabled) return "library.status.enabled";
  const reviewed = row.reviewedSha ?? row.reviewedFingerprint;
  return reviewed ? "library.status.reviewed" : "library.status.pending";
}

export function LibrarySettingsScreen({ theme, client }: PluginSurfaceProps & { client: PluginClientContext }) {
  const flags = useRpcPoll(client, flagsListRpc, { botId: null }, 30_000);
  const f12 = flags.data?.flags.find((f) => f.id === "F12")?.effective ?? false;
  const f13 = flags.data?.flags.find((f) => f.id === "F13")?.effective ?? false;
  const skills = useRpcPoll(client, librarySkillsListRpc, {}, f12 ? 30_000 : null);
  const mcp = useRpcPoll(client, libraryMcpListRpc, {}, f13 ? 30_000 : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState({ id: "", title: "", description: "", body: "" });
  const toast = useToast();

  async function act(key: string, fn: () => Promise<unknown>, done: string): Promise<boolean> {
    if (busy) return false;
    setBusy(key);
    try {
      await fn();
      toast.show(t(done), { variant: "success" });
      skills.refresh();
      mcp.refresh();
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function addSkill() {
    if (busy || !draft.id.trim() || !draft.title.trim() || !draft.body.trim()) return;
    const ok = await act("add-skill", () => client.rpc(librarySkillsAddRpc, {
      id: draft.id.trim(),
      title: draft.title.trim(),
      description: draft.description.trim(),
      body: draft.body,
    }), "library.toast.added");
    if (ok) setDraft({ id: "", title: "", description: "", body: "" }); // 失败保留草稿可改后重试
  }

  const small = { fontSize: 12, color: theme.colors.foregroundMuted } as const;
  const warn = { fontSize: 12, color: theme.colors.statusDanger } as const;

  return (
    <View style={{ gap: 12, paddingVertical: 8 }}>
      {f12 ? (
      <SettingsSection title={t("library.skills.section")} info={t("library.skills.info")}>
        <SettingsCard>
          {skills.loading ? <Loading /> : null}
          {skills.error ? <Text style={warn}>{skills.error}</Text> : null}
          {!skills.loading && (skills.data?.skills ?? []).length === 0 ? <Text style={small}>{t("library.skills.empty")}</Text> : null}
          <View style={{ gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
            <Text style={{ fontSize: 13, color: theme.colors.foreground }}>{t("library.add.title")}</Text>
            <Text style={small}>{t("library.add.id.hint")}</Text>
            <FormTextArea
              colors={theme.colors}
              monospace
              accessibilityLabel={t("library.add.id")}
              placeholder={t("library.add.id")}
              value={draft.id}
              autoCapitalize="none"
              autoCorrect={false}
              minHeight={48}
              editable={busy === null}
              onChangeText={(v: string) => setDraft((d) => ({ ...d, id: v }))}
            />
            <FormTextArea
              colors={theme.colors}
              accessibilityLabel={t("library.add.name")}
              placeholder={t("library.add.name")}
              value={draft.title}
              minHeight={48}
              editable={busy === null}
              onChangeText={(v: string) => setDraft((d) => ({ ...d, title: v }))}
            />
            <FormTextArea
              colors={theme.colors}
              accessibilityLabel={t("library.add.description")}
              placeholder={t("library.add.description")}
              value={draft.description}
              minHeight={48}
              editable={busy === null}
              onChangeText={(v: string) => setDraft((d) => ({ ...d, description: v }))}
            />
            <FormTextArea
              colors={theme.colors}
              accessibilityLabel={t("library.add.body")}
              value={draft.body}
              onChangeText={(v: string) => setDraft((d) => ({ ...d, body: v }))}
              minHeight={120}
              placeholder={t("library.add.body.placeholder")}
              editable={busy === null}
            />
            <SheetActions>
              <Button
                colors={theme.colors}
                variant="default"
                label={busy === "add-skill" ? t("library.add.busy") : t("library.add.action")}
                loading={busy === "add-skill"}
                disabled={busy !== null || !draft.id.trim() || !draft.title.trim() || !draft.body.trim()}
                onPress={() => void addSkill()}
              />
            </SheetActions>
          </View>
          {(skills.data?.skills ?? []).map((row: SkillRow) => (
            <View key={row.id} style={{ gap: 6, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
              <Text style={{ fontSize: 14, color: theme.colors.foreground }}>{row.title}</Text>
              <Text style={small}>
                {row.id} · {t(`library.origin.${row.origin}`)} · {t(statusKey(row))}
              </Text>
              {row.description ? <Text style={small}>{row.description}</Text> : null}
              {row.scanHits.length > 0 ? <Text style={warn}>{fmt(t("library.scan.warn"), { hits: row.scanHits.join(", ") })}</Text> : null}
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button
                  colors={theme.colors}
                  label={t("library.action.review")}
                  disabled={busy !== null || row.enabled}
                  onPress={() => void act(`review:${row.id}`, () => client.rpc(librarySkillsReviewRpc, { id: row.id }), "library.toast.reviewed")}
                />
                <Button
                  colors={theme.colors}
                  variant={row.enabled ? "secondary" : "default"}
                  label={row.enabled ? t("library.action.disable") : t("library.action.enable")}
                  disabled={busy !== null}
                  onPress={() =>
                    void act(`enable:${row.id}`, () => client.rpc(librarySkillsEnableRpc, { id: row.id, enabled: !row.enabled }), row.enabled ? "library.toast.disabled" : "library.toast.enabled")
                  }
                />
              </View>
            </View>
          ))}
        </SettingsCard>
      </SettingsSection>
      ) : (
        <Text style={small}>{fmt(t("library.flag.off"), { flag: "F12" })}</Text>
      )}

      {f13 ? (
      <SettingsSection title={t("library.mcp.section")} info={t("library.mcp.info")}>
        <SettingsCard>
          {mcp.loading ? <Loading /> : null}
          {mcp.error ? <Text style={warn}>{mcp.error}</Text> : null}
          {!mcp.loading && (mcp.data?.servers ?? []).length === 0 ? <Text style={small}>{t("library.mcp.empty")}</Text> : null}
          {(mcp.data?.servers ?? []).map((row: McpRow) => (
            <View key={row.id} style={{ gap: 6, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
              <Text style={{ fontSize: 14, color: theme.colors.foreground }}>{row.title}</Text>
              <Text style={small}>
                {row.id} · {fmt(t("library.mcp.meta"), { transport: row.transport, pin: row.pin, tools: String(row.tools.length) })} · {t(statusKey(row))}
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button
                  colors={theme.colors}
                  label={t("library.action.review")}
                  disabled={busy !== null || row.enabled}
                  onPress={() => void act(`mcp-review:${row.id}`, () => client.rpc(libraryMcpReviewRpc, { id: row.id }), "library.toast.reviewed")}
                />
                <Button
                  colors={theme.colors}
                  variant={row.enabled ? "secondary" : "default"}
                  label={row.enabled ? t("library.action.disable") : t("library.action.enable")}
                  disabled={busy !== null}
                  onPress={() =>
                    void act(`mcp-enable:${row.id}`, () => client.rpc(libraryMcpEnableRpc, { id: row.id, enabled: !row.enabled }), row.enabled ? "library.toast.disabled" : "library.toast.enabled")
                  }
                />
              </View>
            </View>
          ))}
        </SettingsCard>
      </SettingsSection>
      ) : (
        <Text style={small}>{fmt(t("library.flag.off"), { flag: "F13" })}</Text>
      )}
    </View>
  );
}
