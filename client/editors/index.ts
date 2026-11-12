// client/editors/index.ts
// editors 组件族统一出口（02-design §3.9 ② 级清单 · U4 集成面）。
//
// 写路径（所有编辑器的地基）：
//   const queue = useWriteQueue(client);            // 或 createWriteQueue(client)
//   <AvatarEditor bot={bot} colors={theme.colors} onCommit={(mutate) => queue.commit(bot.id, mutate)} onError={(m) => toast.error(m)} />
// 编辑器渲染各自的 SettingsCard（无标题头）——外层标题由集成方 SettingsSection 决定；
// bot 由调用方轮询/选中提供，onCommit 错误默认就地显示，onError 旁路接 toast。
// 纯逻辑（校验/预算/映射）在 form-logic.ts，独立可测；本桶按需转出。
export { createWriteQueue, isRevisionConflict, useWriteQueue } from "./write-queue.ts";
export type { BotCommit, BotPatch, WriteQueue, WriteQueueOptions } from "./write-queue.ts";
export { useBotForm, useCommitRun, ChipSelect, StringListField } from "./common.tsx";
export type { EditorBaseProps } from "./common.tsx";
export { fmt, newEditorId, utf8ByteLength, SOUL_WARN_BYTES, SOUL_HARD_BYTES, nameError, parseTriggers, coerceOptionValue, routineFormError, cadenceText, cronErrorText } from "./form-logic.ts";
export type { Playbook, Routine, RoutineDraft, ScheduleKind } from "./form-logic.ts";
export { AvatarEditor } from "./avatar-editor.tsx";
export { VoiceEditor } from "./voice-editor.tsx";
export { SoulEditor } from "./soul-editor.tsx";
export { PlaybooksEditor } from "./playbooks-editor.tsx";
export { ModelEditor } from "./model-editor.tsx";
export type { ModelEditorProps, ModelCatalog, ProviderCatalogEntry, ProviderModelOption } from "./model-editor.tsx";
export { SearchPicker } from "./search-picker.tsx";
export type { SearchPickerProps, SearchPickerTexts } from "./search-picker.tsx";
export { RoutineEditor } from "./routine-editor.tsx";
export { AccessEditor } from "./access-editor.tsx";
export type { AccessEditorProps, AccessFieldFlags } from "./access-editor.tsx";
