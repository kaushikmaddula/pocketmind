# PocketMind Brain

The owner's private server for PocketMind v2: one Cloudflare Worker in front of one Durable Object (`Brain`, SQLite).
It holds the chats, runs the AI turns (OpenRouter), tools, approvals and timers, and keeps working when the phone
app is closed.

**Deployed:** https://pocketmind-brain.mks-easy2buy.workers.dev (Worker `pocketmind-brain`, Cloudflare account
`8358d7e016b4463e7de1e2e02fb8a367`). `GET /v1/health` is public; everything else needs the owner token.

API contract: [`../shared/protocol.ts`](../shared/protocol.ts). Module contracts: [`src/contracts.ts`](src/contracts.ts).
Architecture and ownership rules: [`../docs/ARCHITECTURE-v2.md`](../docs/ARCHITECTURE-v2.md).

## Layout

| Path | What |
|---|---|
| `src/index.ts` | Worker: CORS, constant-time bearer auth, forwards to the DO `idFromName('owner')` |
| `src/core/brain.ts` | The `Brain` Durable Object: migrations, restart recovery, router, alarm |
| `src/core/core.ts` | Wiring: storage, settings, run hub, approvals, RouteContext / RunContext factories |
| `src/core/chat.ts` | `POST /v1/chat` turn engine (branching, compaction, plan → loop/delegate → verify → persist) |
| `src/core/runs.ts` | Persisted, seq-numbered run events; SSE replay + live tail; stop |
| `src/core/loop.ts` | Generic tool-calling agent loop (parallel tools, approval gates, budget/abort) |
| `src/core/models.ts` | OpenRouter client (streaming, tools, reasoning, citations, images, cost, retries) + Workers AI embeddings + catalog |
| `src/core/conversations.ts` | Conversations, message tree, FTS5 search |
| `src/core/approvals.ts` | Approvals + device actions (durable rows, in-memory waiters) |
| `src/core/usage.ts` | Usage ledger, daily/monthly/per-task caps, charging model wrapper |
| `src/core/storage.ts` | Db, Kv, Files (R2 if bound, else chunked SQLite), migrations |
| `src/core/timers.ts` | Many timers over the single DO alarm (`<module>:<key>` → `module.onTimer`) |
| `src/core/api.ts` | The only core API other modules may import |
| `src/{harness,tools,agents,connectors}` | Modules (owned by other agents) |

Notes:
- **Files live in SQLite** (1 MB chunks) because R2 isn't enabled on the account. To switch: enable R2 in the
  dashboard, `npx wrangler r2 bucket create pocketmind-brain-files`, add the `r2_buckets` binding shown in
  `wrangler.jsonc`, deploy. New files go to R2; old ones keep working.
- A turn keeps running if the client disconnects. Reconnect with `GET /v1/runs/:id/events?after=<last seq>`.
- If the Brain restarts mid-turn (deploys do this), the cut-off answer is saved with status `error` and a
  "tap retry" message; pending approvals of that run expire.
- `GET /v1/diagnostics` checks the OpenRouter key, the model catalog and Workers AI embeddings.

## Model and file support

The Brain uses `deepseek/deepseek-v4.1-flash-1214` through OpenRouter for all cloud generation. This includes chat, research, background tasks, custom assistants, memory extraction and Verify. Verify runs a second pass with DeepSeek. Council requests return HTTP 400. The Brain ignores older model preferences and preserves model labels on past messages. The `single_model` feature in `GET /v1/me` identifies this behavior.

DeepSeek can read attached images. The Worker extracts PDF text locally. For scans, upload the pages as images. Audio transcription and image generation are unavailable. Memory and library search keep the existing Workers AI BGE-M3 embeddings and vector indexes.

## Run locally

```bash
cd brain
pnpm install
# brain/.dev.vars (gitignored):
#   OPENROUTER_API_KEY=<key>      (e.g. from Keychain: security find-generic-password -s codex-openrouter-api-key -w)
#   OWNER_TOKEN=local-dev-token
npx wrangler dev --port 8787
curl localhost:8787/v1/health
curl -N localhost:8787/v1/chat -H 'Authorization: Bearer local-dev-token' -H 'Content-Type: application/json' -d '{"text":"hi"}'
```

## Test

```bash
pnpm test                 # vitest: core tests run inside workerd (real DO + SQLite) via @cloudflare/vitest-plugin
pnpm typecheck
LIVE=1 npx vitest run test/core/live.test.ts   # opt-in live OpenRouter proof (uses OPENROUTER_API_KEY from .dev.vars, < $0.01)
```

Test projects (`vitest.config.ts`): `test/core/**` and `*.workers.test.ts` run in the Workers runtime; everything
else under `test/` runs in Node. Tests fake OpenRouter by stubbing `fetch` (see `test/core/helpers.ts`).

## Deployment

The Worker includes the model client, [LangGraph planning and memory](MEMORY-AND-TRACING.md), tools, agents and connectors. Run the tests first. Check your account and Worker name before changing the deployment.

```bash
cd brain
pnpm exec wrangler deploy --minify --keep-vars --name pocketmind-brain
```

Keep Worker secrets out of the repository and mobile builds.

| Secret | Keychain service | Notes |
|---|---|---|
| `OWNER_TOKEN` | `pocketmind-brain-token` | bearer token the apps send |
| `SECRETS_KEY` | `pocketmind-brain-secrets-key` | 32-byte hex, encrypts connector tokens at rest |
| `OPENROUTER_API_KEY` | Dedicated key recommended | DeepSeek chat, verification, summaries and research synthesis. Check key status with authenticated `GET /v1/diagnostics`. |
| `EXA_API_KEY` | — | Enables Exa Search and Contents, including standalone `POST /v1/sources` when model credentials are unavailable. |
| `POCKETMIND_LANGSMITH_KEY` | — | Optional metadata only. Leave tracing disabled unless explicitly authorized. |
| `EXPO_ACCESS_TOKEN` | — | optional (Expo push works without it at low volume) |

Upload without echoing: `security find-generic-password -s <service> -w | tr -d '\n' | npx wrangler secret put <NAME>`.

## Rotate the owner token

```bash
security add-generic-password -U -s pocketmind-brain-token -a pocketmind -w "$(openssl rand -hex 32)"
security find-generic-password -s pocketmind-brain-token -w | tr -d '\n' | npx wrangler secret put OWNER_TOKEN
```

The new token works within seconds; every app must be given the new value (old token → 401).
Do not rotate `SECRETS_KEY` without re-encrypting stored connector tokens (they'd become unreadable).
