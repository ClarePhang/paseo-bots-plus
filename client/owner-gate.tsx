// client/owner-gate.tsx
/**
 * Q60：非 Owner 协作者的友好权限空态。
 *
 * 宿主对插件 RPC 默认要求 `daemon.manage`（Owner 专属）：协作者账号打开 Bots+ 时，
 * 所有 RPC 以 `PluginAccessDeniedError`（message=`Session is not authorized for plugin RPC
 * <pluginId>.<method>`，code=access_denied）拒绝。此前各 surface 只是把该字符串当普通错误
 * 渲染，页面一片红字。本模块提供：
 * - `isOwnerGateError`：纯匹配器（类型守卫），识别宿主拒绝消息（大小写不敏感，容忍
 *   `errorText` 前后的传输包装残片）；匹配不到原样走各自既有错误呈现，fail-open。
 * - `OwnerGate`：居中说明卡——标题/正文/指引 + 保留原始错误做诊断。
 */
import { Icon, SettingsCard } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { t } from "../shared/locales.ts";
import { MONO_FONT, type Colors } from "./controls/native.ts";
import { isOwnerGateError, OWNER_GATE_PATTERN } from "./owner-gate-model.ts";

export { isOwnerGateError, OWNER_GATE_PATTERN };

export function OwnerGate({ colors, error }: { colors: Colors; error: string }) {
  return (
    <View style={{ flex: 1, padding: 16, justifyContent: "center" }}>
      <SettingsCard>
        <View style={{ alignItems: "center", gap: 10, paddingVertical: 28, paddingHorizontal: 18 }}>
          <Icon name="AlertTriangle" size={34} color={colors.statusWarning} />
          <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "600", textAlign: "center" }}>{t("owner.gate.title")}</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 13, lineHeight: 19, textAlign: "center" }}>{t("owner.gate.body")}</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, textAlign: "center" }}>{t("owner.gate.hint")}</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 10, fontFamily: MONO_FONT, textAlign: "center" }} numberOfLines={2}>
            {error}
          </Text>
        </View>
      </SettingsCard>
    </View>
  );
}
