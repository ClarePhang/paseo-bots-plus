import { useState } from "react";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, Modal, SettingsSection, SettingsSelect, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { botsListRpc, flagsListRpc, flagsSetRpc } from "../shared/contracts.ts";
import { FLAGS } from "../shared/flags.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";

const ringLabels = { core: "核心环", guard: "守护环", channel: "渠道环", smart: "智能环" } as const;
const sourceLabels: Record<string, string> = { default: "默认", host: "全局", bot: "bot 覆盖" };

/** E·复核 R4：host 作用域高风险 flag（非 low riskLevel）改档前二次确认。 */
interface PendingConfirm {
  id: string;
  next: boolean;
}

/** UI2：Flag 设置（全局 + bot 级）——挂 Settings → 插件设置；写路径=已审计 flags.set（F11）。
 *  host 设置面自带滚动（advisor E·复核 R3：不套 ScrollView）；写期间整组禁用（并发撞乐观锁）。 */
export function FlagsSettingsScreen({ theme, client }: PluginSurfaceProps & { client: PluginClientContext }) {
  const bots = useRpcPoll(client, botsListRpc, {}, 30_000);
  // 作用域编码："host" 哨兵与 botId 字符空间 [A-Za-z0-9_-] 无碰撞（前缀 @）。
  const [scopeKey, setScopeKey] = useState<string>("@host");
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const toast = useToast();
  const isHost = scopeKey === "@host";
  const botId = isHost ? null : scopeKey.slice(4);
  const flags = useRpcPoll(client, flagsListRpc, { botId }, 30_000);

  async function applySet(id: string, current: boolean) {
    setBusy(true);
    try {
      await client.rpc(flagsSetRpc, { scope: isHost ? "host" : "bot", botId, id, value: !current });
      flags.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function toggle(id: string, current: boolean) {
    const def = FLAGS.find((d) => d.id === id);
    if (isHost && def && def.riskLevel !== "low") {
      setPendingConfirm({ id, next: !current });
      return;
    }
    void applySet(id, current);
  }

  const rings = ["core", "guard", "channel", "smart"] as const;
  const scopeOptions = [
    { label: "全局（host 默认）", value: "@host" },
    ...(bots.data?.bots ?? []).filter((b) => !b.archived).map((b) => ({ label: `${b.title || b.name}（${b.id}）`, value: `@bot:${b.id}` })),
  ];
  return (
    <View style={{ gap: 12, paddingVertical: 8 }}>
      <SettingsSection title="作用域">
        <SettingsSelect label="生效范围" value={scopeKey} options={scopeOptions} onValueChange={setScopeKey} disabled={scopeOptions.length <= 1} />
        {scopeOptions.length <= 1 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, marginTop: 4 }}>尚无 bot，当前只有全局作用域。</Text>
        ) : null}
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, marginTop: 4 }}>
          开关显示当前生效值；bot 级覆盖优先于全局默认。requires 未满足时不自动级联开启（fail-closed）。
          已知仅全局生效：F11 审计、F15 遥测、F17 observatory、F21 webhook——bot 作用域切这些无运行时效果。
        </Text>
      </SettingsSection>
      {flags.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{flags.error}</Text> : null}
      {flags.loading ? <Loading /> : null}
      {rings.map((ring) => {
        const defs = FLAGS.filter((f) => f.ring === ring);
        const rows = (flags.data?.flags ?? []).filter((f) => defs.some((d) => d.id === f.id));
        if (rows.length === 0) return null;
        return (
          <SettingsSection key={ring} title={`${ringLabels[ring]} · ${defs.length} 项`}>
            {rows.map((f) => {
              const def = FLAGS.find((d) => d.id === f.id);
              const unmet = f.requiresUnmet;
              const locked = unmet.length > 0 && !f.effective;
              return (
                <SettingsSwitch
                  key={f.id}
                  label={`${f.id} ${def?.title ?? f.id}`}
                  hint={unmet.length > 0 ? `先开启依赖: ${unmet.join("、")}` : `默认${def?.default === "on" ? "开" : "关"} · 来源: ${sourceLabels[f.source] ?? f.source}`}
                  error={unmet.length > 0 ? `依赖未满足: ${unmet.join("、")}` : null}
                  value={f.effective}
                  disabled={busy || locked}
                  onValueChange={() => toggle(f.id, f.effective)}
                />
              );
            })}
          </SettingsSection>
        );
      })}
      <Modal title="确认修改全局开关" open={pendingConfirm !== null} onOpenChange={(open) => { if (!open) setPendingConfirm(null); }}>
        <Modal.Content>
          <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>
            {pendingConfirm
              ? `${pendingConfirm.id} 将在全局（host）作用域${pendingConfirm.next ? "开启" : "关闭"}。这是高风险开关（可能影响审批网关/webhook 监听等安全边界），立即对所有 bot 生效。`
              : ""}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, marginTop: 4 }}>
            服务器提示：关闭 F10 会移除全局读写审批网关；开启 F21 会创建 webhook 监听端口。
          </Text>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
            <Text
              onPress={() => {
                const c = pendingConfirm;
                setPendingConfirm(null);
                if (c) void applySet(c.id, !c.next);
              }}
              style={{ flex: 1, textAlign: "center", color: theme.colors.accentForeground, backgroundColor: theme.colors.accent, borderRadius: 8, paddingVertical: 10, fontSize: 14, fontWeight: "600" }}
            >
              确认修改
            </Text>
            <Text
              onPress={() => setPendingConfirm(null)}
              style={{ flex: 1, textAlign: "center", color: theme.colors.foreground, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, paddingVertical: 10, fontSize: 14 }}
            >
              取消
            </Text>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
