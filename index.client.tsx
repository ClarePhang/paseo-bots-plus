import type { PluginClientContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import { t } from "./shared/locales.ts";
// 首个静态 import：先注册 i18n 字典，再求值各 screen/editor（editors 模块顶层求值 t()）。
import "./client/register-locales.ts";
import { BotsScreen, BotDetailScreen } from "./client/bots-screen.tsx";
import { MenuProvider } from "./client/controls/index.ts";
import { ApprovalsScreen } from "./client/approvals-screen.tsx";
import { DoctorScreen } from "./client/doctor-screen.tsx";
import { OfficePanel } from "./client/office-panel.tsx";
import { fmt } from "./client/editors/index.ts";
import { BotsPlusSettingsHub } from "./client/settings-hub.tsx";
import { LogoIcon } from "./client/logo-icon.tsx";
import { BotsPlusSidebarItem } from "./client/sidebar-item.tsx";
import { requestNewBotIntent } from "./client/workspace-layout.ts";
import { LocaleGate, useLocale } from "./client/locale-gate.tsx";
import { connectHostI18n } from "./client/locale-store.ts";


/**
 * OfficePanel + per-workspace 头部按钮：workspaceId 只在面板 props 里有（contribute 阶段
 * 没有），按 office-panel.tsx 头部片段的建议在面板挂载后注册、卸载时移除。
 */
function OfficePanelMount(props: PluginWorkspacePanelProps & { client: PluginClientContext }) {
  const { client, workspaceId } = props;
  const locale = useLocale();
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
  }, [client, workspaceId, locale]);
  return (
    <LocaleGate>
      <OfficePanel {...props} />
    </LocaleGate>
  );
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

const LEGACY_SETTINGS_TABS: readonly [string, string][] = [
  ["bots-plus-flags", "flags"],
  ["bots-plus-compat", "compat"],
  ["bots-plus-presets", "presets"],
  ["bots-plus-usage", "usage"],
  ["bots-plus-library", "library"],
];

/** E 批（UI1–UI4）+ U4 集成：办公室面板注册（F24 门控）、头部按钮、i18n 字典注册。 */
export default function contribute(client: PluginClientContext) {
  // 宿主语言变化实时同步 activeLocale（auto 模式下宿主切语言立即生效，无需重载插件）。
  const disconnectI18n = connectHostI18n(client.i18n);
  const removers = [
    client.addScreen({
      id: "bots",
      title: () => t("screen.bots.title"),
      // MenuProvider 在屏幕外层：屏幕本体的行 kebab（useMenu 在组件体）与子行必须读同一个 context，不能由屏幕自己包内层。
      // LocaleGate 在 MenuProvider 外层：切换语言重挂载整棵子树，同时关掉残留菜单。
      Component: (p) => (
        <LocaleGate>
          <MenuProvider colors={p.theme.colors} compact={p.layout.compact}>
            <BotsScreen {...p} client={client} />
          </MenuProvider>
        </LocaleGate>
      ),
    }),
    client.addScreen({
      id: "bot-detail",
      title: (params) => (typeof params.title === "string" && params.title ? params.title : fmt(t("screen.botDetail.title"), { id: params.botId ?? "" })),
      Component: (p) => (
        <LocaleGate>
          <MenuProvider colors={p.theme.colors} compact={p.layout.compact}>
            <BotDetailScreen {...p} client={client} />
          </MenuProvider>
        </LocaleGate>
      ),
    }),
    client.addScreen({ id: "approvals", title: () => t("screen.approvals.title"), Component: (p) => <LocaleGate><ApprovalsScreen {...p} client={client} /></LocaleGate> }),
    client.addScreen({ id: "doctor", title: () => t("screen.doctor.title"), Component: (p) => <LocaleGate><DoctorScreen {...p} client={client} /></LocaleGate> }),
    client.addSidebarHeaderItem({ id: "bots", title: "Bots+", Component: (p) => <LocaleGate><BotsPlusSidebarItem {...p} client={client} /></LocaleGate> }),
    // 批 M：宿主 Settings 只挂 1 个 Bots+ 入口；带 Tab 参数跳转走 screen 路由（addSettingsScreen 无 params）。
    client.addSettingsScreen({ id: "bots-plus-settings", title: t("settings.hub.title"), icon: LogoIcon, Component: (p) => <LocaleGate><BotsPlusSettingsHub {...p} client={client} /></LocaleGate> }),
    client.addScreen({
      id: "bots-plus-settings-screen",
      title: () => t("settings.hub.title"),
      Component: (p) => <LocaleGate><BotsPlusSettingsHub {...p} client={client} screenMode initialTab={typeof p.params.tab === "string" ? p.params.tab : undefined} /></LocaleGate>,
    }),
    // 旧 5 个设置 id 兼容为 screen 重定向壳（不再出现在宿主 Settings 列表；旧 openScreen 跳转直达对应 Tab）。
    ...LEGACY_SETTINGS_TABS.map(([legacyId, tab]) =>
      client.addScreen({
        id: legacyId,
        title: () => t("settings.hub.title"),
        Component: (p) => <LocaleGate><BotsPlusSettingsHub {...p} client={client} screenMode initialTab={tab} /></LocaleGate>,
      }),
    ),
    client.addCommandCenterItem({
      id: "bots-plus",
      title: t("command.bots.title"),
      icon: LogoIcon,
      context: "global",
      keywords: ["bots", "bot", "routine", "flags", "doctor", "审批", "机器人"],
      onSelect: (context) => context.openScreen({ screenId: "bots" }),
    }),
    client.addCommandCenterItem({
      id: "bots-plus-new-bot",
      title: t("bots.command.newBot"),
      icon: "Plus",
      context: "global",
      keywords: ["new bot", "create bot", "新建 bot", "创建机器人", "bots"],
      onSelect: (context) => {
        requestNewBotIntent();
        context.openScreen({ screenId: "bots" });
      },
    }),
    client.addCommandCenterItem({
      id: "bots-plus-open-settings",
      title: t("settings.hub.title"),
      icon: "Settings2",
      context: "global",
      keywords: ["settings", "设置", "flags", "配置", "bots settings"],
      onSelect: (context) => context.openScreen({ screenId: "bots-plus-settings-screen", params: { tab: "general" } }),
    }),
    client.addCommandCenterItem({
      id: "bots-plus-usage",
      title: t("usage.screen.title"),
      icon: LogoIcon,
      context: "global",
      keywords: ["usage", "用量", "review", "评审", "flags"],
      onSelect: (context) => context.openScreen({ screenId: "bots-plus-settings-screen", params: { tab: "usage" } }),
    }),
    client.addCommandCenterItem({
      id: "bots-plus-approvals",
      title: t("screen.approvals.title"),
      icon: "ShieldCheck",
      context: "global",
      keywords: ["approvals", "approval", "审批", "确认", "pending"],
      onSelect: (context) => context.openScreen({ screenId: "approvals" }),
    }),
    client.addCommandCenterItem({
      id: "bots-plus-doctor",
      title: t("screen.doctor.title"),
      icon: "Stethoscope",
      context: "global",
      keywords: ["doctor", "诊断", "自检", "health"],
      onSelect: (context) => context.openScreen({ screenId: "doctor" }),
    }),
    registerOffice(client),
  ];
  return () => {
    for (const remove of removers) remove();
    disconnectI18n();
  };
}
