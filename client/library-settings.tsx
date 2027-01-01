/** F12/F13/F14 库设置面：技能与 MCP 的评审/启用管理（批 B 闭环：正文预览 + reviewCurrent 真实状态 + MCP 添加表单）。
 * 评审门语义见 design §3.1：待评审 → 评审（登记基线）→ 启用；内容/描述/指纹变化使 reviewCurrent=false（不会注入）。 */
import { useState } from "react";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, Modal, SettingsCard, SettingsInput, SettingsSection, SettingsSelect, useToast } from "@getpaseo/plugin/client/ui";
import { ScrollView, Text, View } from "react-native";
import type { RpcOutput } from "@getpaseo/plugin";
import {
  flagsListRpc,
  libraryMcpAddRpc,
  libraryMcpEnableRpc,
  libraryMcpListRpc,
  libraryMcpProbeRpc,
  libraryMcpReviewRpc,
  libraryMcpSecretSetRpc,
  librarySkillsEnableRpc,
  librarySkillsImportRpc,
  librarySkillsAddRpc,
  librarySkillsListRpc,
  librarySkillsReviewRpc,
} from "../shared/contracts.ts";
import { getActiveLocale, t } from "../shared/locales.ts";
import { Button, FormTextArea, InputField, SheetActions } from "./controls/index.ts";
import { errorText } from "./controls/native.ts";
import { fmt } from "./editors/index.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";
import { OwnerGate, isOwnerGateError } from "./owner-gate.tsx";
import { localizeServerError } from "./srv-error-i18n.ts";

type SkillRow = RpcOutput<typeof librarySkillsListRpc>["skills"][number];
type McpRow = RpcOutput<typeof libraryMcpListRpc>["servers"][number];

const SKILL_ID_OK = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SKILL_ID_LEN = 64;
const MCP_ID_OK = /^[A-Za-z0-9_-]+$/;

/** 四态徽标文案：未评审 / 已变更待重审 / 已启用 / 已评审待启用。 */
function statusKey(row: { enabled: boolean; reviewed: boolean; reviewCurrent: boolean }): string {
  if (!row.reviewed) return "library.status.pending";
  if (!row.reviewCurrent) return "library.status.stale";
  return row.enabled ? "library.status.enabled" : "library.status.reviewed";
}

/** 已启用且基线有效时不必重复评审；已启用但内容漂移时必须允许点「评审」恢复。 */
function reviewDisabled(busy: boolean, row: { enabled: boolean; reviewCurrent: boolean }): boolean {
  return busy || (row.enabled && row.reviewCurrent);
}

function missingSecretKeys(row: McpRow): string[] {
  const envSet = new Set(row.secretConfigured?.env ?? []);
  const hdrSet = new Set(row.secretConfigured?.headers ?? []);
  const missEnv = row.envKeys.filter((k) => !envSet.has(k));
  const missHdr = (row.headerKeys ?? []).filter((k) => !hdrSet.has(k));
  return [...missEnv, ...missHdr];
}

function parseKeyList(text: string): string[] {
  return [...new Set(text.split(/[\s,，]+/).map((s) => s.trim()).filter(Boolean))];
}

/** write-only 密钥编辑弹窗：只显示键名与「已设置/未设置」，输入不回显明文（secureTextEntry），留空=不改动。 */
function SecretModalBody({
  theme,
  client,
  row,
  onClose,
  onSaved,
}: {
  theme: PluginSurfaceProps["theme"];
  client: PluginClientContext;
  row: McpRow;
  onClose(): void;
  onSaved(): void;
}) {
  const toast = useToast();
  const [vals, setVals] = useState<{ env: Record<string, string>; headers: Record<string, string> }>({ env: {}, headers: {} });
  const [saving, setSaving] = useState(false);
  const envSet = new Set(row.secretConfigured?.env ?? []);
  const hdrSet = new Set(row.secretConfigured?.headers ?? []);

  async function send(env: Record<string, string> | undefined, headers: Record<string, string> | undefined) {
    if (saving) return;
    setSaving(true);
    try {
      await client.rpc(libraryMcpSecretSetRpc, { id: row.id, ...(env ? { env } : {}), ...(headers ? { headers } : {}) });
      toast.show(t("library.secret.saved"), { variant: "success" });
      onSaved();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const nonEmptyEnv = Object.fromEntries(Object.entries(vals.env).filter(([, v]) => v !== ""));
  const nonEmptyHdr = Object.fromEntries(Object.entries(vals.headers).filter(([, v]) => v !== ""));
  const hasChanges = Object.keys(nonEmptyEnv).length > 0 || Object.keys(nonEmptyHdr).length > 0;
  const hasKeys = row.envKeys.length > 0 || (row.headerKeys ?? []).length > 0;
  const small = { fontSize: 12, color: theme.colors.foregroundMuted } as const;

  return (
    <Modal title={fmt(t("library.secret.modalTitle"), { id: row.id })} open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Modal.Content>
        <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ gap: 10, paddingBottom: 8 }}>
          <Text style={small}>{t("library.secret.info")}</Text>
          {!hasKeys ? <Text style={small}>{t("library.secret.noDeclared")}</Text> : null}
          {row.envKeys.length > 0 ? <Text style={{ fontSize: 13, fontWeight: "600", color: theme.colors.foreground }}>{t("library.secret.envGroup")}</Text> : null}
          {row.envKeys.map((k) => {
            const set = envSet.has(k);
            return (
              <View key={`env:${k}`} style={{ gap: 4 }}>
                <SettingsInput
                  label={`${k} · ${set ? t("library.secret.configured") : t("library.secret.unset")}`}
                  hint={t("library.secret.inputHint")}
                  placeholder={set ? "••••••••" : undefined}
                  initialValue=""
                  secureTextEntry
                  onChangeText={(v) => setVals((prev) => ({ ...prev, env: { ...prev.env, [k]: v } }))}
                />
                {set ? (
                  <Button
                    colors={theme.colors}
                    size="xs"
                    variant="outline"
                    label={fmt(t("library.secret.clearKey"), { key: k })}
                    disabled={saving}
                    onPress={() => void send({ [k]: "" }, undefined)}
                  />
                ) : null}
              </View>
            );
          })}
          {(row.headerKeys ?? []).length > 0 ? <Text style={{ fontSize: 13, fontWeight: "600", color: theme.colors.foreground }}>{t("library.secret.headerGroup")}</Text> : null}
          {(row.headerKeys ?? []).map((k) => {
            const set = hdrSet.has(k);
            return (
              <View key={`hdr:${k}`} style={{ gap: 4 }}>
                <SettingsInput
                  label={`${k} · ${set ? t("library.secret.configured") : t("library.secret.unset")}`}
                  hint={t("library.secret.inputHint")}
                  placeholder={set ? "••••••••" : undefined}
                  initialValue=""
                  secureTextEntry
                  onChangeText={(v) => setVals((prev) => ({ ...prev, headers: { ...prev.headers, [k]: v } }))}
                />
                {set ? (
                  <Button
                    colors={theme.colors}
                    size="xs"
                    variant="outline"
                    label={fmt(t("library.secret.clearKey"), { key: k })}
                    disabled={saving}
                    onPress={() => void send(undefined, { [k]: "" })}
                  />
                ) : null}
              </View>
            );
          })}
          {hasKeys ? (
            <SheetActions>
              <Button
                colors={theme.colors}
                variant="default"
                label={saving ? t("common.processing") : t("library.secret.save")}
                loading={saving}
                disabled={saving || !hasChanges}
                onPress={() => void send(nonEmptyEnv, nonEmptyHdr)}
              />
            </SheetActions>
          ) : null}
        </ScrollView>
      </Modal.Content>
    </Modal>
  );
}

export function LibrarySettingsScreen({ theme, client }: PluginSurfaceProps & { client: PluginClientContext }) {
  const flags = useRpcPoll(client, flagsListRpc, { botId: null }, 30_000);
  const f12 = flags.data?.flags.find((f) => f.id === "F12")?.effective ?? false;
  const f13 = flags.data?.flags.find((f) => f.id === "F13")?.effective ?? false;
  const skills = useRpcPoll(client, librarySkillsListRpc, {}, f12 ? 30_000 : null);
  const mcp = useRpcPoll(client, libraryMcpListRpc, {}, f13 ? 30_000 : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [probeId, setProbeId] = useState<string | null>(null);
  const [skillDraft, setSkillDraft] = useState({ id: "", title: "", description: "", body: "" });
  const [mcpDraft, setMcpDraft] = useState({ id: "", title: "", transport: "stdio" as "stdio" | "http", command: "", url: "", pin: "", envKeysText: "", headerKeysText: "" });
  const [secretRowId, setSecretRowId] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0); // InputField 非受控：成功后递增 key 重挂载清空输入
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [libTab, setLibTab] = useState<"skills" | "mcp">("skills");
  const [skillFormOpen, setSkillFormOpen] = useState(false);
  const [skillImportOpen, setSkillImportOpen] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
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

  const skillIdErr = skillDraft.id.length > 0 && (skillDraft.id.length > SKILL_ID_LEN || !SKILL_ID_OK.test(skillDraft.id)) ? t("library.add.id.invalid") : null;
  const skillIdValid = skillDraft.id.length > 0 && skillDraft.id.length <= SKILL_ID_LEN && SKILL_ID_OK.test(skillDraft.id);
  const mcpIdErr = mcpDraft.id.length > 0 && (!MCP_ID_OK.test(mcpDraft.id) || mcpDraft.id.length > 64) ? t("library.mcp.id.invalid") : null;

  async function addSkill() {
    if (busy || !skillIdValid || !skillDraft.title.trim() || !skillDraft.body.trim()) return;
    const ok = await act("add-skill", () => client.rpc(librarySkillsAddRpc, {
      id: skillDraft.id,
      title: skillDraft.title.trim(),
      description: skillDraft.description.trim(),
      body: skillDraft.body,
    }), "library.toast.added");
    if (ok) {
      setSkillDraft({ id: "", title: "", description: "", body: "" }); // 失败保留草稿
      setEpoch((e) => e + 1);
    }
  }

  async function importSkillsFromUrl() {
    const source = importUrl.trim();
    if (busy || !source) return;
    setBusy("import-skill");
    try {
      const r = await client.rpc(librarySkillsImportRpc, { source });
      const parts = [fmt(t("library.import.done"), { count: r.imported.length })];
      if (r.skipped.length > 0) {
        parts.push(fmt(t("library.import.skipped"), { count: r.skipped.length, detail: r.skipped.slice(0, 4).map((s) => `${s.id}: ${localizeServerError(s.reason)}`).join(getActiveLocale() === "zh-CN" ? "；" : "; ") }));
      }
      setImportSummary(parts.join("\n"));
      toast.show(t("library.toast.imported"), { variant: "success" });
      skills.refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  const mcpCanSubmit = mcpDraft.id.length > 0 && mcpDraft.id.length <= 64 && MCP_ID_OK.test(mcpDraft.id)
    && mcpDraft.title.trim() !== ""
    && mcpDraft.pin.trim() !== ""
    && (mcpDraft.transport === "stdio" ? mcpDraft.command.trim() !== "" : mcpDraft.url.trim() !== "");

  async function probeMcp(id: string) {
    if (probeId !== null) return;
    setProbeId(id);
    try {
      const r = await client.rpc(libraryMcpProbeRpc, { id });
      toast.show(fmt(t("library.toast.probed"), { count: r.toolCount }), { variant: "success" });
      mcp.refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setProbeId(null);
    }
  }

  async function addMcp() {
    if (busy || !mcpCanSubmit) return;
    const ok = await act("add-mcp", () => client.rpc(libraryMcpAddRpc, {
      id: mcpDraft.id,
      title: mcpDraft.title.trim(),
      transport: mcpDraft.transport,
      ...(mcpDraft.transport === "stdio" ? { command: mcpDraft.command.trim() } : { url: mcpDraft.url.trim() }),
      envKeys: parseKeyList(mcpDraft.envKeysText),
      headerKeys: parseKeyList(mcpDraft.headerKeysText),
      egress: [],
      pin: mcpDraft.pin.trim(),
      tools: [],
    }), "library.toast.added");
    if (ok) {
      setMcpDraft((d) => ({ ...d, id: "", title: "", command: "", url: "", pin: "", envKeysText: "", headerKeysText: "" }));
      setEpoch((e) => e + 1);
    }
  }

  const small = { fontSize: 12, color: theme.colors.foregroundMuted } as const;
  const warn = { fontSize: 12, color: theme.colors.statusWarning } as const;
  const err = { fontSize: 12, color: theme.colors.statusDanger } as const;

  return (
    <View style={{ gap: 12, paddingVertical: 8 }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button colors={theme.colors} size="sm" variant={libTab === "skills" ? "default" : "outline"} label={t("library.tab.skills")} onPress={() => setLibTab("skills")} />
        <Button colors={theme.colors} size="sm" variant={libTab === "mcp" ? "default" : "outline"} label={t("library.tab.mcp")} onPress={() => setLibTab("mcp")} />
      </View>
      {libTab === "skills" ? (
      <>
      {f12 ? (
        <SettingsSection title={t("library.skills.section")} info={t("library.skills.info")}>
          <View style={{ gap: 10 }}>

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 }}>
            <Text style={small}>{`${t("library.tab.skills")} (${(skills.data?.skills ?? []).length})`}</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Button colors={theme.colors} size="sm" variant={skillImportOpen ? "secondary" : "outline"} label={t("library.import.toggle")} onPress={() => setSkillImportOpen((v) => !v)} />
              <Button colors={theme.colors} size="sm" variant={skillFormOpen ? "secondary" : "default"} icon="Plus" label={t("library.add.title")} onPress={() => setSkillFormOpen((v) => !v)} />
            </View>
          </View>
          <SettingsCard>
            {skills.loading ? <Loading /> : null}
            {isOwnerGateError(skills.error) ? <OwnerGate colors={theme.colors} error={skills.error} /> : skills.error ? <Text style={err}>{skills.error}</Text> : null}
            {!skills.loading && (skills.data?.skills ?? []).length === 0 ? <View style={{ padding: 16 }}><Text style={small}>{t("library.skills.empty")}</Text></View> : null}
            {(skills.data?.skills ?? []).map((row: SkillRow) => {
              const open = expanded[`skill:${row.id}`] === true;
              return (
                <View key={row.id} style={{ gap: 8, paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
                  <Text style={{ fontSize: 14, color: theme.colors.foreground }}>{row.title}</Text>
                  <Text style={small}>
                    {row.id} · {t(`library.origin.${row.origin}`)} · {t(statusKey({ enabled: row.enabled, reviewed: row.reviewedSha !== null, reviewCurrent: row.reviewCurrent }))}
                  </Text>
                  {row.description ? <Text style={small}>{row.description}</Text> : null}
                  {row.enabled && !row.reviewCurrent ? <Text style={warn}>{t("library.status.staleActive")}</Text> : null}
                  {row.scanHits.length > 0 ? <Text style={err}>{fmt(t("library.scan.warn"), { hits: row.scanHits.join(", ") })}</Text> : null}
                  {open ? (
                    <FormTextArea colors={theme.colors} accessibilityLabel={t("library.action.viewBody")} value={row.body} minHeight={180} monospace editable={false} onChangeText={() => {}} />
                  ) : null}
                  <SheetActions>
                    <Button
                      colors={theme.colors}
                      variant="ghost"
                      label={open ? t("library.action.hideBody") : t("library.action.viewBody")}
                      disabled={busy !== null}
                      onPress={() => setExpanded((prev) => ({ ...prev, [`skill:${row.id}`]: !open }))}
                    />
                    <Button
                      colors={theme.colors}
                      label={t("library.action.review")}
                      disabled={reviewDisabled(busy !== null, row)}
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
                  </SheetActions>
                </View>
              );
            })}
          </SettingsCard>
          {skillFormOpen ? (
          <SettingsCard>
            <View style={{ paddingBottom: 12, gap: 8 }}>
              <InputField
                key={`sid-${epoch}`}
                colors={theme.colors}
                label={t("library.add.id")}
                hint={t("library.add.id.hint")}
                error={skillIdErr}
                initialValue={skillDraft.id}
                monospace
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(v: string) => setSkillDraft((d) => ({ ...d, id: v.trim() }))}
              />
              <InputField
                key={`stitle-${epoch}`}
                colors={theme.colors}
                label={t("library.add.name")}
                initialValue={skillDraft.title}
                onChangeText={(v: string) => setSkillDraft((d) => ({ ...d, title: v }))}
              />
              <InputField
                key={`sdesc-${epoch}`}
                colors={theme.colors}
                label={t("library.add.description")}
                initialValue={skillDraft.description}
                onChangeText={(v: string) => setSkillDraft((d) => ({ ...d, description: v }))}
              />
              <Text style={{ fontSize: 14, color: theme.colors.foreground }}>{t("library.add.body")}</Text>
              <FormTextArea
                colors={theme.colors}
                accessibilityLabel={t("library.add.body")}
                value={skillDraft.body}
                onChangeText={(v: string) => setSkillDraft((d) => ({ ...d, body: v }))}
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
                  disabled={busy !== null || !skillIdValid || !skillDraft.title.trim() || !skillDraft.body.trim()}
                  onPress={() => void addSkill()}
                />
              </SheetActions>
            </View>
          </SettingsCard>
          ) : null}
          {skillImportOpen ? (
            <SettingsCard>
              <View style={{ paddingBottom: 12, gap: 8 }}>
                <InputField
                  colors={theme.colors}
                  label={t("library.import.source")}
                  hint={t("library.import.source.hint")}
                  placeholder="https://github.com/<owner>/<repo>/tree/main/<dir>"
                  initialValue={importUrl}
                  monospace
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={(v: string) => setImportUrl(v)}
                />
                {importSummary ? <Text style={small}>{importSummary}</Text> : null}
                <SheetActions>
                  <Button
                    colors={theme.colors}
                    label={t("library.import.action")}
                    loading={busy === "import-skill"}
                    disabled={busy !== null || importUrl.trim().length === 0}
                    onPress={() => void importSkillsFromUrl()}
                  />
                </SheetActions>
              </View>
            </SettingsCard>
          ) : null}
          </View>
        </SettingsSection>
      ) : (
        <Text style={small}>{fmt(t("library.flag.off"), { flag: "F12" })}</Text>
      )}

      </>
      ) : null}

      {libTab === "mcp" ? (
      <>
      {f13 ? (
        <SettingsSection title={t("library.mcp.section")} info={t("library.mcp.info")}>
          <View style={{ gap: 10 }}>

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 }}>
            <Text style={small}>{`${t("library.tab.mcp")} (${(mcp.data?.servers ?? []).length})`}</Text>
            <Button colors={theme.colors} size="sm" variant={mcpFormOpen ? "secondary" : "default"} icon="Plus" label={t("library.mcp.form.title")} onPress={() => setMcpFormOpen((v) => !v)} />
          </View>
          <SettingsCard>
            {mcp.loading ? <Loading /> : null}
            {isOwnerGateError(mcp.error) ? <OwnerGate colors={theme.colors} error={mcp.error} /> : mcp.error ? <Text style={err}>{mcp.error}</Text> : null}
            {!mcp.loading && (mcp.data?.servers ?? []).length === 0 ? <View style={{ padding: 16 }}><Text style={small}>{t("library.mcp.empty")}</Text></View> : null}
            {(mcp.data?.servers ?? []).map((row: McpRow) => {
              const missing = missingSecretKeys(row);
              const hasSecretKeys = row.envKeys.length > 0 || (row.headerKeys ?? []).length > 0;
              return (
              <View key={row.id} style={{ gap: 8, paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
                <Text style={{ fontSize: 14, color: theme.colors.foreground }}>{row.title}</Text>
                <Text style={small}>
                  {row.id} · {fmt(t("library.mcp.meta"), { transport: row.transport, pin: row.pin, tools: String(row.tools.length) })} · {t(statusKey({ enabled: row.enabled, reviewed: row.reviewedFingerprint !== null, reviewCurrent: row.reviewCurrent }))}
                </Text>
                {row.enabled && !row.reviewCurrent ? <Text style={warn}>{t("library.status.staleActive")}</Text> : null}
                <Text style={small}>{row.transport === "stdio" ? row.command : row.url}</Text>
                {hasSecretKeys ? (
                  <Text style={missing.length > 0 ? warn : small}>
                    {missing.length > 0
                      ? fmt(t("library.secret.missingHint"), { list: missing.join(", ") })
                      : t("library.secret.allReady")}
                  </Text>
                ) : null}
                {row.tools.length === 0 && missing.length === 0 ? <Text style={warn}>{t("library.mcp.noToolsHint")}</Text> : null}
                <SheetActions>
                  {hasSecretKeys ? (
                    <Button
                      colors={theme.colors}
                      variant="outline"
                      label={t("library.secret.action")}
                      disabled={busy !== null || probeId !== null}
                      onPress={() => setSecretRowId(row.id)}
                    />
                  ) : null}
                  <Button
                    colors={theme.colors}
                    variant="outline"
                    label={probeId === row.id ? t("library.mcp.probing") : t("library.mcp.probe")}
                    loading={probeId === row.id}
                    disabled={probeId !== null || busy !== null || missing.length > 0}
                    onPress={() => void probeMcp(row.id)}
                  />
                  <Button
                    colors={theme.colors}
                    label={t("library.action.review")}
                    disabled={reviewDisabled(busy !== null, row)}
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
                </SheetActions>
              </View>
              );
            })}
            <Text style={small}>{t("library.mcp.bindHint")}</Text>
          </SettingsCard>
          {mcpFormOpen ? (
          <SettingsCard>
            <View style={{ paddingBottom: 12, gap: 8 }}>
              <InputField
                key={`mid-${epoch}`}
                colors={theme.colors}
                label={t("library.mcp.form.id")}
                error={mcpIdErr}
                initialValue={mcpDraft.id}
                monospace
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(v: string) => setMcpDraft((d) => ({ ...d, id: v.trim() }))}
              />
              <InputField
                key={`mtitle-${epoch}`}
                colors={theme.colors}
                label={t("library.add.name")}
                initialValue={mcpDraft.title}
                onChangeText={(v: string) => setMcpDraft((d) => ({ ...d, title: v }))}
              />
              <SettingsSelect
                label={t("library.mcp.form.transport")}
                value={mcpDraft.transport}
                options={[{ label: "stdio", value: "stdio" }, { label: "http", value: "http" }]}
                onValueChange={(v: string) => setMcpDraft((d) => ({ ...d, transport: v === "http" ? "http" : "stdio" }))}
              />
              {mcpDraft.transport === "stdio" ? (
                <InputField
                  key={`mcmd-${epoch}`}
                  colors={theme.colors}
                  label={t("library.mcp.form.command")}
                  initialValue={mcpDraft.command}
                  monospace
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={(v: string) => setMcpDraft((d) => ({ ...d, command: v }))}
                />
              ) : (
                <InputField
                  key={`murl-${epoch}`}
                  colors={theme.colors}
                  label={t("library.mcp.form.url")}
                  initialValue={mcpDraft.url}
                  monospace
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={(v: string) => setMcpDraft((d) => ({ ...d, url: v }))}
                />
              )}
              <InputField
                key={`menvk-${epoch}`}
                colors={theme.colors}
                label={t("library.secret.envKeysLabel")}
                hint={t("library.secret.envKeysHint")}
                initialValue={mcpDraft.envKeysText}
                monospace
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(v: string) => setMcpDraft((d) => ({ ...d, envKeysText: v }))}
              />
              {mcpDraft.transport === "http" ? (
                <InputField
                  key={`mhdrk-${epoch}`}
                  colors={theme.colors}
                  label={t("library.secret.headerKeysLabel")}
                  hint={t("library.secret.headerKeysHint")}
                  initialValue={mcpDraft.headerKeysText}
                  monospace
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={(v: string) => setMcpDraft((d) => ({ ...d, headerKeysText: v }))}
                />
              ) : null}
              <InputField
                key={`mpin-${epoch}`}
                colors={theme.colors}
                label={t("library.mcp.form.pin")}
                initialValue={mcpDraft.pin}
                monospace
                onChangeText={(v: string) => setMcpDraft((d) => ({ ...d, pin: v }))}
              />
              <SheetActions>
                <Button
                  colors={theme.colors}
                  variant="default"
                  label={busy === "add-mcp" ? t("library.add.busy") : t("library.mcp.form.action")}
                  loading={busy === "add-mcp"}
                  disabled={busy !== null || !mcpCanSubmit}
                  onPress={() => void addMcp()}
                />
              </SheetActions>
            </View>
          </SettingsCard>
          ) : null}
          </View>
        </SettingsSection>
      ) : (
        <Text style={small}>{fmt(t("library.flag.off"), { flag: "F13" })}</Text>
      )}
      </>
      ) : null}
      {secretRowId !== null && (mcp.data?.servers ?? []).some((r) => r.id === secretRowId) ? (
        <SecretModalBody
          key={secretRowId}
          theme={theme}
          client={client}
          row={(mcp.data?.servers ?? []).find((r) => r.id === secretRowId)!}
          onClose={() => setSecretRowId(null)}
          onSaved={() => {
            setSecretRowId(null);
            mcp.refresh();
          }}
        />
      ) : null}
    </View>
  );
}
