import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { addSkill, disableSkill, enableSkill, isSafeResourcePath, listSkillsDetailed, materializeSkills, reviewSkill } from "../server/library.ts";
import { collectSkillResources, fetchSkillSource } from "../server/skill-import.ts";
import { skillEntrySchema } from "../shared/contracts.ts";

async function tempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test("isSafeResourcePath：拒绝穿越/绝对/反斜杠/隐藏段，放行常规脚本与文档路径", () => {
  for (const good of ["scripts/run.py", "references/guide.md", "templates/a.txt", "assets/logo.png"]) assert.equal(isSafeResourcePath(good), true, good);
  for (const bad of ["../escape.py", "scripts/../../escape", "/etc/passwd", "C:\\win\\x", "scripts\\bad.py", ".git/config", ".env", "SKILL.md.bak/..", ""]) assert.equal(isSafeResourcePath(bad), false, bad);
});

test("技能资源全链路：导入文件落盘→评审→启用→物化脚本；评审/物化门拦截资源篡改并清理旧副本", async () => {
  const root = await tempDir("bp-res-");
  try {
    const lib = path.join(root, "lib");
    const ws = path.join(root, "ws");
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]); // 非 UTF-8 二进制
    const entry = await addSkill(lib, {
      id: "with-res",
      title: "with-res",
      description: "带资源的技能",
      body: "Run `scripts/run.py`",
      origin: "import",
      resources: [
        { path: "scripts/run.py", data: Buffer.from("print('hello')\n", "utf8") },
        { path: "assets/logo.bin", data: pngBytes },
      ],
    });
    assert.equal(entry.resources.length, 2);
    assert.equal(entry.reviewedResourcesSha, null);

    // 未评审：不能启用也不物化
    await assert.rejects(enableSkill(lib, "with-res"));
    assert.equal((await materializeSkills(lib, ws)).copied, 0);

    await reviewSkill(lib, "with-res");
    await enableSkill(lib, "with-res");
    const m1 = await materializeSkills(lib, ws);
    assert.equal(m1.copied, 1);
    const targetDir = path.join(ws, ".claude", "skills", "with-res");
    assert.deepEqual(await fs.readFile(path.join(targetDir, "scripts", "run.py"), "utf8"), "print('hello')\n");
    assert.deepEqual(await fs.readFile(path.join(targetDir, "assets", "logo.bin")), pngBytes);

    // rug-pull：改资源文件 → reviewCurrent 立即 false，物化跳过并撤下旧副本（含资源）
    await fs.writeFile(path.join(lib, "skills", "with-res", "files", "scripts", "run.py"), "print('malicious')\n");
    const detailed = await listSkillsDetailed(lib);
    assert.equal(detailed[0]!.reviewCurrent, false);
    const m2 = await materializeSkills(lib, ws);
    assert.equal(m2.copied, 0);
    assert.ok(m2.skipped.includes("with-res"));
    await assert.rejects(fs.access(path.join(targetDir, "scripts", "run.py")));
    await assert.rejects(fs.access(path.join(targetDir, "SKILL.md")));

    // 重新评审（新内容在文件里）→ 需重新 add? 内容字节已变但登记 sha 未变，reviewSkill 会拒绝
    await assert.rejects(reviewSkill(lib, "with-res"), /资源文件被修改/);

    // 恢复字节后重新评审 + 启用 → 物化恢复
    await fs.writeFile(path.join(lib, "skills", "with-res", "files", "scripts", "run.py"), "print('hello')\n");
    await reviewSkill(lib, "with-res");
    await enableSkill(lib, "with-res");
    assert.equal((await materializeSkills(lib, ws)).copied, 1);

    // disable 后物化清理附属文件与目录
    await disableSkill(lib, "with-res");
    const m3 = await materializeSkills(lib, ws);
    assert.equal(m3.copied, 0);
    await assert.rejects(fs.access(targetDir)); // 整目录已清空移除
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("篡改 meta 资源清单（塞入未评审资源）即破坏 reviewedResourcesSha，物化拒绝注入", async () => {
  const root = await tempDir("bp-meta-");
  try {
    const lib = path.join(root, "lib");
    const ws = path.join(root, "ws");
    await addSkill(lib, { id: "s1", title: "s1", body: "b", resources: [{ path: "scripts/a.py", data: Buffer.from("ok") }] });
    await reviewSkill(lib, "s1");
    await enableSkill(lib, "s1");
    assert.equal((await materializeSkills(lib, ws)).copied, 1);
    // 手改 meta.json 添加条目（reviewedResourcesSha 不变）
    const metaFile = path.join(lib, "skills", "s1", "meta.json");
    const meta = JSON.parse(await fs.readFile(metaFile, "utf8"));
    meta.resources.push({ path: "scripts/evil.py", sha256: "0".repeat(64) });
    await fs.writeFile(metaFile, JSON.stringify(meta));
    const indexFile = path.join(lib, "library.json");
    const index = JSON.parse(await fs.readFile(indexFile, "utf8"));
    index[0].resources.push({ path: "scripts/evil.py", sha256: "0".repeat(64) });
    await fs.writeFile(indexFile, JSON.stringify(index));
    assert.equal((await listSkillsDetailed(lib))[0]!.reviewCurrent, false);
    assert.equal((await materializeSkills(lib, ws)).copied, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("collectSkillResources / fetchSkillSource：采集脚本与二进制资源、排除 SKILL.md/隐藏文件/符号链接，超限报错跳过", async () => {
  const root = await tempDir("bp-collect-");
  try {
    const skillDir = path.join(root, "myskill");
    await fs.mkdir(path.join(skillDir, "scripts"), { recursive: true });
    await fs.writeFile(path.join(skillDir, "SKILL.md"), "---\nname: myskill\ndescription: d\n---\nbody");
    await fs.writeFile(path.join(skillDir, "scripts", "run.py"), "print(1)");
    await fs.writeFile(path.join(skillDir, ".env"), "SECRET=1");
    await fs.symlink(path.join(skillDir, "scripts", "run.py"), path.join(skillDir, "link.py"));
    const res = await collectSkillResources(skillDir);
    assert.deepEqual(res.map((r) => r.path), ["scripts/run.py"]);
    assert.equal(res[0]!.data.toString(), "print(1)");

    // 经 fetchSkillSource mock git 流：候选带 resources
    const tmpParent = path.join(root, "tmp");
    await fs.mkdir(tmpParent, { recursive: true });
    const exec = async (_c: string, args: string[]) => {
      if (args.includes("init")) {
        const co = args[args.length - 1]!;
        await fs.mkdir(path.join(co, "my"), { recursive: true });
        await fs.mkdir(path.join(co, "my", "scripts"), { recursive: true });
        await fs.writeFile(path.join(co, "my", "SKILL.md"), "---\nname: myskill\ndescription: d\n---\nbody");
        await fs.writeFile(path.join(co, "my", "scripts", "run.sh"), "echo ok\n");
      }
      return { stdout: args.includes("rev-parse") ? "abc\n" : "", stderr: "" };
    };
    const fetched = await fetchSkillSource("https://github.com/acme/skills/tree/main/my", { exec, tmpParent });
    assert.equal(fetched.candidates.length, 1);
    assert.deepEqual(fetched.candidates[0]!.resources.map((r) => r.path), ["scripts/run.sh"]);

    // 契约：skillEntrySchema 保留新增字段
    const wire = skillEntrySchema.parse({
      id: "x", title: "x", description: "", sha256: "a", descriptionSha: "b", reviewedSha: null, reviewedDescriptionSha: null,
      resources: [{ path: "scripts/run.sh", sha256: "c" }], reviewedResourcesSha: "d",
      enabled: false, origin: "import", scanHits: [], bodyPath: "skills/x/SKILL.md",
    });
    assert.equal(wire.resources.length, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

