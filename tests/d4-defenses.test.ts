import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { expandProviderSnapshotEntries } from "../client/provider-snapshot.ts";
import { summarizeDoctor } from "../client/doctor-model.ts";
import { daemonExposureWarning, isLoopbackListen } from "../shared/daemon-exposure.ts";
import { collectDaemonExposure } from "../server/daemon-exposure.ts";

interface TestEntry {
  provider: string;
  label?: string;
  enabled?: boolean;
  status?: string;
  models?: Array<Record<string, unknown>>;
  fetchedAt?: string;
  [key: string]: unknown;
}

test("compactSnapshot 展开：entries 非空时优先保留完整 entries（不被 compact 覆盖丢字段）", () => {
  const entries = [{ provider: "claude", label: "Claude", enabled: true, status: "ready", models: [{ id: "m1", label: "M1", isSelectable: true }], modes: [{ id: "default", label: "Default" }] }];
  const expanded = expandProviderSnapshotEntries({
    entries,
    compactSnapshot: { entries: [{ provider: "claude", models: [{ id: "other" }] }], thinkingSets: [] },
  });
  assert.equal(expanded.length, 1);
  assert.equal(expanded[0]!.provider, "claude");
  assert.deepEqual(expanded[0]!.modes, [{ id: "default", label: "Default" }]);
  assert.equal(expanded[0]!.models[0]!.id, "m1");
});

test("compactSnapshot 展开：entries 为空时按 thinkingSets 展开模型并还原 provider/thinkingOptions/defaultThinkingOptionId", () => {
  const expanded = expandProviderSnapshotEntries<TestEntry>({
    entries: [],
    compactSnapshot: {
      entries: [
        {
          provider: "codex",
          label: "Codex",
          enabled: true,
          status: "ready",
          models: [
            { id: "m1", label: "Model 1", thinkingSet: 0, defaultThinkingOptionId: "ignored", isSelectable: true },
            { id: "m2", label: "Model 2" },
            { id: "m3", label: "Model 3", thinkingSet: 9 },
          ],
        },
      ],
      thinkingSets: [{ options: [{ id: "low", label: "Low" }, { id: "high", label: "High" }], defaultOptionId: "low" }],
    },
    fetchedAt: { codex: "2026-12-30T00:00:00.000Z" },
  });
  assert.equal(expanded.length, 1);
  const entry = expanded[0]!;
  assert.equal(entry.provider, "codex");
  assert.equal(entry.label, "Codex");
  assert.equal(entry.enabled, true);
  assert.equal(entry.status, "ready");
  assert.equal(entry.fetchedAt, "2026-12-30T00:00:00.000Z");
  const [m1, m2, m3] = entry.models ?? [];
  assert.equal(m1!.provider, "codex");
  assert.equal(m1!.thinkingSet, undefined, "已展开的模型不再保留 thinkingSet 索引");
  assert.deepEqual(m1!.thinkingOptions, [{ id: "low", label: "Low" }, { id: "high", label: "High" }]);
  assert.equal(m1!.defaultThinkingOptionId, "low", "thinkingSet 的默认档位优先于模型自带值");
  assert.equal(m1!.isSelectable, true);
  assert.equal(m2!.thinkingOptions, undefined);
  assert.equal(m2!.provider, "codex");
  assert.equal(m3!.thinkingOptions, undefined, "thinkingSet 索引越界时不崩且不附加选项");
});

test("compactSnapshot 展开：二者皆空返回空数组；无 fetchedAt 时不附加字段", () => {
  assert.deepEqual(expandProviderSnapshotEntries({ entries: [] }), []);
  const expanded = expandProviderSnapshotEntries<TestEntry>({
    entries: [],
    compactSnapshot: { entries: [{ provider: "openai" }], thinkingSets: [] },
  });
  assert.equal(expanded.length, 1);
  assert.equal(expanded[0]!.provider, "openai");
  assert.equal(expanded[0]!.fetchedAt, undefined);
});

test("daemon 监听判定：回环与本地 socket 不告警，通配绑定与局域网地址需密码", () => {
  for (const listen of ["localhost:6767", "127.0.0.1:6767", "tcp://127.0.0.1:6767", "[::1]:6767", "::1", "unix:///tmp/paseo.sock", "/tmp/paseo.sock", "\\\\.\\pipe\\paseo"]) {
    assert.equal(isLoopbackListen(listen), true, `${listen} 应视作本地`);
  }
  for (const listen of ["0.0.0.0:6767", "[::]:6767", "192.168.1.20:6767", "paseo.local:6767", "10.0.0.1:6767"]) {
    assert.equal(isLoopbackListen(listen), false, `${listen} 应视作非回环`);
  }
  assert.equal(daemonExposureWarning("0.0.0.0:6767", false), true);
  assert.equal(daemonExposureWarning("[::]:6767", false), true);
  assert.equal(daemonExposureWarning("0.0.0.0:6767", true), false, "有密码时不告警");
  assert.equal(daemonExposureWarning("0.0.0.0:6767", null), false, "密码状态未知时不误报");
  assert.equal(daemonExposureWarning("127.0.0.1:6767", false), false);
  assert.equal(daemonExposureWarning(null, false), false);
});

test("Doctor 汇总纳入 daemon 暴露告警", () => {
  const base = {
    flags: [{ id: "F01", effective: true, requiresUnmet: [] }],
    circuitStates: {},
    bridgeHealth: {},
  };
  const exposed = summarizeDoctor({ ...base, environment: { listen: "0.0.0.0:6767", passwordConfigured: false } });
  assert.equal(exposed.daemonExposureWarn, true);
  assert.equal(exposed.hasIssues, true);
  const local = summarizeDoctor({ ...base, environment: { listen: "127.0.0.1:6767", passwordConfigured: false } });
  assert.equal(local.daemonExposureWarn, false);
  assert.equal(local.hasIssues, false);
  const secured = summarizeDoctor({ ...base, environment: { listen: "0.0.0.0:6767", passwordConfigured: true } });
  assert.equal(secured.daemonExposureWarn, false);
  assert.equal(secured.hasIssues, false);
});

test("collectDaemonExposure：读取 paseo.pid 与密码配置状态（PASEO_PASSWORD 或 config.daemon.auth.password，仅返回布尔）", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "bots-plus-exposure-"));
  try {
    await writeFile(path.join(home, "paseo.pid"), JSON.stringify({ pid: 1, listen: "0.0.0.0:6767" }));
    await writeFile(path.join(home, "config.json"), JSON.stringify({}));
    assert.deepEqual(await collectDaemonExposure(home, {}), { listen: "0.0.0.0:6767", passwordConfigured: false });

    await writeFile(path.join(home, "config.json"), JSON.stringify({ daemon: { auth: { password: "$2b$hash" } } }));
    assert.deepEqual(await collectDaemonExposure(home, {}), { listen: "0.0.0.0:6767", passwordConfigured: true });

    await writeFile(path.join(home, "config.json"), "{broken");
    assert.deepEqual(await collectDaemonExposure(home, { PASEO_PASSWORD: "secret" }), { listen: "0.0.0.0:6767", passwordConfigured: true });
    assert.deepEqual(await collectDaemonExposure(home, {}), { listen: "0.0.0.0:6767", passwordConfigured: null }, "config 损坏时状态未知");

    await rm(path.join(home, "paseo.pid"));
    assert.deepEqual(await collectDaemonExposure(home, {}), { listen: null, passwordConfigured: null });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
