import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { archiveBot, createBot, getBot, updateBot, RevisionConflictError } from "../server/registry.ts";
import { exportUpstream, importUpstream } from "../server/compat.ts";

function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-reg-"));
}

const fixturePath = path.join(new URL(".", import.meta.url).pathname, "fixtures", "upstream-bot.json");

test("compat：import→export 与上游 golden fixture 等值", async () => {
  const json = await fs.readFile(fixturePath, "utf8");
  const bot = importUpstream(json);
  assert.equal(bot.schemaVersion, 1);
  assert.equal(bot.revision, 0);
  assert.equal(bot.primaryChatId, null);
  assert.equal(bot.providerOptions && Object.keys(bot.providerOptions).length, 0);
  const back = exportUpstream(bot);
  assert.deepEqual(JSON.parse(JSON.stringify(back)), JSON.parse(json));
});

test("registry：create→get→update（revision+1）→冲突→archive", async () => {
  const dir = await tmp();
  const base = {
    id: "bot_a",
    name: "A",
    provider: "openai",
    soul: "",
    routines: [],
    playbooks: [],
  };
  const created = await createBot(dir, {
    ...base,
    avatar: { seed: "a", palette: null, shape: "rounded", imageUrl: null },
    voice: { name: null, readReplies: false },
    createdAt: "2026-11-11T00:00:00.000Z",
    updatedAt: "2026-11-11T00:00:00.000Z",
  } as never);
  assert.equal(created.revision, 0);

  const updated = await updateBot(dir, { id: "bot_a", soul: "改过的 soul" }, 0);
  assert.equal(updated.revision, 1);
  assert.equal(updated.soul, "改过的 soul");

  await assert.rejects(updateBot(dir, { id: "bot_a", soul: "再改" }, 0), RevisionConflictError);

  const fetched = await getBot(dir, "bot_a", {});
  assert.equal(fetched?.bot.revision, 1);
  assert.equal(fetched?.flags.find((f) => f.id === "F01")?.effective, true);

  assert.equal(await archiveBot(dir, "bot_a"), true);
  const archived = await getBot(dir, "bot_a", {});
  assert.equal(archived?.bot.archived, true);
});
