/** useSettings 的串行 CAS 写封装（沿上游 useBotSettings 模式：写队列 + revision 冲突 reload 重试）。 */
import { useRef } from "react";
import { useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { botsPlusUiSettings, type BotsPlusUiValues } from "./sidebar-settings.ts";
import { errorText } from "./controls/native.ts";

function plainJson(values: BotsPlusUiValues): BotsPlusUiValues {
  return JSON.parse(JSON.stringify(values)) as BotsPlusUiValues;
}

export function useBotsPlusUi() {
  const settings = useSettings(botsPlusUiSettings);
  const latest = useRef(settings);
  latest.current = settings;
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const toast = useToast();

  const commit = (mutate: (values: BotsPlusUiValues) => BotsPlusUiValues): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = latest.current;
        if (current.status !== "ready") return false;
        if (await current.save(plainJson(mutate(current.values)), current.revision)) {
          await new Promise<void>((r) => setTimeout(() => r(), 0));
          return true;
        }
        await current.reload();
        await new Promise<void>((r) => setTimeout(() => r(), 50));
      }
      toast.error(latest.current.saveError ?? "settings conflict");
      return false;
    };
    const result = queue.current.then(run).catch((e: unknown) => {
      toast.error(errorText(e));
      return false;
    });
    queue.current = result.catch(() => false);
    return result;
  };

  return { settings, commit };
}
