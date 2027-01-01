# Bots+ for Paseo

<p align="center">
  <img src="assets/promo/01-workspace.png" width="1000" alt="Bots+ for Paseo" />
</p>

<p align="center">
  <a href="https://github.com/ClarePhang/paseo-bots-plus/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ClarePhang/paseo-bots-plus/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-blue.svg" /></a>
  <img alt="Paseo >=0.23.0" src="https://img.shields.io/badge/Paseo-%3E%3D0.23.0-green.svg" />
</p>

<p align="center">English | <a href="README.zh-CN.md">简体中文</a></p>

**Safe, autonomous personal bots for [Paseo](https://paseo.sh).** Scheduled routines with circuit breakers, human-in-the-loop approvals, tamper-evident audit logs, and review-gated skills & MCP servers — all in one plugin that works on its own.

Bots+ is a native Paseo plugin (`paseo-plugin.json` manifest, sidebar screen, native settings pages, background scheduler) with English and Simplified Chinese built in. Companion plugins (`paseo-im` for IM channels, `Agent Observatory` for stop-reason telemetry) are **optional bridges** — core bot management, routines, memory, approvals, skills/MCP libraries and audit work without them.

## Why Bots+

- **Routines that survive unattended runs.** Daily / interval / once / cron schedules driven by the daemon-side plugin (the desktop app does not need to stay open). Overlapping runs skip cleanly, consecutive failures trip a circuit breaker and pause the routine, permission waits time out safely, and only pre-side-effect failures retry automatically.
- **Human approval where it matters.** Write and sensitive tool calls go through host permissions; read tools auto-allow only under an explicit `server/tool` `alwaysAllow` whitelist when `F10` is enabled (optional `policy.json` rules can force prompts or auto-deny sensitive calls, and `F33` enables owner-only IM remote approval). Memory-writeback proposals from dream become approval cards you review before applying. Memory writes show the exact entry and can be undone per entry.
- **Supply-chain guardrails for skills & MCP.** Skills enter per-bot use only after SHA-fingerprint review — editing files on disk after review invalidates the review. MCP servers support per-bot allowlists, connectivity probes and write-only secrets (values never come back over RPC and are masked in probe errors and logs).
- **Evidence you can verify.** Every mutation writes an audit record *before* acting, chained by SHA-256 hash per day. Files are written atomically with `0600` permissions and `O_NOFOLLOW` against symlink tricks. Runtime data stays under `<PASEO_HOME>/plugin-data/bots-plus/` (plus cross-plugin bridge files in `<PASEO_HOME>/plugin-data/bots-contract/` and short-lived temp clones in the OS temp dir).

## How it compares

| | `paseo-bots` / `personal-assistants` | **Bots+** |
| --- | --- | --- |
| Primary focus | Multi-chat personal assistants and custom chat surfaces | Autonomous scheduled work with strict safety guardrails |
| Chat UI | Built-in or custom chat panels | Uses Paseo's native agent chat directly (`Open main chat`) |
| Routines | Scheduled prompts | 4 schedule types, overlap skip, circuit breaker, permission-wait timeout, circuit & run status in Doctor |
| Skill / MCP trust | Install and attach | SHA review gate against on-disk tampering; write-only MCP secrets + probe |
| Audit & recovery | Activity history | Append-only SHA-256 hash-chained audit; per-entry memory undo with optimistic locking |
| Existing bots | — | One-click **upstream-compatible import/export** (Settings → Upstream compatibility) |

If you already use `paseo-bots`, you can import compatible bot definitions into Bots+ to gain circuit breakers, approval-gated changes and hash-chained audit without starting over.

## Screenshots

| Split workspace | Feature flags with dependency guardrails |
| --- | --- |
| ![Workspace](assets/screenshots/workspace.png) | ![Feature flags](assets/screenshots/flags.png) |

## Quick start (60 seconds)

**Requirements:** Paseo **`>=0.23.0`** (verified on host `0.23.0`) and Node.js `>=22.18.0` on the daemon host.

```sh
# Install from Git (use a release tag to pin a version)
paseo plugin add git:ClarePhang/paseo-bots-plus --ref v0.1.0-rc.5

# Or pin to the default branch
paseo plugin add git:ClarePhang/paseo-bots-plus

paseo plugin ls   # confirm bots-plus is running
```

Then in Paseo (press `Ctrl+R` in the desktop app if the sidebar entry was already cached):

1. Click **`Bots+`** in the left sidebar. On wide screens you get a two-pane workspace: bot list on the left (collapsible to a 56px avatar rail), details or dashboard on the right.
2. Click **`New bot` / `新建 bot`** at the bottom-left. Pick a name and provider to create it. If its chat was not auto-created yet, click the green **`Initialize & open main chat`** button at the top of the detail pane (runs also auto-initialize on their first trigger). Chats run in a dedicated workspace per bot.
3. In the bot's **Routines** section add a daily schedule (for example `09:00` with a prompt to summarize a repo). Open **Doctor** (`Doctor 自检`) any time to see an auto-generated summary of flags, circuit state and bridge health.

**Teams and approvals:**
- **Teams**: open `Teams` in the left workspace column. Team features require flag `F24` (plus `F33` tool injection); the view tells you what is off and links to the right settings tab instead of hiding silently.
- **Approvals**: the `Bots+` sidebar row shows a yellow badge with the pending count. Bots+ approvals govern plugin proposals (memory-write proposals execute on approval; notification cards are acknowledged only); host tool-permission prompts remain part of Paseo's own permission flow.

## Settings & feature flags

Open **`Bots+ Settings` / `Bots+ 设置`** from the sidebar gear menu, the workspace footer gear, command center (`Ctrl+K`), or host Settings. It has five sections on a left vertical rail:

- **General** — interface language (**Follow Paseo language** by default, or pin Simplified Chinese / English per device; unsupported host languages fall back to English, applies immediately) and default provider/preset for new bots.
- **Flags** — host-global or per-bot overrides for 28 implemented flags. Switch labels show plain-language names first, with the internal `Fxx` code in parentheses. Flags have `requires` dependency closures: you can always turn a flag **off**, and turning one **on** with unmet dependencies explains what is missing instead of failing silently. Retired placeholder directions live in [docs/roadmap.md](docs/roadmap.md).
- **Skills & MCP Library** — sub-tabs for Skills and MCP; review gates, per-bot enablement, secret configuration and MCP probes.
- **Presets** — save a proven bot as a reusable template.
- **Upstream compatibility** — import/export bot JSON compatible with `paseo-bots`.

Weekly read-only **Usage review** stats live in a collapsed card at the bottom of the **Flags** tab (deep links with `tab: "usage"` open Flags with that card expanded).

Feature flags are an advanced governance layer, not something you must touch for daily use. Default-on settings already cover routines, memory, approvals, skills/MCP libraries, audit and Doctor. The full matrix lives in [`docs/flags.md`](docs/flags.md).

## Security & privacy model

- **Audit before action** with per-day SHA-256 hash chains; audit (`F11`) cannot be turned off.
- **Secrets**: stored as write-only files under `<PASEO_HOME>/plugin-data/bots-plus/secrets/` (`0600`), never returned by list RPCs; logs and probe errors redact token-shaped strings and configured secret values. Runtime data never writes into this repository.
- **Supply chain**: library skills are reviewed by fingerprint and written into bot workspaces from reviewed copies; closing `F12` cleans up inactive copies.
- **No external telemetry**: usage counters (`F15`) are local JSONL files only.
- Details of what the plugin reads, writes and executes are documented in [`OVERVIEW.md`](OVERVIEW.md). To report a vulnerability, see [`SECURITY.md`](SECURITY.md).

## Development

```sh
npm ci
npm run typecheck                 # server + client TypeScript checks
npm test                          # node --test unit & contract tests
node scripts/check-i18n.mjs       # locale parity + untranslated literal check
npm run design-check              # LD-1..LD-5 gates (incl. RPC count anchor)
node scripts/check-redaction.mjs  # secret/path/identity redaction scan
paseo plugin install "$PWD" && paseo plugin reload bots-plus   # local dev loop
```

Architecture and behavior contracts are in [`docs/design.md`](docs/design.md) (RPC surface anchored at **48 RPCs** — LD-4). `docs/research/` and `docs/history/execution.md` are historical R&D records, not user documentation. Agent and contributor rules live in [`AGENTS.md`](AGENTS.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

[MIT](LICENSE)
