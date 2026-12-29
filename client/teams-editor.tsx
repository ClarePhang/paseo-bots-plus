// client/teams-editor.tsx
/**
 * F24 Teams 区（Bots 屏，02 §3.9 治理映射）：team 列表 + 新建/编辑表单（Modal）+ 归档确认。
 * - 门控：host 级 F24 effective——BotsScreen 以 flags 30s 轮询判定（register-then-verify 口径，
 *   沿 office-panel），off 时整体不渲染；teams.list 轮询随挂载启停，F24 off 期间不发生 teams.* RPC。
 * - 列表：logo/name/lead/成员数 + id；归档行带 badge、菜单条目禁用（服务端拒改归档 team）。
 * - 表单：id（新建可填、编辑锁定）、name/logo/instructions、成员多选（未归档 bot 点选 chips）、
 *   lead 选择器（SearchPicker，选项=未归档 bot）。校验纯逻辑在 editors/team-logic.ts。
 * - 写路径：teams.create/update/archive 直接 client.rpc（team 非 per-bot，不走 write-queue）；
 *   乐观锁冲突（TeamRevisionConflictError 指纹沿 write-queue.isRevisionConflict）→ 冲突提示 +
 *   刷新列表；其余错误就地显示 + toast 旁路。
 * 禁 DOM：RN 原语 + theme.colors；文案一律 shared/locales t()。
 */
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon, Loading, Modal, SettingsCard, useToast } from "@getpaseo/plugin/client/ui";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import type { RpcOutput } from "@getpaseo/plugin";
import { teamsArchiveRpc, teamsCreateRpc, teamsImportPackRpc, teamsListRpc, teamsUpdateRpc, botsListRpc } from "../shared/contracts.ts";
import type { Team } from "../shared/teams-schema.ts";
import { t } from "../shared/locales.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";
import { Alert, Button, InputField, KebabButton, PressableRow, RowText, SheetActions, SheetFooter, TextAreaField, ui, useMenu } from "./controls/index.ts";
import { confirmDialog, errorText, useHover, type Colors } from "./controls/native.ts";
import { isRevisionConflict } from "./editors/write-queue.ts";
import { fmt } from "./editors/form-logic.ts";
import { blankTeamDraft, buildTeamWriteFields, teamFormError, teamIdError, toTeamDraft, type TeamDraft } from "./editors/team-logic.ts";
import { SearchPicker } from "./editors/search-picker.tsx";
import type { PickerOption } from "./editors/search-picker-logic.ts";

const pollMs = 5_000;

/** bots.list 行（SDK z.input 侧——消费处只取 id/name/title/archived，不做 output 断言）。 */
type BotRow = RpcOutput<typeof botsListRpc>["bots"][number];

/** 表单态：create=true 走 teams.create（id 可填），false 走 teams.update（expectedRevision 乐观锁）。 */
interface TeamForm {
  create: boolean;
  /** 编辑时的乐观锁基准（team.revision）；create 恒 null。 */
  revision: number | null;
  draft: TeamDraft;
}

export function TeamsSection({ theme, client, bots, canImportPack, pageMode = false }: {
  theme: PluginScreenProps["theme"];
  client: PluginClientContext;
  bots: readonly BotRow[];
  /** F31 生效才显示团队包导入卡（flag-first：off 时该面不存在）。 */
  canImportPack: boolean;
  /** true：工作台右栏独立团队页形态（自带中文页头与主新建按钮、导入默认折叠、列表卡内不重复底部新建行）。 */
  pageMode?: boolean;
}) {
  const { colors } = theme;
  const toast = useToast();
  const teamsPoll = useRpcPoll(client, teamsListRpc, {}, pollMs);
  // SDK RpcOutput 是 z.input 侧（default 字段 logo/instructions 可缺省）；服务端 output 校验后
  // 实发全量——边界按 Team 断言（沿 BotDetailScreen 的 bot 边界惯例）。
  const teams = (teamsPoll.data?.teams ?? []) as Team[];
  const sorted = [...teams].sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null) || a.id.localeCompare(b.id));
  const [showArchived, setShowArchived] = useState(false);
  const archivedTeamCount = sorted.filter((tm) => tm.archivedAt !== null).length;
  const visibleTeams = showArchived ? sorted : sorted.filter((tm) => tm.archivedAt === null);
  // 未归档 bot：成员/lead 候选（roster fail-closed 的 UI 侧口径——归档 bot 不可入队）。
  const candidates = useMemo(
    () => bots.filter((bot) => !bot.archived).map((bot) => ({ id: bot.id, label: bot.title || bot.name || bot.id })),
    [bots],
  );
  const [form, setForm] = useState<TeamForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // F31 团队包导入（requires F12；服务端 fail-closed）
  const [importJson, setImportJson] = useState("");
  const [importing, setImporting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const leadOptions = useMemo<PickerOption[]>(() => {
    const options = candidates.map((bot) => ({ value: bot.id, label: bot.label, note: bot.id }));
    // T2：现任 lead（可能已归档）保留为可选项——否则含归档 lead 的团队无从替换 lead。
    const leadId = form?.draft.leadId;
    if (leadId !== undefined && !options.some((o) => o.value === leadId)) {
      const bot = bots.find((b) => b.id === leadId);
      options.unshift({ value: leadId, label: fmt(t("teams.members.archivedSuffix"), { name: bot !== undefined ? bot.title || bot.name || bot.id : leadId }), note: leadId });
    }
    return options;
  }, [candidates, bots, form?.draft.leadId]);
  // T2（advisor-2）：chips 集合=未归档候选 ∪ 草稿现任成员（含已归档——置灰且可点除，
  // 否则含归档成员的团队任何编辑保存都会被服务端 roster 拒而 UI 无从移除该成员）。
  const chipRows = useMemo(() => {
    const rows = new Map<string, { id: string; label: string; archived: boolean }>();
    if (form !== null) {
      for (const id of form.draft.memberIds) {
        const bot = bots.find((b) => b.id === id);
        if (bot === undefined || !bot.archived) continue;
        rows.set(id, { id, label: fmt(t("teams.members.archivedSuffix"), { name: bot.title || bot.name || bot.id }), archived: true });
      }
    }
    for (const bot of candidates) rows.set(bot.id, { id: bot.id, label: bot.label, archived: false });
    return [...rows.values()];
  }, [bots, candidates, form]);
  const [conflict, setConflict] = useState(false);

  function openCreate() {
    setError(null);
    setConflict(false);
    setForm({ create: true, revision: null, draft: blankTeamDraft() });
  }

  function openEdit(team: Team) {
    setError(null);
    setConflict(false);
    setForm({ create: false, revision: team.revision, draft: toTeamDraft(team) });
  }

  async function closeForm() {
    if (busy) return;
    // M4（UI 评审 P1-1 补全）：草稿 dirty（编辑态 vs toTeamDraft(team)；新建 vs blank）→ confirm 防丢稿。
    if (form) {
      const seedTeam = form.create ? null : teams.find((tm) => tm.id === form.draft.id);
      const seedDraft = seedTeam ? toTeamDraft(seedTeam) : blankTeamDraft();
      if (JSON.stringify(form.draft) !== JSON.stringify(seedDraft)) {
        const discard = await confirmDialog({
          title: t("editors.dirty.title"),
          message: t("editors.dirty.body"),
          confirmLabel: t("editors.dirty.discard"),
          cancelLabel: t("editors.dirty.keep"),
          destructive: true,
        });
        if (!discard) return;
      }
    }
    setForm(null);
  }

  function setDraft(patch: Partial<TeamDraft>) {
    setForm((f) => (f === null ? f : { ...f, draft: { ...f.draft, ...patch } }));
  }

  /** 成员点选：移除成员若是 lead，lead 一并清空（保持「lead∈成员」不变式可见）。 */
  function toggleMember(botId: string) {
    setForm((f) => {
      if (f === null) return f;
      const memberIds = f.draft.memberIds.includes(botId)
        ? f.draft.memberIds.filter((id) => id !== botId)
        : [...f.draft.memberIds, botId];
      return { ...f, draft: { ...f.draft, memberIds, leadId: f.draft.leadId === botId ? "" : f.draft.leadId } };
    });
  }

  async function saveForm() {
    if (form === null || busy) return;
    if (teamFormError(form.draft, { skipId: !form.create }) !== null) return;
    setBusy(true);
    setError(null);
    setConflict(false);
    const fields = buildTeamWriteFields(form.draft);
    try {
      if (form.create) await client.rpc(teamsCreateRpc, { team: fields });
      else await client.rpc(teamsUpdateRpc, { team: fields, expectedRevision: form.revision ?? 0 });
      setForm(null);
      teamsPoll.refresh();
    } catch (e) {
      const message = errorText(e);
      setError(message);
      if (isRevisionConflict(e)) {
        // 乐观锁冲突：基准 revision 已过期——提示关闭重开，同时刷新列表拿最新 revision。
        setConflict(true);
        teamsPoll.refresh();
        // P3-6：再直拉一次 fresh 列表，按 teamId 回填表单基准 revision——下次保存即可命中，
        // 不必关闭重开。回填失败不阻断：保留原 revision，再次保存仍走同一冲突提示。
        try {
          const fresh = (await client.rpc(teamsListRpc, {})) as RpcOutput<typeof teamsListRpc>;
          const freshTeam = (fresh.teams as Team[]).find((tm) => tm.id === form.draft.id);
          if (freshTeam !== undefined) setForm((f) => (f === null || f.create ? f : { ...f, revision: freshTeam.revision }));
        } catch {
          // 列表拉取失败由轮询 UI 呈现；表单侧保持原基准即可。
        }
      } else {
        toast.error(message);
      }
    } finally {
      setBusy(false);
    }
  }

  function archive(team: Team) {
    if (busy) return; // P2：连点防重复确认/RPC（服务端幂等无害，但 UI 收口）
    void confirmDialog({
      title: t("teams.archive.confirm.title"),
      message: fmt(t("teams.archive.confirm.body"), { name: team.name }),
      confirmLabel: t("teams.archive.action"),
      cancelLabel: t("editors.cancel"),
      destructive: true,
    }).then(async (ok) => {
      if (!ok) return;
      // P3-5：RPC 期间置 busy——行点击/菜单/Add 全随 disabled 收口，归档不可与编辑并发。
      setBusy(true);
      try {
        await client.rpc(teamsArchiveRpc, { id: team.id });
        teamsPoll.refresh();
      } catch (e) {
        toast.error(errorText(e));
      } finally {
        setBusy(false);
      }
    });
  }

  async function unarchive(team: Team) {
    if (busy) return;
    setBusy(true);
    try {
      await client.rpc(teamsArchiveRpc, { id: team.id, archived: false });
      toast.show(fmt(t("teams.unarchive.toast"), { name: team.name }), { variant: "success" });
      teamsPoll.refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function importPack() {
    if (importing || !importJson.trim()) return;
    setImporting(true);
    try {
      const result = await client.rpc(teamsImportPackRpc, { json: importJson });
      toast.show(fmt(t("teams.import.toast"), { teamId: result.teamId, count: String(result.botIds.length) }), { variant: "success" });
      setImportJson("");
      teamsPoll.refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setImporting(false);
    }
  }

  const membersInvalid = form !== null && (form.draft.memberIds.length < 1 || form.draft.memberIds.length > 20);
  const formInvalid = form === null || teamFormError(form.draft, { skipId: !form.create }) !== null;
  const pickerTexts = useMemo(
    () => ({
      more: t("teams.picker.more"),
      title: t("teams.picker.title"),
      search: t("teams.picker.search"),
      clear: t("teams.picker.clear"),
      family: t("teams.picker.family"),
      custom: t("teams.picker.custom"),
    }),
    [],
  );

  const importCard = (
    <SettingsCard>
      <View style={{ padding: 16, gap: 8 }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>{t("teams.import.title")}</Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("teams.import.info")}</Text>
        <TextAreaField
          colors={colors}
          label={t("teams.import.label")}
          value={importJson}
          onChangeText={setImportJson}
          minHeight={120}
          monospace
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={t("teams.import.placeholder")}
          editable={!importing}
        />
        <SheetActions>
          <Button
            colors={colors}
            variant="outline"
            label={importing ? t("teams.import.busy") : t("teams.import.action")}
            loading={importing}
            disabled={importing || !importJson.trim()}
            onPress={() => void importPack()}
          />
        </SheetActions>
      </View>
    </SettingsCard>
  );

  return (
    <View style={{ gap: pageMode ? 12 : 6 }}>
      {pageMode ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={{ color: colors.foreground, fontSize: 20, fontWeight: "700" }}>{t("bots.workspace.teams")}</Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("teams.page.subtitle")}</Text>
          </View>
          <Button colors={colors} label={t("teams.add")} icon="Plus" variant="default" disabled={busy} onPress={openCreate} />
        </View>
      ) : (
        <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>{t("teams.title")}</Text>
      )}
      {teamsPoll.error ? <Text style={{ color: colors.statusDanger, fontSize: 13 }}>{fmt(t("teams.list.error"), { message: teamsPoll.error })}</Text> : null}
      {teamsPoll.loading ? <Loading /> : null}
      <SettingsCard>
        {sorted.length === 0 && !teamsPoll.loading ? (
          <View style={pageMode ? { paddingVertical: 28, paddingHorizontal: 16, alignItems: "center" } : { padding: 16 }}>
            <Text style={{ fontSize: pageMode ? ui(13) : ui(14), color: colors.foregroundMuted, textAlign: pageMode ? "center" : "left" }}>{t("teams.empty")}</Text>
          </View>
        ) : null}
        {sorted.length > 0 && visibleTeams.length === 0 && !teamsPoll.loading ? (
          <View style={{ padding: 16 }}><Text style={{ fontSize: ui(13), color: colors.foregroundMuted }}>{t("teams.allArchivedHidden")}</Text></View>
        ) : null}
        {visibleTeams.map((team) => (
          <TeamRow key={team.id} colors={colors} team={team} bots={bots} disabled={busy} onEdit={openEdit} onArchive={archive} onUnarchive={(tm) => void unarchive(tm)} />
        ))}
        {!pageMode ? (
          <View style={{ paddingHorizontal: 16, paddingVertical: 16, gap: 8 }}>
            <SheetActions>
              <Button colors={colors} label={t("teams.add")} icon="Plus" variant="outline" disabled={busy} onPress={openCreate} />
            </SheetActions>
          </View>
        ) : null}
        {archivedTeamCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showArchived }}
            onPress={() => setShowArchived((v) => !v)}
            style={{ minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10 }}
          >
            <Icon name="Archive" size={14} color={colors.foregroundMuted} />
            <Text style={{ fontSize: 12, color: colors.foregroundMuted }}>
              {showArchived ? t("teams.archived.hide") : fmt(t("teams.archived.showCount"), { count: archivedTeamCount })}
            </Text>
          </Pressable>
        ) : null}
      </SettingsCard>
      {canImportPack ? (
        pageMode ? (
          <View style={{ gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: importOpen }}
              onPress={() => setImportOpen((v) => !v)}
              style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, borderRadius: 8 }}
            >
              <Icon name="Package" size={15} color={colors.foregroundMuted} />
              <Text style={{ flex: 1, color: colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{t("teams.import.title")}</Text>
              <Icon name={importOpen ? "ChevronUp" : "ChevronDown"} size={15} color={colors.foregroundMuted} />
            </Pressable>
            {importOpen ? importCard : null}
          </View>
        ) : importCard
      ) : null}
      <Modal open={form !== null} onOpenChange={(open) => { if (!open) closeForm(); }} title={form?.create === true ? t("teams.addTitle") : t("teams.editTitle")}>
        <Modal.Content>
          {form !== null ? (
            <View style={{ gap: 4 }}>
              <InputField
                colors={colors}
                label={t("teams.label.id")}
                hint={t("teams.id.hint")}
                error={form.create ? teamIdError(form.draft.id) : null}
                initialValue={form.draft.id}
                onChangeText={(id) => setDraft({ id })}
                disabled={!form.create || busy}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <InputField
                colors={colors}
                label={t("teams.label.name")}
                error={form.draft.name.trim().length === 0 ? t("teams.name.required") : null}
                initialValue={form.draft.name}
                onChangeText={(name) => setDraft({ name })}
                disabled={busy}
              />
              <InputField
                colors={colors}
                label={t("teams.label.logo")}
                hint={t("teams.label.logo.hint")}
                initialValue={form.draft.logo}
                onChangeText={(logo) => setDraft({ logo })}
                disabled={busy}
              />
              {/* 成员多选：未归档 bot 点选 chips（roster 铁律 1–20 由 teamFormError 把关）。 */}
              <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 8 }}>
                <RowText colors={colors} label={t("teams.label.members")} hint={t("teams.label.members.hint")} error={membersInvalid ? (form.draft.memberIds.length < 1 ? t("teams.members.required") : t("teams.members.max")) : null} />
                {chipRows.length === 0 ? (
                  <Text style={{ fontSize: 13, color: colors.foregroundMuted }}>{t("teams.members.noneAvailable")}</Text>
                ) : (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {chipRows.map((bot) => {
                      const selected = form.draft.memberIds.includes(bot.id);
                      return (
                        <MemberChip key={bot.id} colors={colors} bot={bot} selected={selected} busy={busy} onToggle={() => toggleMember(bot.id)} />
                      );
                    })}
                  </View>
                )}
              </View>
              {/* lead 选择器：SearchPicker（选项=未归档 bot）；lead∈成员由 teamFormError 把关。 */}
              <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 8 }}>
                <RowText colors={colors} label={t("teams.label.lead")} hint={t("teams.label.lead.hint")} />
                <SearchPicker
                  colors={colors}
                  value={form.draft.leadId}
                  options={leadOptions}
                  onChange={(leadId) => setDraft({ leadId })}
                  disabled={busy}
                  texts={pickerTexts}
                />
              </View>
              <TextAreaField
                colors={colors}
                label={t("teams.label.instructions")}
                hint={t("teams.label.instructions.hint")}
                value={form.draft.instructions}
                onChangeText={(instructions) => setDraft({ instructions })}
                editable={!busy}
              />
              {conflict ? <View style={{ paddingHorizontal: 16 }}><Alert colors={colors} variant="warning" description={t("teams.conflict.hint")} /></View> : null}
              {error !== null ? <View style={{ paddingHorizontal: 16 }}><Alert colors={colors} variant="error" description={error} /></View> : null}
              <View style={{ paddingHorizontal: 16, paddingVertical: 16 }}>
                <SheetFooter>
                  <Button colors={colors} label={t("editors.cancel")} onPress={closeForm} variant="ghost" disabled={busy} style={{ flex: 1 }} />
                  <Button colors={colors} label={t("editors.save")} onPress={() => void saveForm()} variant="default" loading={busy} disabled={busy || formInvalid} style={{ flex: 1 }} />
                </SheetFooter>
              </View>
            </View>
          ) : null}
        </Modal.Content>
      </Modal>
    </View>
  );
}

/** 成员多选单芯片：V 批 minHeight 32 + hitSlop 6 = 44pt 触控；hover surface2（WIG，状态按项隔离）。 */
function MemberChip({ colors, bot, selected, busy, onToggle }: {
  colors: Colors;
  bot: { id: string; label: string; archived: boolean };
  selected: boolean;
  busy: boolean;
  onToggle(): void;
}) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: busy }}
      disabled={busy}
      onPress={onToggle}
      {...hoverProps}
      style={{
        minHeight: 32,
        justifyContent: "center",
        paddingVertical: 4,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.border,
        backgroundColor: selected || hovered ? colors.surface2 : "transparent",
        opacity: bot.archived ? 0.6 : 1,
      }}
    >
      <Text numberOfLines={1} style={{ fontSize: 13, color: selected ? colors.foreground : colors.foregroundMuted }}>{bot.label}</Text>
    </Pressable>
  );
}

function TeamRow({ colors, team, bots, disabled, onEdit, onArchive, onUnarchive }: {
  colors: Colors;
  team: Team;
  bots: readonly BotRow[];
  disabled?: boolean;
  onEdit(team: Team): void;
  onArchive(team: Team): void;
  onUnarchive(team: Team): void;
}) {
  const menu = useMenu();
  // 归档 team 服务端拒改（"team 已归档，拒绝修改"），菜单只给「恢复团队」；未归档给编辑与归档。
  const archived = team.archivedAt !== null;
  const lead = bots.find((bot) => bot.id === team.leadId);
  const leadLabel = lead ? lead.title || lead.name || lead.id : team.leadId;
  return (
    <PressableRow colors={colors} onPress={archived || disabled ? () => {} : () => onEdit(team)} accessibilityLabel={fmt(t("teams.a11y.edit"), { name: team.name })}>
      {() => (
        <>
          <Text style={{ fontSize: ui(16), width: 24 }}>{team.logo && team.logo.length > 0 ? team.logo : ""}</Text>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text numberOfLines={1} style={{ fontSize: ui(14), fontWeight: "500", color: colors.foreground }}>{team.name}</Text>
              {archived ? <Text style={{ color: colors.statusDanger, fontSize: 11, borderWidth: 1, borderColor: colors.statusDanger, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 }}>{t("bots.archivedBadge")}</Text> : null}
            </View>
            <Text numberOfLines={1} style={{ fontSize: ui(12), color: colors.foregroundMuted }}>
              {fmt(t("teams.leadLabel"), { name: leadLabel })} · {fmt(t("teams.memberCount"), { count: team.memberIds.length })} · {team.id}
            </Text>
          </View>
          <KebabButton
            colors={colors}
            label={t("teams.a11y.menu")}
            onOpen={(anchor) =>
              menu.open({
                anchor,
                title: t("teams.a11y.menu"),
                closeLabel: t("editors.menuClose"),
                entries: archived
                  ? [{ label: t("teams.unarchive.action"), icon: "RotateCcw", disabled: disabled === true, onSelect: () => onUnarchive(team) }]
                  : [
                      { label: t("editors.edit"), icon: "Pencil", disabled: disabled === true, onSelect: () => onEdit(team) },
                      { label: t("teams.archive.action"), icon: "Archive", destructive: true, disabled: disabled === true, onSelect: () => onArchive(team) },
                    ],
              })
            }
          />
        </>
      )}
    </PressableRow>
  );
}
