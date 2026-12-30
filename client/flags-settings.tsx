import { useRef, useState } from "react";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, Loading, Modal, SettingsSection, SettingsSelect, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { botsListRpc, flagsListRpc, flagsSetRpc } from "../shared/contracts.ts";
import { FLAG_BY_ID, FLAGS, UNIMPLEMENTED_FLAGS, cascadeIfTurnedOff } from "../shared/flags.ts";
import type { FlagDef } from "../shared/flags.ts";
import { t } from "../shared/locales.ts";
import { Button, SearchField } from "./controls/index.ts";
import { errorText } from "./controls/native.ts";
import { fmt } from "./editors/index.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";

/** E·复核 R4：非低风险 flag（riskLevel≠low）改档前二次确认（M1：bot 作用域同样确认）。 */
interface PendingConfirm {
  id: string;
  next: boolean;
  /** advisor-2 P3：提交时用弹窗态冻结的 scope/botId（防宿主 Modal 非模态化时作用域漂移）。 */
  scopeKey: string;
}

/** M5：确认弹窗副作用说明按 flag 表驱动；未命中表的高风险走通用安全边界文案（medium 不显示）。 */
const CONFIRM_NOTE_KEYS: Record<string, string> = {
  F10: "flags.confirm.note.F10",
  F21: "flags.confirm.note.F21",
  F33: "flags.confirm.note.F33",
};

/** L1 UX 对齐（上游 BotsSettings 文案风格）：高频 flag 行内 hint 用「语义+后果+去哪改」三段式
 *  （flags.hint.<id>），其余沿用 flags.description——字典追加不改旧行。 */
const NAV_HINT_KEYS: Record<string, string> = {
  F10: "flags.hint.F10",
  F21: "flags.hint.F21",
  F24: "flags.hint.F24",
  F25: "flags.hint.F25",
  F33: "flags.hint.F33",
};

/** UI2：Flag 设置（全局 + bot 级）——挂 Settings → 插件设置；写路径=已审计 flags.set（F11）。
 *  host 设置面自带滚动（advisor E·复核 R3：不套 ScrollView）。
 *  H3：写期间按行禁用（busyIds per-flag 记账），确认弹窗提交共用同一记账，不再整组锁死。
 *  H2：依赖未满足的锁定行保持可点——点击仅 toast 提示依赖，不写 flags.set（fail-closed 不变）；
 *  「待依赖」徽标由行内 error（requiresUnmet 文案自带前缀）常驻承载。 */
export function FlagsSettingsScreen({ theme, client }: PluginSurfaceProps & { client: PluginClientContext }) {
  const bots = useRpcPoll(client, botsListRpc, {}, 30_000);
  // 作用域编码："host" 哨兵与 botId 字符空间 [A-Za-z0-9_-] 无碰撞（前缀 @）。
  const [scopeKey, setScopeKey] = useState<string>("@host");
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const toast = useToast();
  const isHost = scopeKey === "@host";
  const botId = isHost ? null : scopeKey.slice(4);
  const flags = useRpcPoll(client, flagsListRpc, { botId }, 30_000);
  /** U2（advisor-2 复审）：同作用域写串行链——host 路径 saveHostFlag 是 read-modify-write 无锁，
   *  两个不同 flag 并发写会静默丢一个；busyIds 只管视觉禁用，正确性靠本链（teams serialized 同思路）。 */
  const writeChains = useRef<Map<string, Promise<unknown>>>(new Map());
  function serializedWrite<T>(scope: string, op: () => Promise<T>): Promise<T> {
    const prev = writeChains.current.get(scope) ?? Promise.resolve();
    const next = prev.then(() => op(), () => op());
    const stored = next.then(() => undefined, () => undefined);
    writeChains.current.set(scope, stored);
    void stored.finally(() => {
      if (writeChains.current.get(scope) === stored) writeChains.current.delete(scope);
    });
    return next;
  }

  /** H3：写路径返回成败——确认弹窗失败时留在弹窗内可重试（成功才收起）。 */
  async function applySet(id: string, current: boolean): Promise<boolean> {
    setBusyIds((prev) => new Set(prev).add(id));
    try {
      await serializedWrite(scopeKey, async () => {
        await client.rpc(flagsSetRpc, { scope: isHost ? "host" : "bot", botId, id, value: !current });
        flags.refresh();
      });
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  function toggle(id: string, current: boolean) {
    const def = FLAG_BY_ID.get(id);
    if (def && def.riskLevel !== "low") {
      setPendingConfirm({ id, next: !current, scopeKey });
      return;
    }
    void applySet(id, current);
  }

  /** H1：确认弹窗提交防连点（confirmBusy 记账），成功才收起弹窗。 */
  const confirmBusy = pendingConfirm !== null && busyIds.has(pendingConfirm.id);
  async function confirmPending() {
    const c = pendingConfirm;
    if (!c || confirmBusy) return;
    const isHostC = c.scopeKey === "@host";
    const botIdC = isHostC ? null : c.scopeKey.slice(4);
    try {
      await serializedWrite(c.scopeKey, async () => {
        await client.rpc(flagsSetRpc, { scope: isHostC ? "host" : "bot", botId: botIdC, id: c.id, value: c.next });
        flags.refresh();
      });
      setPendingConfirm(null);
    } catch (e) {
      toast.error(errorText(e));
    }
  }

  /** M3：前端过滤（id/title/description，大小写不敏感），不新增 RPC。 */
  function flagMatches(def: FlagDef): boolean {
    const q = query.trim().toLowerCase();
    if (q === "") return true;
    return def.id.toLowerCase().includes(q) || t(`flags.title.${def.id}`).toLowerCase().includes(q) || def.title.toLowerCase().includes(q) || t(`flags.description.${def.id}`).toLowerCase().includes(q);
  }

  /** M7：依赖 id 标注所在环（「F24（智能环）」）；环信息取自 FLAGS（未知 id 原样返回）。 */
  function depWithRing(dep: string): string {
    const ring = FLAG_BY_ID.get(dep)?.ring;
    return ring ? fmt(t("flags.depWithRing"), { id: dep, ring: t(`common.ring.${ring}`) }) : dep;
  }

  const rings = ["core", "guard", "channel", "smart"] as const;
  const scopeOptions = [
    { label: t("flags.scope.hostOption"), value: "@host" },
    ...(bots.data?.bots ?? []).filter((b) => !b.archived).map((b) => ({ label: fmt(t("flags.scope.botOption"), { title: b.title || b.name, id: b.id }), value: `@bot:${b.id}` })),
  ];
  const mainFlags = FLAGS.filter((f) => !UNIMPLEMENTED_FLAGS.includes(f.id));
  const previewFlags = (flags.data?.flags ?? []).filter((f) => UNIMPLEMENTED_FLAGS.includes(f.id));
  const searchEmpty = query.trim() !== "" && !mainFlags.some(flagMatches);

  function renderRow(f: NonNullable<typeof flags.data>["flags"][number]) {
    const def = FLAG_BY_ID.get(f.id);
    const unmet = f.requiresUnmet;
    const description = def ? t(NAV_HINT_KEYS[f.id] ?? `flags.description.${def.id}`) : "";
    return (
      <SettingsSwitch
        key={f.id}
        label={`${t(`flags.title.${f.id}`)}（${f.id}）`}
        hint={
          unmet.length > 0
            ? description
            : `${description}\n${fmt(t("flags.defaultSourceHint"), {
                value: t(def?.default === "on" ? "flags.default.on" : "flags.default.off"),
                source: t(`common.source.${f.source}`),
              })}`
        }
        error={unmet.length > 0 ? fmt(t("flags.requiresUnmet"), { deps: unmet.map(depWithRing).join(t("common.listSeparator")) }) : null}
        value={f.requested ?? f.effective}
        disabled={busyIds.has(f.id)}
        onValueChange={(next) => {
          if (next && unmet.length > 0) {
            toast.show(fmt(t("flags.lockedToast"), { id: f.id, deps: unmet.map(depWithRing).join(t("common.listSeparator")) }), { variant: "info" });
            return;
          }
          toggle(f.id, f.requested ?? f.effective);
        }}
      />
    );
  }
  const noteKey = pendingConfirm
    ? CONFIRM_NOTE_KEYS[pendingConfirm.id] ?? (FLAG_BY_ID.get(pendingConfirm.id)?.riskLevel === "high" ? "flags.confirm.note.generic" : null)
    : null;
  return (
    <View style={{ gap: 12, paddingVertical: 8 }}>
      <SearchField colors={theme.colors} value={query} onChangeText={setQuery} placeholder={t("flags.search.placeholder")} clearLabel={t("flags.search.clear")} />
      <SettingsSection title={t("flags.scope.section")} info={t("flags.scope.info")}>
        <SettingsSelect label={t("flags.scope.label")} value={scopeKey} options={scopeOptions} onValueChange={setScopeKey} disabled={scopeOptions.length <= 1} />
        {scopeOptions.length <= 1 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, marginTop: 4 }}>{t("flags.scope.empty")}</Text>
        ) : null}
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, marginTop: 4 }}>{t("flags.scope.hintShort")}</Text>
      </SettingsSection>
      {flags.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{flags.error}</Text> : null}
      {flags.loading ? <Loading /> : null}
      {searchEmpty ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{t("flags.search.empty")}</Text> : null}
      {rings.map((ring) => {
        const defs = mainFlags.filter((f) => f.ring === ring && flagMatches(f));
        const rows = (flags.data?.flags ?? []).filter((f) => defs.some((d) => d.id === f.id));
        if (rows.length === 0) return null;
        return (
          <SettingsSection key={ring} title={fmt(t("flags.ringSection"), { ring: t(`common.ring.${ring}`), count: defs.length })} info={t(`flags.ringInfo.${ring}`)}>
            {rows.map((f) => renderRow(f))}
          </SettingsSection>
        );
      })}
      {previewFlags.length > 0 ? (
        <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 12, overflow: "hidden" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: previewOpen }}
            onPress={() => setPreviewOpen((v) => !v)}
            style={({ pressed }) => ({ minHeight: 46, flexDirection: "row", alignItems: "center", paddingHorizontal: 14, opacity: pressed ? 0.75 : 1 })}
          >
            <Text style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>{t("flags.preview.title")}</Text>
            <Icon name={previewOpen ? "ChevronUp" : "ChevronDown"} size={16} color={theme.colors.foregroundMuted} />
          </Pressable>
          {previewOpen ? (
            <View style={{ paddingBottom: 8, gap: 4 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, paddingHorizontal: 14, paddingBottom: 4 }}>{t("flags.preview.info")}</Text>
              {previewFlags.map((f) => renderRow(f))}
            </View>
          ) : null}
        </View>
      ) : null}
      <Modal title={t("flags.confirm.title")} open={pendingConfirm !== null} onOpenChange={(open) => { if (!open) setPendingConfirm(null); }}>
        <Modal.Content>
          <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>
            {pendingConfirm
              ? fmt(t("flags.confirm.body"), {
                  title: t(`flags.title.${pendingConfirm.id}`),
                  id: pendingConfirm.id,
                  scope: pendingConfirm.scopeKey === "@host" ? t("flags.confirm.scope.host") : fmt(t("flags.confirm.scope.bot"), { botId: pendingConfirm.scopeKey.slice(4) }),
                  action: pendingConfirm.next ? t("flags.confirm.action.on") : t("flags.confirm.action.off"),
                })
              : ""}
          </Text>
          {noteKey ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, marginTop: 4 }}>{t(noteKey)}</Text> : null}
          {pendingConfirm && !pendingConfirm.next ? (() => {
            const cascade = cascadeIfTurnedOff(flags.data?.flags ?? [], pendingConfirm.id);
            return cascade.length > 0 ? (
              <Text style={{ color: theme.colors.statusWarning, fontSize: 12, marginTop: 4 }}>{fmt(t("flags.confirm.cascadeNote"), { list: cascade.join(", ") })}</Text>
            ) : null;
          })() : null}
          {pendingConfirm && UNIMPLEMENTED_FLAGS.includes(pendingConfirm.id) ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: 12, marginTop: 4 }}>{t("doctor.unimplemented.note")}</Text>
          ) : null}
          <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
            <Button colors={theme.colors} label={t("flags.confirm.confirm")} variant="default" style={{ flex: 1 }} disabled={confirmBusy} loading={confirmBusy} onPress={() => void confirmPending()} />
            <Button colors={theme.colors} label={t("flags.confirm.cancel")} variant="outline" style={{ flex: 1 }} onPress={() => setPendingConfirm(null)} />
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
