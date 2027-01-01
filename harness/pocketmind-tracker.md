# PocketMind tracker

Read this first. Plan: `docs/ROADMAP.md`. Architecture + agent rules: `docs/ARCHITECTURE-v2.md`.
Original v1 specs: `docs/spec.md`, `docs/v2-plan.md`.

## TestFlight update · build 7 · 2026-12-27

`39df5bd` built **2.0.0 (7)** with the same native dependencies as 6. Local Release signing, all three targets, App Group, privacy manifests, Apple validation and upload passed. Check App Store Connect for the live availability of internal builds. The last physically verified install is 6.

The follow-up keeps chart metrics across period changes, lets day navigation return to the period total, removes outdated model labels from demo data and keeps Memory search input under native control. TypeScript, uncached lint, 131 mobile tests (2 skipped) and 7 native tests passed. The GitHub Brain and mobile jobs passed. A separate unsigned iPhone CI job could not acquire a hosted Mac. The signed Release build completed despite an Expo Doctor warning about version ranges for 33 installed dependencies.

Simulator verification used the updated JavaScript on the same native code. Tokens survived the 7-to-30-day change, both date arrows worked and the full memory query was retained. Fast history entry immediately after closing source search lost two characters on one of three attempts. On the physical iPhone running 6, four settled queries were exact, but immediate entry lost characters in History and Memory. Retest with rapid physical typing. Keep testing away from notifications and wait for iOS automation authorization. No live permission changes or real-world approvals are needed for this retest.

## iPhone beta · 2026-12-27

**PocketMind - Personal AI 2.0.0 (6)** from `7f0b053` passed local signed Release, Apple validation and upload, with zero Apple warnings or errors. App Store Connect confirmed INTERNAL_ONLY, VALID and IN_BETA_TESTING in the one-tester private group. The phone was updated via TestFlight and the installed build was verified again with devicectl. No public release. The previous internal build is 5. The production web branch is unchanged.

The live Worker revision `1f378fa0-bd6b-46b3-b596-853e6d51213a` from `24796f4` serves 100% of traffic. Brain 2.0.1 exposes one OpenRouter model, `deepseek/deepseek-v4.1-flash-1214`, in all ten routing slots. Existing chats keep their labels. Exa is on by default for eligible prompts. The [iPhone guide](../docs/IPHONE-BETA.md) covers privacy exceptions. LangSmith metadata tracing remains off. Direct checks of ordinary chat and deep research returned five and thirteen sources respectively. Deep research now uses at most three separate public queries. The 513 local Brain tests that ran passed and 16 were skipped. GitHub's Brain and mobile jobs passed. The additional unsigned macOS job was canceled before starting because a hosted runner was unavailable.

On the physical iPhone, both search icons brought up the keyboard. A web search returned Apple results. A fresh answer showed all three highlight colors and five citations. The source cards expanded and collapsed. All seven memory kinds and Cancel worked. The corrected schedule screen showed one Time label. All four types and six repeat options were exercised without saving. All three background research prompts were opened and canceled. No changes to real approvals, authentication settings or permissions. Review remaining device checks in the [test guide](../docs/IPHONE-BETA.md).

## Earlier status
- Live web app: v1.3.0 at https://pocketmind-omega.vercel.app (Vercel project `pocketmind`; `main` = production).
- Local checkout: `~/Desktop/01 Projects/pocketmind`. Integration branch: `dev`.
- v2 (native iOS + Brain server) build started 2026-10-16 with 7 parallel agents.

## Decisions
- 2026-10-16: Stays a personal, single-owner tool (no accounts, no monetization).
- 2026-10-16: Owner: "go ahead, all features, native iOS app, use multiple agents in parallel".
- 2026-10-16: Native app = Expo (React Native) for iOS; Brain server = Cloudflare Worker + Durable Object (SQLite).
- 2026-10-16: Brain holds the OpenRouter key + connector tokens (encrypted). Web app stays backend-free.
- 2026-10-16: Bundle id `com.kaushikmaddula.pocketmind`, Apple team `873AX79CMH`, Expo owner `kaushik1004`.
- 2026-10-16: Native UI ports the v1 design language until the owner sends reference images.
- 2026-10-16: Live tests use the existing OpenRouter key in Keychain (`codex-openrouter-api-key`); a dedicated
  PocketMind key would be cleaner — owner can rotate later.

## Workstreams (branches)
| Agent | Branch | Scope | Status |
|---|---|---|---|
| web-housekeeping | `chore/housekeeping` | README, flaky test, Markdown chunk split, version sync, stale branches | **done, merged** (v1.3.1) |
| brain-core | `feat/brain-core` | Worker, DO, run engine, model client, agent loop, conversations, attachments, usage, push, import, deploy | **done, merged**, live at https://pocketmind-brain.mks-easy2buy.workers.dev |
| brain-harness | `feat/brain-harness` | prompts, profile + interview, memory, router, verify, style card, evals | started |
| brain-tools | `feat/brain-tools` | web search/fetch, code, library, images, artifacts, utility tools | **done, merged, deployed** (13 tools; no run_python — needs Workers Paid containers) |
| brain-agents | `feat/brain-agents` | subagents, research, council, tasks, schedules, briefing, device actions, connectors | started |
| mobile-app | `feat/mobile-app` | every screen, API client, cache, device actions | started |
| brain-qa | `qa/brain` | live end-to-end suite for every Brain route, bug fixes in core/tools, latency | started 2026-10-17 |
| web-brain | `feat/web-brain` | web app Brain mode (same chats/memory on Mac), move local data to Brain, v1.4.0 | started 2026-10-17 |
| mobile-native | `feat/mobile-native` | widgets, share extension, Siri/App Intents, push, quick actions, on-device model | started |

## Open questions (owner)
1. Google OAuth client (Gmail/Calendar/Drive) must be created in Google Cloud Console by the owner — guide to follow.
2. Tokens for GitHub / Vercel / Notion / Telegram are pasted by the owner in the app's Connectors screen.
3. Monthly AI budget cap (default set to $5/day, $60/month until told otherwise).
4. Reference images for the native UI.

## Log
- 2027-01-01: Fix plan phase 1 coded (blank, thinking-only, cut-off and stopped replies; clear waiting status). Brain 536 and mobile 190 tests pass. Waiting on: live call, Brain deploy, TestFlight build, phone check.
- 2027-01-01: Wrote docs/FIX-PLAN.md (proposed, not started). Reproduced blank-after-finish, thinking-only and cut-off replies; found briefing and auto-approve switches the Brain ignores.
- 2026-10-16: brain-tools merged + deployed: 13 tools, 220 brain tests. Live: RBI search+fetch, EMI via run_code, library by meaning, weather/FX/time, Diwali image, CSV/PDF reading. Deployed library ingest of a Wikipedia page → 100 chunks. Search order Exa → DuckDuckGo → Perplexity Sonar. Tools only fire once the real harness lists them.
- 2026-10-16: web v1.3.1 merged (flaky PromptMenu/LockGate race fixed, Markdown chunk 595→223 KB, README, 8 merged branches deleted).
- 2026-10-16: Vercel git deploys were BLOCKED (COMMIT_AUTHOR_REQUIRED): local commits had no git email. Repo now uses the GitHub noreply email; web deploys go through `vercel deploy --prod` from the main checkout.
- 2026-10-16: brain-core merged: 61 tests; live chat, disconnect/resume, search, attachments, usage proven on the deployed Worker. R2 not enabled → files in SQLite. Default models picked from the live catalog (see brain/README.md).
- 2026-10-16: Audited repo + Vercel; wrote ROADMAP.md.
- 2026-10-16: Foundation on `dev`: shared/protocol.ts, brain/ scaffold + contracts + module stubs, mobile/ Expo scaffold,
  ARCHITECTURE-v2.md. Root tests scoped to src/, .vercelignore for new folders.
