# How PocketMind remembers

A normal chat turn runs a [LangGraph](https://docs.langchain.com/oss/javascript/langgraph/graph-api) planner on the Brain. One node selects a chat or research plan. The Brain pins all cloud generation to DeepSeek V4.1 Flash via OpenRouter, including verification and stored tasks. A second node looks up relevant notes in parallel. The final node combines that decision with allowed context and prepares the prompt. The existing run engine streams the result, supports stop and reconnect, and enforces tool approvals.

The existing Durable Object SQLite database remains the source of truth. There is no second copy of chat history in an external checkpoint store. A migration adds a nullable project ID to saved memories. Existing notes stay in the personal scope. An owner's manual edits, automatic learning, semantic retrieval, exact duplicate checks, near-duplicate checks, the forget tool and keyword fallback respect that boundary. Personal curation skips project memories. Moving a conversation changes where **future** notes are learned. Its old notes keep their original scope.

- Personal chats can use the owner's profile, style and personal memories.
- Project chats use the project's instructions and only its own memories. The owner can still inspect every scope in memory management.
- Incognito prevents memory recall, memory learning, personalized style, profile injection, feedback learning, chat search and planner traces. The transcript remains in chat history until deleted. The model still receives the current chat. Automatic Exa search is skipped. Direct source searches and other tools can send information to their providers.
- Assistants with memory disabled skip personalization and memory operations. The assistant's tool list applies to delegated agents, too.
- About-me interviews have a dedicated prompt and bypass graph tracing.

## API

The authenticated `GET /v1/me` includes `project_memory` and `langgraph` in its features. `POST /v1/memories` accepts an optional `projectId`. `GET /v1/memories?projectId=<id>` selects one project. Use `?projectId=` for only personal notes, or omit the parameter to see all notes. Each project note includes its project ID. `DELETE /v1/memories` clears **all** scopes.

## Optional LangSmith diagnostics

Tracing is off by default. After explicit approval, configure the Worker secret `POCKETMIND_LANGSMITH_KEY` with a key scoped to one LangSmith workspace and set `POCKETMIND_TRACE_METADATA` to the exact string `true`. These are server-only bindings. Do not include them in the iOS bundle. Remove the flag to switch tracing off.

Each eligible completed plan sends one background [LangSmith run](https://docs.langchain.com/langsmith/trace-with-api) to the US endpoint, under project `pocketmind`. Its fixed fields contain a fresh UUID, timestamps, a route category and a recall status. Inputs and outputs are empty. Prompts, responses, memories, account identifiers, assistant names, project names, URLs, tool arguments, exceptions and model choices are excluded. Network failures cannot fail an answer. The optional trace describes planning only.

Leave automatic `LANGCHAIN_TRACING`, `LANGCHAIN_TRACING_V2`, `LANGSMITH_TRACING` and `LANGSMITH_TRACING_V2` disabled. If the environment activates automatic tracing, PocketMind uses the same jobs without instrumented graph nodes and suppresses metadata export to avoid accidental traces.

## Verification

Run `pnpm typecheck`, `pnpm exec vitest run test/harness test/core --maxWorkers=2` and `pnpm exec wrangler deploy --dry-run --minify` from the Brain directory. These tests exercise SQLite, the Worker runtime and scripted providers. They do not require a LangSmith credential. They do not prove delivery to a hosted trace project.
