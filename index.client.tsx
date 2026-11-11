import type { PluginClientContext, PluginSidebarItemProps, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useEffect } from "react";
import { flagsListRpc } from "./shared/contracts.ts";
import { t } from "./shared/locales.ts";
// 首个静态 import：先注册 i18n 字典，再求值各 screen/editor（editors 模块顶层求值 t()）。
import "./client/register-locales.ts";
import { BotsScreen, BotDetailScreen } from "./client/bots-screen.tsx";
import { ApprovalsScreen } from "./client/approvals-screen.tsx";
import { DoctorScreen } from "./client/doctor-screen.tsx";
import { FlagsSettingsScreen } from "./client/flags-settings.tsx";
import { OfficePanel } from "./client/office-panel.tsx";
import { fmt } from "./client/editors/index.ts";

function BotsItem(props: PluginSidebarItemProps) {
  const active = props.currentScreen?.screenId === "bots" || props.currentScreen?.screenId === "bot-detail";
  return <SidebarRow icon="Bot" label="Bots+" active={active} onPress={() => props.openScreen({ screenId: "bots" })} />;
}

/**
 * OfficePanel + per-workspace 头部按钮：workspaceId 只在面板 props 里有（contribute 阶段
 * 没有），按 office-panel.tsx 头部片段的建议在面板挂载后注册、卸载时移除。
 */
function OfficePanelMount(props: PluginWorkspacePanelProps & { client: PluginClientContext }) {
  const { client, workspaceId } = props;
  useEffect(() => {
    const button = client.addHeaderButton({
      id: "bots-plus-office",
      workspaceId,
      button: {
        title: t("office.panel.title"),
        icon: "Bot",
        behavior: { kind: "action", onPress: () => client.openPanel("bots-plus-office", { workspaceId }) },
      },
    });
    return () => button.remove();
  }, [client, workspaceId]);
  return <OfficePanel {...props} />;
}

/**
 * host 级 F24 门控注册（office-panel.tsx 头部片段原样落地）：flagsListRpc({botId:null})
 * 查 host 生效 flags，F24 effective=false（含 requires F33 未满足、RPC 失败）一律不注册，
 * 下一次插件 reload 重试。变档实时性 v1 不做（reload 生效，见片段注释）。
 */
function registerOffice(client: PluginClientContext): () => void {
  const removers: Array<() => void> = [];
  let cancelled = false;
  void client
    .rpc(flagsListRpc, { botId: null })
    .then((result) => {
      if (cancelled) return;
      const f24 = result.flags.find((flag) => flag.id === "F24")?.effective ?? false;
      if (!f24) return;
      removers.push(
        client.addWorkspacePanel({
          id: "bots-plus-office",
          title: t("office.panel.title"),
          icon: "Bot",
          // explorer 侧栏旁的工作室面板；要全宽 surface 另议（v1 不做）。
          locations: ["explorer"],
          Component: (panelProps) => <OfficePanelMount {...panelProps} client={client} />,
        }),
      );
    })
    .catch(() => {
      // flags RPC 失败 = 服务端没起来：不注册，等下一次插件 reload。
    });
  return () => {
    cancelled = true;
    for (const remove of removers) remove();
  };
}

/** E 批（UI1–UI4）+ U4 集成：办公室面板注册（F24 门控）、头部按钮、i18n 字典注册。 */
export default function contribute(client: PluginClientContext) {
  const removers = [
    client.addScreen({ id: "bots", title: t("screen.bots.title"), Component: (p) => <BotsScreen {...p} client={client} /> }),
    client.addScreen({
      id: "bot-detail",
      title: (params) => fmt(t("screen.botDetail.title"), { id: params.botId ?? "" }),
      Component: (p) => <BotDetailScreen {...p} client={client} />,
    }),
    client.addScreen({ id: "approvals", title: t("screen.approvals.title"), Component: (p) => <ApprovalsScreen {...p} client={client} /> }),
    client.addScreen({ id: "doctor", title: t("screen.doctor.title"), Component: (p) => <DoctorScreen {...p} client={client} /> }),
    client.addSidebarHeaderItem({ id: "bots", title: "Bots+", Component: BotsItem }),
    client.addSettingsScreen({ id: "bots-plus-flags", title: t("screen.flags.title"), icon: "Bot", Component: (p) => <FlagsSettingsScreen {...p} client={client} /> }),
    client.addCommandCenterItem({
      id: "bots-plus",
      title: t("command.bots.title"),
      icon: "Bot",
      context: "global",
      keywords: ["bots", "bot", "routine", "flags", "doctor", "审批", "机器人"],
      onSelect: (context) => context.openScreen({ screenId: "bots" }),
    }),
    registerOffice(client),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
