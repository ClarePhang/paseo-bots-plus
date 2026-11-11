// U4 集成：入口字典注册。本模块必须是 client 侧最先求值的代码——editors 在模块顶层
// 求值 t()（如 avatar-editor 的色板/形状选项常量），index.client.tsx 以首个静态 import
// 引入本模块，利用 ES 模块深度优先求值序保证字典先注册、后进编辑器。
import zhDict from "../shared/i18n/zh-CN.json" with { type: "json" };
import enDict from "../shared/i18n/en.json" with { type: "json" };
import { registerLocale } from "../shared/locales.ts";

registerLocale("zh-CN", zhDict);
registerLocale("en", enDict);
