# Bots+

## What it does

Bots+ is a native Paseo plugin (`bots-plus`) for running personal bots on your own Paseo host. It combines a bot registry, dedicated workspaces and chats, scheduled routines with circuit breakers, approval cards for write-back proposals, a review-gated library of skills and MCP servers, reversible memory, and a hash-chained audit log.

Core features work with Bots+ alone. Two companion plugins are optional bridges: `paseo-im` exchanges bot targets and approval decisions through local files when IM channel flags (`F20`, `F23`) are enabled; Agent Observatory export files are read when `F17` is enabled for stop-reason attribution and automatic retry checks (`F18` depends on `F05` and `F17`). When a bridge plugin is absent, its bridge status shows as off and is not treated as a fault.

## How it works

- Each bot has a registry record with optimistic-lock revisions and snapshot history, a dedicated Paseo workspace, a primary chat, and a routine chat.
- A routine can be scheduled as daily, interval, once, or cron. Runs are single-flight per routine; an unfinished previous run is skipped (`F06`), consecutive failures trip a circuit breaker (`F07`), and a routine waiting on host tool permission beyond the timeout is marked `interrupted` instead of holding the slot.
- The bot detail view shows recent run history with status, a redacted summary of the last assistant reply, and links to the chats. Chat logs for plugin-owned chats are written with redaction and local-time day boundaries.
- Approvals are plugin proposal cards. Memory-write cards are decided and applied by one server-side coordinator: approving executes the write-back and stores the apply state on the card, so a failed apply stays visible across reloads and can be retried idempotently. Notification cards only record acknowledgement. The approvals page is separate from Paseo's own host tool-permission prompts.
- Memory edits from the UI, from dream proposals, and direct file-tool edits made by bots are journaled with hashes; entries can be undone individually when the current content still matches the recorded hash. A skill draft can be learned from a bot's conversation via a detail-page form button (`library.skills.learn`, `F14`) into the library's review-and-enable gate (no approval card is created), and dream can propose memory consolidation as approval cards (`F26`, off by default).
- Skills and MCP servers live in a shared library with review gates: skills are fingerprinted by content so external edits invalidate review, and MCP servers declare environment variables and header keys whose values are stored as write-only local secrets. An explicit probe stores a tool snapshot for review.
- Every write mutation appends an audit entry to a hash-chained log before execution. The chain is checked by the Doctor page.
- Interface text is available in English and Simplified Chinese. It follows the Paseo app language by default (other host languages fall back to English) and can be pinned to Simplified Chinese or English per device in Bots+ Settings.

## Setup

- Paseo `>=0.23.0`.
- Node.js `>=22.18.0` on the daemon host (the plugin ships TypeScript entry points compiled by the host; Node type stripping is used by repository scripts and tests).
- No runtime third-party packages are installed. `zod` and `@getpaseo/plugin` are provided by the host compiler and runtime; all other imports are Node built-ins.
- No external accounts or tokens are required for core features. Optional bridges use the companion plugins mentioned above; MCP servers and their secret values are configured explicitly by you.
- Device-local UI preferences (interface language, pinned sidebar bots, workspace list state, new-bot defaults) use Paseo's plugin device settings and send no plugin RPC.

## Capabilities and settings

Open **Bots+ Settings** from the sidebar entry, the workspace footer button, the command center, or the host Settings page. Wide layouts use a left navigation rail with five sections:

- **General** — interface language and the default provider and preset for new bots.
- **Flags** — 28 implemented flags with host-global defaults and per-bot overrides. Flags have dependency closures: turning a flag off is always allowed; turning it on with unmet dependencies explains what is missing. Audit (`F11`) is always on. Placeholder directions retired on 2026-12-30 are recorded in `docs/roadmap.md`.
- **Skills & MCP Library** — sub-tabs for skills and MCP entries with review, enablement, secret configuration, and MCP tool probing. Skills can also be imported from explicit GitHub or skills.sh URLs with their companion files into pending drafts that require review and enablement.
- **Presets** — save a configured bot as a reusable template.
- **Upstream compatibility** — import and export bot JSON compatible with `paseo-bots`.
- The usage review panel is folded into the bottom of the Flags section by default.

The sidebar entry is one `Bots+` row with a pending-approval badge. The workspace view is a split layout on wide screens (collapsible bot list with search, plus overview, embedded bot details, or teams) and a single-column flow on narrow screens. Bots and teams can be archived and restored instead of being deleted; archived items keep their files, history, and audit records. Bots+ does not expose a hard-delete RPC. Teams require `F24` (and tool injection `F33`).

## Data access, network, and subprocesses

- **Reads**: host agent and workspace metadata, provider model catalog, plugin RPC inputs, an optional Observatory export file under `$PASEO_HOME` when `F17` is enabled, and memory or skill files inside a bot workspace (read with `O_NOFOLLOW` and bounded size).
- **Writes**: runtime data stays under `$PASEO_HOME/plugin-data/bots-plus/` (bot registry, run records, hash-chained audit log, memory journal, chat logs, local usage JSONL, secret files with `0600` permissions, relay state, and private state files), plus cross-plugin bridge files in `$PASEO_HOME/plugin-data/bots-contract/` (IM targets and decision handoffs shared with `paseo-im`, Observatory export), plus memory and skill copies inside each bot workspace. Temporary `git fetch` clones use the OS temp directory and are removed immediately afterward. Nothing is written into the plugin source repository.
- **Model calls**: routines run through host agent sessions. The routine prompt, conversation context, and tool results are sent to the configured model provider under the same terms as any Paseo chat. Bots+ does not upload telemetry; local usage counters (`F15`) stay on the host.
- **Network and subprocesses**: an optional webhook listener (`F21`, off by default) and an optional plugin tool relay (`F33`, off by default) open local ports only when enabled. MCP stdio servers run the command, arguments, and environment you configure; probing or contacting an HTTP MCP server sends requests to the URL you configure. Only when you explicitly submit a skill URL and start the import, a shallow `git fetch` from `github.com` runs in an isolated temp directory (removed immediately afterward) to read `SKILL.md` and companion resource files (scripts, templates, and docs, capped in count and total size) into pending drafts in the local library. No scripts or hooks from the fetched repo are executed during import, and files are only copied into a bot workspace after review and enablement. Nothing is downloaded during setup, activation, or MCP probing.

## Permissions and safety boundaries

- All 49 plugin RPCs use Paseo's default permission requirement (`daemon.manage`), which is Owner-only. A non-Owner collaborator who can see the plugin interface is denied on RPC calls; approving cards, editing bots, and triggering model sessions require the Owner account.
- Host tool-permission prompts go through Paseo's own permission flow by default. Bots+ automatically answers `allow` only when `F10` is on and the tool is classified read and matches the bot's explicit `server/tool` `alwaysAllow` entry (sensitive tools are never auto-allowed; optional `policy.json` rules can force `ask` or auto-deny sensitive calls). When `F33` is enabled, Bots+ also responds to remote approval or rejection commands sent by the bound owner through the IM bridge.
- Routine runs and bot chats execute with the working directory and tool permissions configured for the bot workspace; the approval page governs plugin proposal cards, not arbitrary host tool use.
- The relay and webhook listener are off by default; enabling them is an explicit flag change recorded in the audit log.

## Known limitations

1. Six placeholder flags were retired from the matrix on 2026-12-30 (morning briefing, event triggers, model router, voice runtime, Composio apps, cross-host dispatch); future directions live in `docs/roadmap.md`. `F03` gates model editing only; already saved model settings stay effective. `F25` bot delegation requires `F33`.
2. There is no physical deletion. Archiving is reversible and preserves data and the audit chain; ids are reused through restore.
3. MCP server changes are injected reliably when a new chat is created or a session is re-provisioned. Host `setOptions` does not hot-apply `mcpServers` to existing sessions, so existing primary chats need a new or re-provisioned session to pick up MCP changes (the sync status reports this honestly rather than claiming a live update).
4. Voice fields are kept for upstream data compatibility only. No dedicated voice section or text-to-speech runtime is provided.
5. Proposal cards are not mirrored into the agent chat timeline; they are shown through plugin RPCs and the approvals screen.
6. The approvals page handles Bots+ proposal cards only; routine host tool-permission prompts use Paseo's permission flow except for the explicit whitelist auto-allow and IM remote approval cases above.
7. Usage review data is a local statistical aid only (single user, fewer than 8 samples shows `insufficient`). It never promotes or demotes flags automatically.
