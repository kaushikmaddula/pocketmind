/**
 * PocketMind v2 — the contract between the Brain server (`brain/`) and its clients (`mobile/`, later the web app).
 *
 * Rules:
 * - Pure types + tiny constants only. No runtime dependencies (this folder is bundled by Wrangler, Metro and Vite).
 * - Additive changes only. Never rename or remove a field without the controller's approval.
 * - All times are epoch milliseconds. All money is US dollars.
 *
 * Transport
 * - Base URL: the deployed Worker (e.g. https://pocketmind-brain.<account>.workers.dev).
 * - Auth: every request sends `Authorization: Bearer <owner token>`. 401 = wrong/missing token.
 * - JSON everywhere except streams, which are Server-Sent Events: each event is `id: <seq>\ndata: <BrainEvent JSON>\n\n`.
 * - Errors: non-2xx JSON `{ error: { code: ErrorCode, message: string } }`.
 *
 * Routes (all under /v1)
 *   GET    /health                              → { ok: true, version }            (no auth)
 *   GET    /me                                  → MeResponse
 *   POST   /chat                                → SSE BrainEvent stream            body ChatRequest
 *   GET    /runs/:runId/events?after=<seq>      → SSE replay + live tail (resume after the app was backgrounded)
 *   POST   /runs/:runId/stop                    → { ok }
 *   GET    /conversations?projectId=&q=&cursor= → Page<Conversation>
 *   GET    /conversations/:id                   → { conversation, messages: Message[] }
 *   PATCH  /conversations/:id                   → Conversation                     body Partial<Conversation>
 *   DELETE /conversations/:id                   → { ok }
 *   POST   /conversations/:id/branch            → Conversation                     body { fromMessageId }
 *   GET    /search?q=                           → { hits: SearchHit[] }            (meaning + keyword search over chats)
 *   POST   /messages/:id/feedback               → { ok }                           body FeedbackRequest
 *   POST   /attachments                         → Attachment                       raw body, headers Content-Type + X-Filename
 *   GET    /attachments/:id                     → file bytes
 *   GET    /models                              → { models: ModelInfo[] }
 *   GET    /memories?q=                         → { memories: Memory[] }
 *   POST   /memories                            → Memory                           body { text, kind?, pinned? }
 *   PATCH  /memories/:id                        → Memory
 *   DELETE /memories/:id                        → { ok }                           (DELETE /memories = clear all)
 *   GET    /profile                             → Profile
 *   PUT    /profile                             → Profile                          body { markdown }
 *   POST   /profile/interview                   → SSE BrainEvent stream            (starts/continues the "about me" interview chat)
 *   GET    /style                               → StyleCard
 *   PUT    /style                               → StyleCard
 *   GET    /settings                            → BrainSettings
 *   PATCH  /settings                            → BrainSettings
 *   GET    /assistants  POST /assistants  PATCH/DELETE /assistants/:id                 Assistant (agents with tools)
 *   GET    /projects    POST /projects    PATCH/DELETE /projects/:id                   Project
 *   GET    /library?projectId=   POST /library (LibraryCreate)   DELETE /library/:id   LibraryItem
 *   GET    /tasks?status=        POST /tasks (TaskCreate)        GET /tasks/:id → { task, events? }
 *   GET    /tasks/:id/events?after=<seq>        → SSE (same BrainEvent stream as chat)
 *   POST   /tasks/:id/cancel                    → { ok }
 *   GET    /approvals?status=pending            → { approvals: Approval[] }
 *   POST   /approvals/:id                       → Approval                         body ApprovalDecision
 *   GET    /device-actions?status=pending       → { actions: DeviceAction[] }
 *   POST   /device-actions/:id/result           → { ok }                           body DeviceActionResult
 *   GET    /schedules   POST /schedules   PATCH/DELETE /schedules/:id   POST /schedules/:id/run
 *   GET    /connectors                          → { connectors: Connector[] }
 *   PUT    /connectors/:id                      → Connector                        body ConnectorCredentials
 *   DELETE /connectors/:id                      → { ok }
 *   GET    /connectors/:id/oauth/start          → 302 to provider (OAuth connectors)
 *   GET    /connectors/:id/oauth/callback       → HTML "connected, return to the app"
 *   GET    /usage?days=30                       → UsageSummary
 *   GET    /briefing                            → Briefing (latest morning briefing)
 *   POST   /devices                             → { ok }                           body DeviceRegistration (push token)
 *   POST   /import/web-backup                   → ImportResult                     body = PocketMind web backup JSON
 */

export const PROTOCOL_VERSION = 1

export type Id = string

export type ErrorCode =
  | 'unauthorized'
  | 'not_found'
  | 'bad_request'
  | 'rate_limited'
  | 'budget_exceeded'
  | 'provider_error'
  | 'model_unavailable'
  | 'context_too_long'
  | 'tool_error'
  | 'cancelled'
  | 'internal'

export interface ApiError {
  error: { code: ErrorCode; message: string }
}

export interface Page<T> {
  items: T[]
  nextCursor?: string
}

export interface MeResponse {
  version: string
  protocol: number
  /** owner's display name from the profile, if known */
  name?: string
  timezone: string
  features: string[]
}

// ───────────────────────────── Chat ─────────────────────────────

/** 'auto' lets the Brain's router pick. */
export type ModelChoice = 'auto' | string

/** quick = fast/cheap single shot · balanced = tools allowed · deep = plan + tools + subagents + verification */
export type Effort = 'auto' | 'quick' | 'balanced' | 'deep'

export interface ChatOptions {
  /** Explicit deep research request. Requires web search. */
  research?: boolean
  model?: ModelChoice
  effort?: Effort
  webSearch?: 'auto' | 'on' | 'off'
  assistantId?: Id
  projectId?: Id
  /** memory neither read nor written; chat not used for learning */
  incognito?: boolean
  /** force a critic pass even on simple questions */
  verify?: boolean
  /** ask 2–4 models in parallel and merge their answers with a judge (Council mode) */
  council?: string[]
}

export interface ChatRequest {
  /** omitted = start a new conversation */
  conversationId?: Id
  text: string
  attachmentIds?: Id[]
  /** edit-and-resend: the user message being replaced (its later messages become a branch) */
  editMessageId?: Id
  /** regenerate this assistant message */
  regenerateMessageId?: Id
  /** client-generated id so a retried POST doesn't double-send */
  clientRequestId?: string
  options?: ChatOptions
}

export type Role = 'user' | 'assistant'

export interface Attachment {
  id: Id
  kind: 'image' | 'pdf' | 'file' | 'audio'
  name: string
  mime: string
  size: number
  /** relative URL: GET /v1/attachments/:id */
  url: string
  width?: number
  height?: number
}

export interface Citation {
  url: string
  title?: string
  snippet?: string
}

export type StepKind =
  | 'route' // router decided model/effort
  | 'plan' // planner broke the task down
  | 'tool' // a tool call (search, fetch, code, connector…)
  | 'agent' // a subagent run (children reference it via parentId)
  | 'check' // critic / verification
  | 'memory' // memory recall or update
  | 'approval' // waiting for the owner
  | 'think' // model reasoning summary

export interface Step {
  id: Id
  kind: StepKind
  /** short human label: "Searching the web for iPhone 17 prices" */
  title: string
  status: 'running' | 'done' | 'error' | 'waiting' | 'skipped'
  /** markdown; tool input/output summary, kept short */
  detail?: string
  /** tool name or agent role */
  name?: string
  parentId?: Id
  model?: string
  costUsd?: number
  startedAt: number
  endedAt?: number
}

export type ArtifactKind = 'html' | 'markdown' | 'code' | 'csv' | 'json' | 'svg' | 'mermaid' | 'image' | 'chart'

export interface Artifact {
  id: Id
  kind: ArtifactKind
  title: string
  /** inline content for text kinds; images use url */
  content?: string
  url?: string
  language?: string
  createdAt: number
  /** artifacts can be revised; version increases */
  version: number
}

export interface Usage {
  inputTokens: number
  outputTokens: number
  reasoningTokens?: number
  cachedTokens?: number
  costUsd: number
}

export interface Message {
  id: Id
  conversationId: Id
  role: Role
  text: string
  reasoning?: string
  attachments?: Attachment[]
  citations?: Citation[]
  steps?: Step[]
  artifacts?: Artifact[]
  /** generated images (urls to /v1/attachments/:id) */
  images?: Attachment[]
  /** model that wrote the final answer */
  model?: string
  usage?: Usage
  status: 'complete' | 'streaming' | 'error' | 'stopped'
  error?: { code: ErrorCode; message: string }
  /** previous message in this branch; lets clients render branches */
  parentId?: Id
  feedback?: { rating: 1 | -1; reason?: string }
  /** memories learned from this turn */
  memoryNote?: string
  createdAt: number
}

export interface Conversation {
  id: Id
  title: string
  createdAt: number
  updatedAt: number
  assistantId?: Id
  projectId?: Id
  pinned?: boolean
  archived?: boolean
  incognito?: boolean
  /** default model choice for new turns in this chat */
  model?: ModelChoice
  effort?: Effort
  /** custom instructions for this chat (on top of profile + assistant) */
  instructions?: string
  preview?: string
  messageCount?: number
  /** set when branched from another chat */
  branchOf?: { conversationId: Id; messageId: Id }
  /** id of the leaf message of the branch currently shown */
  headMessageId?: Id
}

export interface SearchHit {
  conversationId: Id
  messageId: Id
  title: string
  snippet: string
  score: number
  createdAt: number
}

export interface FeedbackRequest {
  rating: 1 | -1
  /** "too long", "wrong", "too generic", free text… */
  reason?: string
}

/**
 * One event on a chat or task stream. Clients apply them in order (seq is in the SSE `id:` line).
 * `step` events upsert by step.id. `replace` replaces the whole answer text (after a verification rewrite).
 */
export type BrainEvent =
  | { type: 'run'; runId: Id; conversationId: Id; userMessageId: Id; assistantMessageId: Id; taskId?: Id }
  | { type: 'route'; model: string; effort: Exclude<Effort, 'auto'>; reason: string }
  | { type: 'text'; delta: string }
  | { type: 'replace'; text: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'step'; step: Step }
  | { type: 'citations'; citations: Citation[] }
  | { type: 'artifact'; artifact: Artifact }
  | { type: 'image'; image: Attachment }
  | { type: 'approval'; approval: Approval }
  | { type: 'device_action'; action: DeviceAction }
  | { type: 'memory'; note: string; added: number; updated: number; removed: number }
  | { type: 'title'; conversationId: Id; title: string }
  | { type: 'usage'; usage: Usage }
  | { type: 'done'; message: Message }
  | { type: 'error'; code: ErrorCode; message: string; retryable: boolean }
  /** keep-alive; clients ignore */
  | { type: 'ping' }

// ───────────────────────────── Models ─────────────────────────────

export interface ModelInfo {
  id: string
  name: string
  provider: string
  contextLength: number
  inputModalities: string[]
  outputModalities: string[]
  /** USD per million tokens */
  pricing: { input: number; output: number }
  supportsTools: boolean
  supportsReasoning: boolean
  createdAt?: number
}

// ───────────────────────────── Personal context ─────────────────────────────

export type MemoryKind = 'fact' | 'preference' | 'person' | 'project' | 'goal' | 'instruction' | 'event'

export interface Memory {
  /** If present, recall only inside this project. */
  projectId?: Id
  id: Id
  text: string
  kind: MemoryKind
  pinned?: boolean
  /** conversation it was learned from */
  sourceConversationId?: Id
  createdAt: number
  updatedAt: number
  lastUsedAt?: number
  useCount?: number
}

/** The "about me" document the owner can edit. Markdown, ~300–1500 words. */
export interface Profile {
  markdown: string
  updatedAt: number
  interviewDone: boolean
}

/** Learned answer-style guide, built from feedback and edits. */
export interface StyleCard {
  rules: string[]
  /** short good/bad example pairs */
  examples: { good: string; bad?: string; note?: string }[]
  updatedAt: number
}

export type TaskType = 'chat' | 'quick' | 'coding' | 'research' | 'writing' | 'analysis' | 'vision' | 'image' | 'math' | 'planning'

export interface BrainSettings {
  timezone: string
  /** shown in prompts: "Kaushik" */
  ownerName?: string
  locale: string
  currency: string
  memoryEnabled: boolean
  autoLearn: boolean
  defaultEffort: Effort
  webSearchDefault: 'auto' | 'on' | 'off'
  /** router table: which model handles each task type */
  routing: Record<TaskType, string>
  /** cheap model for titles, memory, routing */
  helperModel: string
  /** model used for verification passes */
  criticModel: string
  budget: { dailyUsd: number; monthlyUsd: number; perTaskUsd: number }
  briefing: { enabled: boolean; time: string /* "07:30" local */; sections: string[] }
  /** tool names the owner allows without asking (read tools are always allowed) */
  autoApproveTools: string[]
}

export interface Assistant {
  id: Id
  name: string
  emoji: string
  description?: string
  instructions: string
  model: ModelChoice
  effort?: Effort
  /** tool names; empty = default tool set */
  tools: string[]
  memory: boolean
  builtIn?: boolean
  createdAt: number
  updatedAt: number
}

export interface Project {
  id: Id
  name: string
  emoji?: string
  instructions?: string
  createdAt: number
  updatedAt: number
}

export interface LibraryItem {
  id: Id
  title: string
  kind: 'pdf' | 'url' | 'youtube' | 'note' | 'text' | 'image' | 'file'
  source?: string
  projectId?: Id
  status: 'processing' | 'ready' | 'error'
  error?: string
  summary?: string
  chunkCount: number
  size: number
  createdAt: number
}

export type LibraryCreate =
  | { kind: 'url' | 'youtube'; url: string; projectId?: Id }
  | { kind: 'note' | 'text'; title: string; text: string; projectId?: Id }
  | { kind: 'file'; attachmentId: Id; projectId?: Id }

// ───────────────────────────── Tasks, agents, actions ─────────────────────────────

export type TaskKind = 'research' | 'agent' | 'schedule' | 'briefing' | 'watch' | 'review'

export interface Task {
  id: Id
  kind: TaskKind
  title: string
  status: 'queued' | 'running' | 'waiting' | 'done' | 'error' | 'cancelled'
  /** what was asked */
  prompt: string
  assistantId?: Id
  conversationId?: Id
  scheduleId?: Id
  /** final report (markdown) */
  result?: string
  citations?: Citation[]
  artifacts?: Artifact[]
  steps: Step[]
  costUsd: number
  error?: string
  createdAt: number
  updatedAt: number
  finishedAt?: number
}

export interface TaskCreate {
  kind: 'research' | 'agent'
  prompt: string
  assistantId?: Id
  /** post the result into this chat when done */
  conversationId?: Id
  /** depth for research: quick ≈ 3 sources, standard ≈ 8, deep ≈ 20+ */
  depth?: 'quick' | 'standard' | 'deep'
  notify?: boolean
}

export type Risk = 'read' | 'draft' | 'act'

export interface Approval {
  id: Id
  taskId?: Id
  conversationId?: Id
  /** tool that wants to act, e.g. "gmail_send" */
  tool: string
  title: string
  /** markdown: exactly what will happen ("Send this email to …") */
  preview: string
  risk: Risk
  /** fields the owner may edit before approving (e.g. { subject, body }) */
  editable?: Record<string, string>
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'done' | 'failed'
  result?: string
  createdAt: number
  decidedAt?: number
}

export interface ApprovalDecision {
  decision: 'approve' | 'reject'
  edits?: Record<string, string>
  /** also auto-approve this tool from now on */
  always?: boolean
}

/** Actions only the phone can do. The Brain asks; the app executes after the owner confirms. */
export type DeviceActionKind =
  | 'reminder' // { title, notes?, dueAt? }
  | 'calendar_event' // { title, startAt, endAt, location?, notes? }
  | 'open_url' // { url }
  | 'run_shortcut' // { name, input? }
  | 'whatsapp' // { phone?, text }
  | 'sms' // { phone, text }
  | 'call' // { phone }
  | 'email_compose' // { to, subject, body }
  | 'copy' // { text }
  | 'share' // { text?, url? }
  | 'alarm' // { time, label? }

export interface DeviceAction {
  id: Id
  kind: DeviceActionKind
  title: string
  params: Record<string, string | number | boolean | undefined>
  conversationId?: Id
  taskId?: Id
  status: 'pending' | 'done' | 'failed' | 'dismissed'
  createdAt: number
}

export interface DeviceActionResult {
  status: 'done' | 'failed' | 'dismissed'
  detail?: string
}

export interface Schedule {
  id: Id
  title: string
  kind: 'prompt' | 'briefing' | 'watch' | 'review'
  /** 5-field cron in the owner's timezone, e.g. "30 7 * * *" */
  cron: string
  /** what to do each run */
  prompt: string
  /** watch: notify only when this condition is met (natural language), e.g. "price below ₹60,000" */
  condition?: string
  assistantId?: Id
  enabled: boolean
  notify: boolean
  lastRunAt?: number
  nextRunAt?: number
  lastResult?: string
  createdAt: number
}

export type ConnectorId = 'github' | 'vercel' | 'google' | 'notion' | 'telegram' | 'cloudflare' | 'browser' | 'custom_mcp'

export interface Connector {
  id: ConnectorId
  name: string
  description: string
  auth: 'token' | 'oauth' | 'none'
  status: 'not_connected' | 'connected' | 'error'
  account?: string
  error?: string
  /** tool names this connector adds */
  tools: string[]
  connectedAt?: number
}

export interface ConnectorCredentials {
  token?: string
  /** custom MCP server URL */
  url?: string
  extra?: Record<string, string>
}

// ───────────────────────────── Usage, briefing, devices, import ─────────────────────────────

export interface UsageSummary {
  todayUsd: number
  monthUsd: number
  byDay: { day: string; usd: number; tokens: number }[]
  byModel: { model: string; usd: number; tokens: number; calls: number }[]
  /** chat, router, memory, critic, research, schedule… */
  byFeature: { feature: string; usd: number; calls: number }[]
  budget: BrainSettings['budget']
}

export interface Briefing {
  id: Id
  date: string
  markdown: string
  createdAt: number
}

export interface DeviceRegistration {
  /** Expo push token */
  pushToken: string
  platform: 'ios' | 'android' | 'web'
  name?: string
}

export interface ImportResult {
  conversations: number
  messages: number
  memories: number
  assistants: number
}

/** Direct Exa results, independent of chat generation and memory. */
export interface SourceQuery {
  query: string
  site?: string
  recency?: 'day' | 'week' | 'month' | 'year' | 'any'
}
export interface SourceHit extends Citation {
  title: string
  snippet: string
  published?: string
}
