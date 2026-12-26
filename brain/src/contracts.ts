/**
 * Brain internal contracts — binding between the modules that run inside the single `Brain` Durable Object.
 *
 *   core/        (brain-core agent)    Worker entry, auth, DO, SQLite, HTTP router, run engine (SSE + resume),
 *                                      OpenRouter ModelClient, generic agent loop, conversations, attachments,
 *                                      models catalog, usage + budget, timers, push, import.
 *   harness/     (brain-harness agent) Prompt assembly, profile + interview, memory (typed, embeddings, extraction,
 *                                      curator), router, verification, style card, feedback, evals.
 *   tools/       (brain-tools agent)   Built-in tools: web search/fetch, code, chat search, library, images, artifacts…
 *   agents/      (brain-agents agent)  Subagents, deep research, tasks, approvals, device actions, schedules,
 *                                      briefing, watchers, weekly review, assistants/projects CRUD.
 *   connectors/  (brain-agents agent)  GitHub, Vercel, Google, Notion, Telegram, browser agent, custom MCP.
 *
 * Every module exports a `BrainModule` from its index.ts; `modules.ts` lists them. Core never imports module internals.
 * Change rules: additive only; tell the controller about any addition so other agents can use it.
 */
import type {
  Approval,
  Assistant,
  Project,
  Artifact,
  BrainEvent,
  BrainSettings,
  Citation,
  DeviceAction,
  DeviceActionKind,
  DeviceActionResult,
  Effort,
  ErrorCode,
  Id,
  ImportResult,
  Message,
  ModelInfo,
  Risk,
  Step,
  StepKind,
  Usage,
} from '../../shared/protocol'

// ───────────────────────────── Environment ─────────────────────────────

export interface Env {
  BRAIN: DurableObjectNamespace
  /** Workers AI is used only for embeddings (@cf/baai/bge-m3) */
  AI: Ai
  /** attachments, library files, generated images (falls back to SQLite blobs if R2 isn't enabled) */
  FILES?: R2Bucket
  /** Cloudflare Browser Rendering (JS pages, browser agent) */
  BROWSER?: Fetcher
  OPENROUTER_API_KEY: string
  EXA_API_KEY?: string
  /** Separate bindings prevent accidental activation of LangSmith automatic SDK tracing. */
  POCKETMIND_TRACE_METADATA?: string
  POCKETMIND_LANGSMITH_KEY?: string
  /** owner bearer token (secret) */
  OWNER_TOKEN: string
  /** Expo push access token (optional; Expo push works without it for low volume) */
  EXPO_ACCESS_TOKEN?: string
  /** OAuth apps for connectors (optional until the owner creates them) */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  /** public base URL of this worker, for OAuth redirects and links in notifications */
  PUBLIC_URL?: string
  /** 32-byte hex key used to encrypt connector tokens at rest */
  SECRETS_KEY?: string
}

// ───────────────────────────── Storage ─────────────────────────────

export type SqlValue = string | number | null | ArrayBuffer

/** Thin synchronous wrapper over `ctx.storage.sql` (Durable Object SQLite). */
export interface Db {
  all<T = Record<string, SqlValue>>(sql: string, ...params: SqlValue[]): T[]
  one<T = Record<string, SqlValue>>(sql: string, ...params: SqlValue[]): T | undefined
  run(sql: string, ...params: SqlValue[]): { rowsWritten: number }
  /** runs fn inside a transaction */
  tx<T>(fn: () => T): T
}

/** Key/value JSON settings bag stored in SQLite (namespaced per module). */
export interface Kv {
  get<T>(key: string): T | undefined
  put<T>(key: string, value: T): void
  delete(key: string): void
}

export interface Files {
  put(data: ArrayBuffer | ReadableStream, meta: { mime: string; name: string }): Promise<{ id: Id; size: number }>
  get(id: Id): Promise<{ body: ReadableStream; mime: string; name: string; size: number } | undefined>
  getBytes(id: Id): Promise<ArrayBuffer | undefined>
  delete(id: Id): Promise<void>
}

// ───────────────────────────── Models ─────────────────────────────

/** OpenAI chat-completions message shape (OpenRouter speaks it for every model). */
export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } }

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentPart[] }
  | {
      role: 'assistant'
      content: string | null
      tool_calls?: ToolCall[]
      reasoning?: string
      /** OpenRouter reasoning blocks (incl. signatures); passed back on tool rounds so reasoning models keep context */
      reasoning_details?: unknown[]
    }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface ToolSpec {
  type: 'function'
  function: { name: string; description: string; parameters: JsonSchema }
}

export type JsonSchema = Record<string, unknown>

export interface ModelRequest {
  model: string
  messages: ChatMessage[]
  tools?: ToolSpec[]
  toolChoice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } }
  /** OpenRouter unified reasoning control */
  reasoning?: { enabled?: boolean; effort?: 'minimal' | 'low' | 'medium' | 'high'; exclude?: boolean; maxTokens?: number }
  maxTokens?: number
  temperature?: number
  /** Legacy field. Provider plugins are rejected by the single-model client. */
  plugins?: Record<string, unknown>[]
  /** Legacy field. The client never sends model fallbacks. */
  fallbacks?: string[]
  /** JSON schema for structured output (json()) */
  responseSchema?: { name: string; schema: JsonSchema }
  /** usage attribution: 'chat' | 'router' | 'memory' | 'critic' | 'research' | tool name… */
  feature: string
  signal?: AbortSignal
}

export type ModelChunk =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  /** emitted once per call when complete (arguments fully accumulated) */
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'citations'; citations: Citation[] }
  | { type: 'images'; dataUrls: string[] }
  | { type: 'usage'; usage: Usage; model: string }
  /** reasoningDetails: merged OpenRouter reasoning blocks of this call (feed back via ChatMessage.reasoning_details) */
  | { type: 'finish'; reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'error'; reasoningDetails?: unknown[] }

export interface ModelResult {
  text: string
  reasoning?: string
  toolCalls: ToolCall[]
  citations: Citation[]
  images: string[]
  usage: Usage
  model: string
  finishReason: string
  reasoningDetails?: unknown[]
}

/**
 * `RunContext.models` / `RouteContext.models` charge every call's usage to the budget automatically (attributed to
 * `req.feature`) and throw BrainError('budget_exceeded') before a call when a cap is already reached.
 * Passing that same `result.usage` object to `ctx.chargeUsage` again is ignored, so it is never double-counted.
 */
export interface ModelClient {
  stream(req: ModelRequest): AsyncIterable<ModelChunk>
  complete(req: ModelRequest): Promise<ModelResult>
  /** structured output; validates against the schema loosely and retries once on bad JSON */
  json<T>(req: ModelRequest & { responseSchema: { name: string; schema: JsonSchema } }): Promise<T>
  /** embeddings (Workers AI bge-m3, 1024 dims); batches internally */
  embed(texts: string[]): Promise<Float32Array[]>
  /** cached OpenRouter catalog */
  catalog(): Promise<ModelInfo[]>
  getModel(id: string): Promise<ModelInfo | undefined>
}

export class BrainError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly retryable = false,
    readonly status = 500,
  ) {
    super(message)
  }
}

// ───────────────────────────── Tools ─────────────────────────────

export interface ToolResult {
  /** what the model sees (keep under ~8k chars; summarize big outputs) */
  content: string
  citations?: Citation[]
  artifacts?: Artifact[]
  /** attachment ids of images produced */
  imageIds?: Id[]
  isError?: boolean
  /** short markdown for the step detail shown to the owner */
  display?: string
}

export interface Tool {
  name: string
  description: string
  parameters: JsonSchema
  /** read = run freely · draft = shows a preview then needs approval · act = always needs approval */
  risk: Risk
  /** shown in the step title, e.g. (args) => `Reading ${args.url}` */
  title?(args: Record<string, unknown>): string
  /** draft/act tools: markdown shown in the approval card ("Send this email to …"); default = the arguments */
  preview?(args: Record<string, unknown>): string
  /** draft/act tools: argument fields the owner may edit before approving; edits are merged back into args */
  editable?(args: Record<string, unknown>): Record<string, string> | undefined
  /** hide the tool when it can't work (missing connector, incognito…) */
  available?(ctx: ToolContext): boolean
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>
}

export interface StepHandle {
  id: Id
  update(patch: Partial<Pick<Step, 'title' | 'detail' | 'status' | 'costUsd' | 'model'>>): void
  done(detail?: string): void
  fail(detail: string): void
}

export interface ApprovalRequest {
  tool: string
  title: string
  preview: string
  risk: Exclude<Risk, 'read'>
  editable?: Record<string, string>
}

/** Everything a tool / agent / harness hook can use. Created by core per run. */
export interface RunContext {
  env: Env
  db: Db
  kv(namespace: string): Kv
  files: Files
  models: ModelClient
  settings(): BrainSettings
  runId: Id
  conversationId?: Id
  taskId?: Id
  /** Snapshot of conversation scope shared with all tools and delegated agents. */
  projectId?: Id
  memoryDisabled?: boolean
  assistantTools?: string[]
  webOff?: boolean
  hasAttachments?: boolean
  /** Ephemeral, shared only within one turn and its child agents. Never persisted. */
  webSession?: { query: string; results: Map<string, Promise<ToolResult>>; urls: Set<string> }
  reserveCost?(estimateUsd: number): () => void
  waitUntil?(p: Promise<unknown>): void
  /** abort when the owner presses stop / cancels the task */
  signal: AbortSignal
  incognito: boolean
  emit(event: BrainEvent): void
  step(kind: StepKind, title: string, opts?: { name?: string; parentId?: Id; model?: string }): StepHandle
  /** waits (durably, survives reconnects) until the owner decides; auto-approves per settings.autoApproveTools */
  requestApproval(req: ApprovalRequest): Promise<{ approved: boolean; edits?: Record<string, string>; approval: Approval }>
  /** asks the phone to do something; resolves when the app reports back (or times out → 'pending') */
  requestDeviceAction(kind: DeviceActionKind, title: string, params: DeviceAction['params']): Promise<DeviceActionResult | { status: 'pending' }>
  /**
   * records non-model costs (or usage from a client other than ctx.models) against the budget;
   * throws BrainError('budget_exceeded') when over. ctx.models calls are charged automatically.
   */
  chargeUsage(feature: string, model: string, usage: Usage): void
  /** sends a push notification to the owner's devices */
  notify(title: string, body: string, data?: Record<string, string>): Promise<void>
  now(): Date
  /** registered tools (module tools + connector tools), filtered by availability */
  tools(): Tool[]
  /** runs a subagent (provided by agents module; core wires it) */
  runAgent(spec: AgentSpec): Promise<AgentResult>
}

export type ToolContext = RunContext

// ───────────────────────────── Agent loop (core) ─────────────────────────────

export interface LoopOptions {
  /** Only the current user-authored request, never a model prompt, prior turn or attachment. */
  onlineQuery?: string
  webOff?: boolean
  model: string
  messages: ChatMessage[]
  tools: Tool[]
  /** max model calls (tool rounds); default 12 */
  maxSteps?: number
  reasoning?: ModelRequest['reasoning']
  maxTokens?: number
  temperature?: number
  plugins?: ModelRequest['plugins']
  fallbacks?: string[]
  feature: string
  /** stream text/reasoning to the run (main answer) or keep silent (subagents) */
  streamToOwner: boolean
  /** parent step for nested subagent steps */
  parentStepId?: Id
}

export interface LoopResult {
  text: string
  reasoning?: string
  citations: Citation[]
  artifacts: Artifact[]
  imageIds: Id[]
  usage: Usage
  model: string
  steps: number
  finishReason: string
  /** full transcript incl. tool calls, for verification or continuation */
  transcript: ChatMessage[]
}

/** core/loop.ts implements this; available to every module via import from '../core/loop'. */
export type RunAgentLoop = (ctx: RunContext, opts: LoopOptions) => Promise<LoopResult>

// ───────────────────────────── Subagents (agents module) ─────────────────────────────

export type AgentRole =
  | 'researcher'
  | 'writer'
  | 'critic'
  | 'coder'
  | 'analyst'
  | 'planner'
  | 'operator'
  | 'shopper'
  | 'tutor'
  | 'custom'

export interface AgentSpec {
  role: AgentRole
  /** task description for the subagent */
  task: string
  /** extra context (findings so far, constraints) */
  context?: string
  /** defaults per role from settings.routing */
  model?: string
  /** tool names; default per role */
  tools?: string[]
  maxSteps?: number
  /** USD cap for this subagent */
  budgetUsd?: number
  parentStepId?: Id
  assistantId?: Id
}

export interface AgentResult {
  role: AgentRole
  text: string
  citations: Citation[]
  artifacts: Artifact[]
  costUsd: number
  model: string
  stepId: Id
}

// ───────────────────────────── Turn hooks (harness module) ─────────────────────────────

export interface TurnInput {
  conversationId: Id
  /** the branch being answered, oldest first, ending with the new user message */
  history: Message[]
  userText: string
  attachments: Message['attachments']
  options: {
    model: string // 'auto' or id
    effort: Effort
    webSearch: 'auto' | 'on' | 'off'
    verify: boolean
    research?: boolean
    council?: string[]
    assistantId?: Id
    projectId?: Id
  }
  assistant?: Pick<Assistant, 'name' | 'instructions'> & Partial<Pick<Assistant, 'memory' | 'tools'>>
  project?: Pick<Project, 'name' | 'instructions'>
  /** conversation-level instructions */
  instructions?: string
  /** compacted summary of older turns, if any */
  summary?: string
}

export interface TurnPlan {
  model: string
  fallbacks: string[]
  effort: Exclude<Effort, 'auto'>
  /** leading system messages (persona, profile, style, memories, assistant/project, date…) */
  system: ChatMessage[]
  /** tool names to offer (core resolves them) */
  tools: string[]
  reasoning?: ModelRequest['reasoning']
  maxTokens?: number
  temperature?: number
  plugins?: ModelRequest['plugins']
  /** run the verifier after the draft */
  verify: boolean
  /** delegate the whole turn to deep research / subagents (agents module decides how) */
  delegate?: 'research' | 'council'
  council?: string[]
  /** router's one-line reason shown in the route step */
  reason: string
  /** task type picked by the router */
  taskType: string
}

export interface VerifyResult {
  ok: boolean
  /** issues found (shown in the check step) */
  issues: string[]
  /** revised full answer when !ok */
  revised?: string
}

export interface TurnResult {
  conversationId: Id
  userMessage: Message
  assistantMessage: Message
  plan: TurnPlan
  transcript: ChatMessage[]
}

export interface HarnessHooks {
  planTurn(input: TurnInput, ctx: RunContext): Promise<TurnPlan>
  verify(input: TurnInput, plan: TurnPlan, draft: LoopResult, ctx: RunContext): Promise<VerifyResult>
  /** background: memory extraction, title, style learning. Must never throw. */
  afterTurn(result: TurnResult, ctx: RunContext): Promise<void>
  /** compact old turns into a summary when the context gets long */
  summarize(messages: Message[], ctx: RunContext): Promise<string>
}

export interface AgentsHooks {
  getAssistant?(db: Db, id: Id): Assistant | undefined
  getProject?(db: Db, id: Id): Project | undefined
  runAgent(spec: AgentSpec, ctx: RunContext): Promise<AgentResult>
  /** Streams research via ctx.emit. Returns an error for legacy Council turns. */
  runDelegated(input: TurnInput, plan: TurnPlan, ctx: RunContext): Promise<LoopResult>
}

// ───────────────────────────── Modules ─────────────────────────────

export interface RouteContext {
  chargeUsage?: RunContext['chargeUsage']
  reserveCost?: RunContext['reserveCost']
  env: Env
  db: Db
  kv(namespace: string): Kv
  files: Files
  models: ModelClient
  settings(): BrainSettings
  updateSettings(patch: Partial<BrainSettings>): BrainSettings
  /** builds a RunContext for background work started from a route (tasks, schedules) */
  createRun(opts: { taskId?: Id; conversationId?: Id; assistantId?: Id; incognito?: boolean }): RunContext
  /** start an SSE response streaming a run's events (used by /chat, /tasks/:id/events…) */
  sse(runId: Id, after?: number): Response
  /** keep the DO alive until the promise settles */
  waitUntil(p: Promise<unknown>): void
  /** aborts a run started with createRun()/chat (its ctx.signal fires); false if it isn't running */
  stopRun(runId: Id): boolean
  /** marks a createRun() run finished so its SSE streams close (emitting a 'done' or 'error' event does this too) */
  finishRun(runId: Id): void
  timers: Timers
  now(): Date
}

export type RouteHandler = (req: Request, params: Record<string, string>, ctx: RouteContext) => Promise<Response> | Response

export interface Route {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** '/v1/memories/:id' */
  path: string
  handler: RouteHandler
  /** default true */
  auth?: boolean
}

/** Durable timers multiplexed over the DO alarm. Keys are namespaced by module: 'agents:schedule:<id>'. */
export interface Timers {
  set(key: string, at: number): void
  clear(key: string): void
  list(prefix: string): { key: string; at: number }[]
}

export interface BrainModule {
  name: string
  /** idempotent SQL (CREATE TABLE IF NOT EXISTS …), run in order on DO start */
  migrations: string[]
  routes: Route[]
  tools?: (ctx: RunContext) => Tool[]
  /** called by core when one of this module's timers fires (key without the module prefix) */
  onTimer?(key: string, ctx: RouteContext): Promise<void>
  /** default settings this module contributes */
  defaultSettings?: Partial<BrainSettings>
  /** POST /v1/import/web-backup: import this module's part of a PocketMind web backup (src/lib/backup.ts format) */
  onImport?(backup: unknown, ctx: RouteContext): Promise<Partial<ImportResult>>
  /** POST /v1/messages/:id/feedback (core stores it, then calls every module) */
  onFeedback?(message: Message, feedback: { rating: 1 | -1; reason?: string }, ctx: RouteContext): Promise<void>
}

export interface HarnessModule extends BrainModule {
  hooks: HarnessHooks
}

export interface AgentsModule extends BrainModule {
  hooks: AgentsHooks
}

export type { Message, Step, StepKind, Usage, Citation, Artifact, Approval, DeviceAction, BrainEvent, BrainSettings, ModelInfo }
