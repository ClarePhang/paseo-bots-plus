/** Bots Plus 品牌 icon：与 assets/icon.png 同形（机器人头 + 天线「+」）的 Lucide 线条风
 * SVG 组件——`PluginIcon` 的 ComponentType 形态，接收宿主下发的 `{ size, color }`，
 * 跟随主题着色（彩色渐变版仅用于 manifest icon / README）。
 * 应用位：sidebar 行、header 按钮、office 面板、4 个设置屏、2 个 command center 项。 */
import type { PluginIconProps } from "@getpaseo/plugin/client";

export function LogoIcon({ size, color }: PluginIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {/* 头：圆角矩形（对应 PNG 的圆角头） */}
      <rect x={4.5} y={9.5} width={15} height={10} rx={3} />
      {/* 侧耳 */}
      <rect x={2.2} y={13} width={2.3} height={3} rx={0.8} />
      <rect x={19.5} y={13} width={2.3} height={3} rx={0.8} />
      {/* 天线杆 + 顶端「+」（bots plus 母题） */}
      <path d="M12 9.5 V6.5" />
      <path d="M9.5 4.5 H14.5" />
      <path d="M12 2 V6.5" />
      {/* 眼睛（实心）+ 口条 */}
      <circle cx={9} cy={14.5} r={1.1} fill={color} stroke="none" />
      <circle cx={15} cy={14.5} r={1.1} fill={color} stroke="none" />
      <path d="M10.2 17.2 H13.8" />
    </svg>
  );
}
