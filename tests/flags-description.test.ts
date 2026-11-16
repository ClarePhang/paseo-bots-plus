/** M2a（advisor-2 复审）：flags.description.* 动态键覆盖门禁——新增 flag 漏描述键时此测试红（UI 会裸显键名）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { FLAGS } from "../shared/flags.ts";

const zh = JSON.parse(await readFile(new URL("../shared/i18n/zh-CN.json", import.meta.url), "utf8")) as Record<string, string>;
const en = JSON.parse(await readFile(new URL("../shared/i18n/en.json", import.meta.url), "utf8")) as Record<string, string>;

test("M2a：34 个 flag 逐一有 flags.description.{id} 描述键（zh+en 双语，非空非键名）", () => {
  for (const def of FLAGS) {
    const key = `flags.description.${def.id}`;
    for (const [lang, dict] of [["zh", zh], ["en", en]] as const) {
      const v = dict[key];
      assert.ok(v, `${lang} 缺描述键: ${key}`);
      assert.ok(!v.startsWith("flags.description."), `${lang} 描述键裸显键名: ${key}`);
      assert.ok(v.trim().length >= 4, `${lang} 描述过短: ${key}="${v}"`);
    }
    assert.notEqual(zh[key], en[key], `${key} zh/en 同文（疑似未翻译）`);
  }
});
