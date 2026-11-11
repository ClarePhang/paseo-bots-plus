import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { BotsScreen, BotDetailScreen } from "./client/bots-screen.tsx";
import { ApprovalsScreen } from "./client/approvals-screen.tsx";
import { DoctorScreen } from "./client/doctor-screen.tsx";
import { FlagsSettingsScreen } from "./client/flags-settings.tsx";

function BotsItem(props: PluginSidebarItemProps) {
  const active = props.currentScreen?.screenId === "bots" || props.currentScreen?.screenId === "bot-detail";
  return <SidebarRow icon="Bot" label="Bots+" active={active} onPress={() => props.openScreen({ screenId: "bots" })} />;
}

/** E 批（UI1–UI4，02-design §2 CLIENT 层）：Bots 面板/详情、审批卡、Doctor 页 + 侧边栏入口 + 设置页。 */
export default function contribute(client: PluginClientContext) {
  const removers = [
    client.addScreen({ id: "bots", title: "Bots+", Component: (p) => <BotsScreen {...p} client={client} /> }),
    client.addScreen({
      id: "bot-detail",
      title: (params) => `Bot ${params.botId ?? ""}`,
      Component: (p) => <BotDetailScreen {...p} client={client} />,
    }),
    client.addScreen({ id: "approvals", title: "Bots+ 审批", Component: (p) => <ApprovalsScreen {...p} client={client} /> }),
    client.addScreen({ id: "doctor", title: "Bots+ Doctor", Component: (p) => <DoctorScreen {...p} client={client} /> }),
    client.addSidebarHeaderItem({ id: "bots", title: "Bots+", Component: BotsItem }),
    client.addSettingsScreen({ id: "bots-plus-flags", title: "Bots+ Flags", icon: "Bot", Component: (p) => <FlagsSettingsScreen {...p} client={client} /> }),
    client.addCommandCenterItem({
      id: "bots-plus",
      title: "Bots+ 面板",
      icon: "Bot",
      context: "global",
      keywords: ["bots", "bot", "routine", "flags", "doctor", "审批", "机器人"],
      onSelect: (context) => context.openScreen({ screenId: "bots" }),
    }),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
