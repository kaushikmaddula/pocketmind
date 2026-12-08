# PocketMind

**A private, bring-your-own-key AI chat app, and the agent server behind its next version.** Every model from every key in one picker, with on-device memory and end-to-end encrypted backup.

**Status:** v1 web app live at <https://pocketmind-omega.vercel.app>. The v2 "Brain" agent server is deployed; its tool, sub-agent and connector modules are still being built.

## What it does

- **v1 (web, PWA):** one model picker across OpenRouter, OpenAI and xAI keys, streaming replies, on-device memory, saved prompts and assistants, side-by-side model comparison, a PIN lock and encrypted cloud backup. Keys are only ever sent to their own provider.
- **v2 Brain:** a private server that holds the chats and keeps an AI turn running even when the app is closed. A native iOS app is in progress.

## AI engineering highlights

- **Hand-written agent loop** (`brain/src/core/loop.ts`): parallel tool calls, approval gates before risky actions, and a budget and abort check on every step.
- **Run engine:** each turn runs plan, act or delegate, verify, save.
- **Resumable streaming:** every run event is stored with a sequence number, so a client that drops can reconnect and replay from where it left off; a turn cut off by a restart is saved as an error with a retry.
- **Usage ledger** with daily, monthly and per-task spend caps.

## Stack

React 19, TypeScript, Vite, Tailwind 4, IndexedDB (Dexie) · Vercel · Cloudflare Worker + Durable Object (SQLite) · OpenRouter · Expo (iOS) · Vitest.

## Architecture

```
Web app (PWA) --keys--> OpenRouter / OpenAI / xAI         (v1, all in the browser)

iOS app --SSE--> Brain: Cloudflare Worker -> Durable Object (SQLite)
                         agent loop, run log, usage ledger
```

---

## Developer notes

The original project README follows unchanged.

## PocketMind

A personal AI chat app for one owner. Bring your own keys (OpenRouter, OpenAI, xAI): every model from every key in
one picker, streaming replies, on-device memory, saved prompts and assistants, side-by-side model comparison, a PIN
lock, and an optional end-to-end-encrypted cloud backup. No accounts, no analytics, no monetization.

- **v1 (live):** an installable web app (PWA) at <https://pocketmind-omega.vercel.app>. Everything runs in the
  browser; keys are only ever sent to their own provider.
- **v2 (in progress):** a native iOS app plus a private "Brain" server that runs tools, subagents, schedules and
  connectors on the owner's behalf. See [docs/ROADMAP.md](docs/ROADMAP.md).

### Repo layout

| Path | What it is |
|---|---|
| `src/` | The v1 web app: React 19 + TypeScript + Vite + Tailwind 4. Data lives in IndexedDB (Dexie). |
| `api/` | Vercel Functions for the web app. Only `sync.ts`: a relay that stores client-encrypted backup blobs. |
| `public/` | Static PWA files (icons, manifest, `boot.js`). |
| `brain/` | v2 Brain server: Cloudflare Worker + one Durable Object (SQLite). Own `package.json` and tests. |
| `mobile/` | v2 native iOS app: Expo (React Native) + Expo Router. Own `package.json`. |
| `shared/` | `protocol.ts`, the typed contract between `brain/` and `mobile/` (types only). |
| `evals/` | Answer-quality eval set and runner that scores the live Brain (v2). |
| `docs/` | Roadmap, v2 architecture and agent rules, original v1 spec. |
| `harness/` | Project tracker: status, decisions, open questions, dated log. |

Inside `src/`: `features/<area>/` holds screens and components (chat, models, history, memory, settings, sync, lock,
...), `lib/` holds the logic (providers, model catalog, prompt engine, memory, backup, sync, db), and tests sit next
to the code in `__tests__/` folders.

### Run, test, build (web app)

Needs Node 22+ and pnpm.

```bash
pnpm install
pnpm dev          # dev server on http://localhost:5173 (also on your LAN for phone testing)
pnpm typecheck    # tsc, strict
pnpm test         # vitest + jsdom; covers src/ only (brain/, mobile/, evals/ have their own runners)
pnpm build        # type-check + production build into dist/ (with the service worker)
pnpm preview      # serve dist/ locally on http://localhost:4173
```

The app version lives in `src/lib/version.ts` (PATCH for fixes, MINOR for features) and is mirrored in
`package.json`; a test keeps the two in step.

### Deploy

Vercel project `pocketmind`, connected to this GitHub repo:

- `main` is production: every push to `main` deploys <https://pocketmind-omega.vercel.app>.
- Other branches get preview deployments. Day-to-day work lands on `dev` first, then goes to `main` to release.
- Vercel runs `pnpm build` and serves `dist/` (see `vercel.json`: SPA rewrites, long-lived caching for
  `/assets/*`, no-cache for `sw.js`, security headers). `.vercelignore` keeps `brain/`, `mobile/`, `shared/`,
  `evals/` and `harness/` out of the web deploy.
- Cloud backup needs the project's private Vercel Blob store linked (it provides the Blob token to `api/sync.ts`).

### Further reading

- [docs/ROADMAP.md](docs/ROADMAP.md): where the product is going and why.
- [docs/ARCHITECTURE-v2.md](docs/ARCHITECTURE-v2.md): v2 shape, module ownership, rules for every contributor.
- [harness/pocketmind-tracker.md](harness/pocketmind-tracker.md): current status, decisions and log.
- [docs/spec.md](docs/spec.md): the original v1 spec.
