import type { PluginClientContext, PluginSidebarItemProps, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useEffect } from "react";
import { t } from "./shared/locales.ts";
// 首个静态 import：先注册 i18n 字典，再求值各 screen/editor（editors 模块顶层求值 t()）。
import "./client/register-locales.ts";
import { BotsScreen, BotDetailScreen } from "./client/bots-screen.tsx";
import { ApprovalsScreen } from "./client/approvals-screen.tsx";
import { DoctorScreen } from "./client/doctor-screen.tsx";
import { FlagsSettingsScreen } from "./client/flags-settings.tsx";
import { CompatSettingsScreen } from "./client/compat-settings.tsx";
import { PresetsSettingsScreen } from "./client/presets-settings.tsx";
import { UsageReviewScreen } from "./client/usage-review.tsx";
import { OfficePanel } from "./client/office-panel.tsx";
import { fmt } from "./client/editors/index.ts";
import { LibrarySettingsScreen } from "./client/library-settings.tsx";
import { LogoIcon } from "./client/logo-icon.tsx";

function BotsItem(props: PluginSidebarItemProps) {
  const active = props.currentScreen?.screenId === "bots" || props.currentScreen?.screenId === "bot-detail";
  return <SidebarRow icon={LogoIcon} label="Bots+" active={active} onPress={() => props.openScreen({ screenId: "bots" })} />;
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
        icon: LogoIcon,
        behavior: { kind: "action", onPress: () => client.openPanel("bots-plus-office", { workspaceId }) },
      },
    });
    return () => button.remove();
  }, [client, workspaceId]);
  return <OfficePanel {...props} />;
}

/**
 * 办公室面板注册（v1.2 register-then-verify）：contribute 同步期**无条件注册**。
 * 实测（LV-11 FAIL，2026-11-12）：v1 的异步 .then 里 addWorkspacePanel 被 App 吞掉——
 * 面板注册面只认 contribute 同步期（lobby 同款约束）；F24 前置查询路线作废。
 * F24 门控移入面板组件内（flags 30s 轮询：off=未启用空态；开启后 ≤30s 自动出现，无需 reload）。
 */
function registerOffice(client: PluginClientContext): () => void {
  return client.addWorkspacePanel({
    id: "bots-plus-office",
    title: t("office.panel.title"),
    icon: LogoIcon,
    // explorer 侧栏旁的工作室面板；要全宽 surface 另议（v1 不做）。
    locations: ["explorer"],
    Component: (panelProps) => <OfficePanelMount {...panelProps} client={client} />,
  });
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
    client.addSettingsScreen({ id: "bots-plus-flags", title: t("screen.flags.title"), icon: LogoIcon, Component: (p) => <FlagsSettingsScreen {...p} client={client} /> }),
    client.addSettingsScreen({ id: "bots-plus-compat", title: t("compat.screen.title"), icon: LogoIcon, Component: (p) => <CompatSettingsScreen {...p} client={client} /> }),
    client.addSettingsScreen({ id: "bots-plus-presets", title: t("presets.screen.title"), icon: LogoIcon, Component: (p) => <PresetsSettingsScreen {...p} /> }),
    client.addSettingsScreen({ id: "bots-plus-usage", title: t("usage.screen.title"), icon: LogoIcon, Component: (p) => <UsageReviewScreen {...p} client={client} /> }),
    client.addSettingsScreen({ id: "bots-plus-library", title: t("library.screen.title"), icon: LogoIcon, Component: (p) => <LibrarySettingsScreen {...p} client={client} /> }),
    client.addCommandCenterItem({
      id: "bots-plus",
      title: t("command.bots.title"),
      icon: LogoIcon,
      context: "global",
      keywords: ["bots", "bot", "routine", "flags", "doctor", "审批", "机器人"],
      onSelect: (context) => context.openScreen({ screenId: "bots" }),
    }),
    client.addCommandCenterItem({
      id: "bots-plus-usage",
      title: t("usage.screen.title"),
      icon: LogoIcon,
      context: "global",
      keywords: ["usage", "用量", "review", "评审", "flags"],
      onSelect: (context) => context.openSettings("bots-plus-usage"),
    }),
    registerOffice(client),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
