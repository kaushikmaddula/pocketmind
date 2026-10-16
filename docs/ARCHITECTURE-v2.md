# PocketMind v2 — architecture and build rules

Plan and reasons: `docs/ROADMAP.md`. Status: `harness/pocketmind-tracker.md`.

## Shape

```
mobile/   Native iOS app (Expo SDK 58, Expo Router, TypeScript). Main client.
brain/    Cloudflare Worker + one Durable Object ("Brain", SQLite). Runs the harness, tools, subagents, tasks,
          schedules, connectors. Single owner, bearer-token auth. Source of truth for chats and memory.
shared/   protocol.ts — the client ↔ Brain contract (types only, no deps). Imported by brain and mobile.
evals/    Answer-quality eval set + runner (scores the live Brain).
src/ api/ The v1 web PWA (live at pocketmind-omega.vercel.app). Keeps working on its own; housekeeping only for now.
```

Decisions (2026-10-16, owner said "go ahead, all features, native iOS"):
- The Brain server holds the owner's OpenRouter key and connector tokens (encrypted at rest). "No backend" from v1 is
  intentionally dropped for v2; the web app stays backend-free.
- Bundle id `com.kaushikmaddula.pocketmind`, Apple team `873AX79CMH` (paid), Expo owner `kaushik1004`.
- Worker name `pocketmind-brain` on the owner's Cloudflare account.
- Native UI ports the existing PocketMind design language (tokens in `src/index.css`): ChatGPT-style neutral palette,
  system font, dark default + light. No new visual style until the owner sends reference images.

## Brain internals

All requests: Worker checks `Authorization: Bearer <OWNER_TOKEN>` → forwards to the single DO (`idFromName('owner')`).
Inside the DO, modules plug in through `brain/src/contracts.ts` (`BrainModule`, hooks, `RunContext`, `Tool`):

| Module | Owner agent | Folder |
|---|---|---|
| core | brain-core | `brain/src/core/**`, `brain/src/index.ts`, `brain/wrangler.jsonc`, `brain/test/core/**` |
| harness | brain-harness | `brain/src/harness/**`, `brain/test/harness/**`, `evals/**` |
| tools | brain-tools | `brain/src/tools/**`, `brain/test/tools/**` |
| agents + connectors | brain-agents | `brain/src/agents/**`, `brain/src/connectors/**`, `brain/test/agents/**`, `brain/test/connectors/**` |

Controller-owned (edit only via the controller): `shared/protocol.ts`, `brain/src/contracts.ts`, `brain/src/modules.ts`,
`docs/**`, `harness/**`. brain-core may add to `contracts.ts` (additive only) and must report it.
Everyone may add dependencies to `brain/package.json` (the controller resolves lockfile conflicts at merge).

Modules use core only through `brain/src/core/api.ts` (stable signatures) — never core's tables directly.
Route ownership: core = health, me, chat, runs, conversations, search, feedback, attachments, models, settings,
approvals, device-actions, usage, devices, import; harness = memories, profile, style; tools = library;
agents = assistants, projects, tasks, schedules, briefing; connectors = connectors.

Tool names (so the router and prompts can refer to them):
- tools: `web_search`, `web_fetch`, `run_code`, `search_chats`, `search_library`, `read_library_item`,
  `read_attachment`, `generate_image`, `create_artifact`, `update_artifact`, `weather`, `convert_currency`, `get_time`
- harness: `remember`, `recall_memory`, `forget_memory`, `update_profile`
- agents: `spawn_agents`, `deep_research`, `create_schedule`, `list_tasks`, device actions
  (`create_reminder`, `add_calendar_event`, `run_shortcut`, `open_url`, `draft_whatsapp`, `draft_sms`, `call_phone`,
  `compose_email_on_phone`, `copy_to_clipboard`, `set_alarm`)
- connectors: `github_*`, `vercel_*`, `gmail_*`, `calendar_*`, `drive_*`, `notion_*`, `telegram_*`, `browser_*`, `mcp_*`

## Mobile internals

| Area | Owner agent | Folder |
|---|---|---|
| App (all screens, API client, cache, device-action executor) | mobile-app | `mobile/**` except below |
| Native extras (widgets, share extension, Siri/App Intents, push, quick actions, on-device model) | mobile-native | `mobile/targets/**`, `mobile/plugins/**`, `mobile/modules/**`, `mobile/src/native/**` |

mobile-native may add plugins to `mobile/app.json` and deps to `mobile/package.json`; mobile-app owns everything else.

## Rules for every agent

- Branch: `git fetch origin && git checkout -B <your branch> origin/dev` first. Commit + push your branch often
  (`WIP:` while partial). Never push to `main` or `dev`. Never force-push.
- Secrets: `export OPENROUTER_API_KEY="$(security find-generic-password -s codex-openrouter-api-key -w)"`.
  Never print, log or commit keys/tokens. Local Worker secrets go in `brain/.dev.vars` (gitignored).
- Live proof: passing tests don't prove a network path. Prove each external call live, smallest first, and report
  what it actually returned. Use cheap models for tests; keep your total live spend under about $3.
- Local Worker ports: core 8787, harness 8788, tools 8789, agents 8790. Only brain-core deploys `pocketmind-brain`.
- iOS simulator: only one at a time on this Mac (16 GB RAM). Acquire `mkdir /tmp/pocketmind-ios-sim.lock` before any
  `expo run:ios` / `xcodebuild` / simulator boot (wait and retry if it exists); `rmdir` it after
  `xcrun simctl shutdown all`. Use `export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`.
  Never boot an Android emulator.
- Quality: production code, strict TypeScript, tests for logic. Match the style of the v1 code in `src/` (short doc
  comments that explain why, small modules). Accessibility labels on every control.
- When done, report: what you built, how you verified it (with real outputs), what's left, and any contract additions.
