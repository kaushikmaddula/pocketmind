/**
 * Typed client for every Brain route in shared/protocol.ts. Screens only talk to the Brain through this.
 */
import type {
  Approval,
  ApprovalDecision,
  Assistant,
  Attachment,
  Briefing,
  BrainSettings,
  ChatRequest,
  Connector,
  ConnectorCredentials,
  Conversation,
  DeviceAction,
  DeviceActionResult,
  DeviceRegistration,
  FeedbackRequest,
  Id,
  ImportResult,
  LibraryCreate,
  LibraryItem,
  MeResponse,
  Memory,
  MemoryKind,
  Message,
  ModelInfo,
  Page,
  Profile,
  Project,
  Schedule,
  SearchHit,
  SourceHit,
  SourceQuery,
  StyleCard,
  Task,
  TaskCreate,
  UsageSummary,
} from '@shared/protocol'
import type { FileSource, StreamEvent, Transport, UploadFile } from './transport'

type Ok = { ok: boolean }

export type AssistantInput = Omit<Assistant, 'id' | 'createdAt' | 'updatedAt' | 'builtIn'>
export type ProjectInput = Omit<Project, 'id' | 'createdAt' | 'updatedAt'>
export type ScheduleInput = Omit<Schedule, 'id' | 'createdAt' | 'lastRunAt' | 'nextRunAt' | 'lastResult'>

/**
 * The protocol doesn't pin the list wrapper for some routes (`[...]`, `{ items }` or `{ <name>: [...] }`);
 * accept all three so the app works with whichever the Brain ships.
 */
export function unwrap<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[]
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    if (Array.isArray(obj[key])) return obj[key] as T[]
    if (Array.isArray(obj.items)) return obj.items as T[]
  }
  return []
}

export class BrainClient {
  constructor(readonly transport: Transport) {}

  get isMock(): boolean {
    return this.transport.kind === 'mock'
  }

  get label(): string {
    return this.transport.label
  }

  fileSource(url: string): FileSource {
    return this.transport.fileSource(url)
  }

  sources(body: SourceQuery, signal?: AbortSignal): Promise<{ results: SourceHit[] }> {
    return this.transport.request('POST', '/sources', { body, signal })
  }

  // ── health / identity
  health(): Promise<{ ok: true; version: string }> {
    return this.transport.request('GET', '/health')
  }
  me(signal?: AbortSignal): Promise<MeResponse> {
    return this.transport.request('GET', '/me', { signal })
  }

  // ── chat + runs
  chat(req: ChatRequest, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    return this.transport.stream('POST', '/chat', { body: req, signal })
  }
  runEvents(runId: Id, after: number, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    return this.transport.stream('GET', `/runs/${runId}/events`, { query: { after }, signal })
  }
  stopRun(runId: Id): Promise<Ok> {
    return this.transport.request('POST', `/runs/${runId}/stop`)
  }

  // ── conversations
  conversations(params: { projectId?: Id; q?: string; cursor?: string } = {}): Promise<Page<Conversation>> {
    return this.transport.request('GET', '/conversations', { query: params })
  }
  conversation(id: Id): Promise<{ conversation: Conversation; messages: Message[] }> {
    return this.transport.request('GET', `/conversations/${id}`)
  }
  updateConversation(id: Id, patch: Partial<Conversation>): Promise<Conversation> {
    return this.transport.request('PATCH', `/conversations/${id}`, { body: patch })
  }
  deleteConversation(id: Id): Promise<Ok> {
    return this.transport.request('DELETE', `/conversations/${id}`)
  }
  branchConversation(id: Id, fromMessageId: Id): Promise<Conversation> {
    return this.transport.request('POST', `/conversations/${id}/branch`, { body: { fromMessageId } })
  }
  search(q: string, signal?: AbortSignal): Promise<{ hits: SearchHit[] }> {
    return this.transport.request('GET', '/search', { query: { q }, signal })
  }
  feedback(messageId: Id, body: FeedbackRequest): Promise<Ok> {
    return this.transport.request('POST', `/messages/${messageId}/feedback`, { body })
  }

  // ── attachments + models
  upload(file: UploadFile): Promise<Attachment> {
    return this.transport.upload(file)
  }
  models(): Promise<{ models: ModelInfo[] }> {
    return this.transport.request('GET', '/models')
  }

  // ── personal context
  memories(q?: string): Promise<{ memories: Memory[] }> {
    return this.transport.request('GET', '/memories', { query: { q } })
  }
  addMemory(body: { text: string; projectId?: Id; kind?: MemoryKind; pinned?: boolean }): Promise<Memory> {
    return this.transport.request('POST', '/memories', { body })
  }
  updateMemory(id: Id, patch: Partial<Pick<Memory, 'text' | 'kind' | 'pinned'>>): Promise<Memory> {
    return this.transport.request('PATCH', `/memories/${id}`, { body: patch })
  }
  deleteMemory(id: Id): Promise<Ok> {
    return this.transport.request('DELETE', `/memories/${id}`)
  }
  clearMemories(): Promise<Ok> {
    return this.transport.request('DELETE', '/memories')
  }
  profile(): Promise<Profile> {
    return this.transport.request('GET', '/profile')
  }
  saveProfile(markdown: string): Promise<Profile> {
    return this.transport.request('PUT', '/profile', { body: { markdown } })
  }
  interview(text: string | undefined, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    return this.transport.stream('POST', '/profile/interview', { body: text ? { text } : {}, signal })
  }
  style(): Promise<StyleCard> {
    return this.transport.request('GET', '/style')
  }
  saveStyle(card: Pick<StyleCard, 'rules' | 'examples'>): Promise<StyleCard> {
    return this.transport.request('PUT', '/style', { body: card })
  }

  // ── settings
  settings(): Promise<BrainSettings> {
    return this.transport.request('GET', '/settings')
  }
  updateSettings(patch: Partial<BrainSettings>): Promise<BrainSettings> {
    return this.transport.request('PATCH', '/settings', { body: patch })
  }

  // ── assistants, projects, library
  async assistants(): Promise<{ assistants: Assistant[] }> {
    return { assistants: unwrap<Assistant>(await this.transport.request('GET', '/assistants'), 'assistants') }
  }
  createAssistant(body: AssistantInput): Promise<Assistant> {
    return this.transport.request('POST', '/assistants', { body })
  }
  updateAssistant(id: Id, patch: Partial<AssistantInput>): Promise<Assistant> {
    return this.transport.request('PATCH', `/assistants/${id}`, { body: patch })
  }
  deleteAssistant(id: Id): Promise<Ok> {
    return this.transport.request('DELETE', `/assistants/${id}`)
  }
  async projects(): Promise<{ projects: Project[] }> {
    return { projects: unwrap<Project>(await this.transport.request('GET', '/projects'), 'projects') }
  }
  createProject(body: ProjectInput): Promise<Project> {
    return this.transport.request('POST', '/projects', { body })
  }
  updateProject(id: Id, patch: Partial<ProjectInput>): Promise<Project> {
    return this.transport.request('PATCH', `/projects/${id}`, { body: patch })
  }
  deleteProject(id: Id): Promise<Ok> {
    return this.transport.request('DELETE', `/projects/${id}`)
  }
  async library(projectId?: Id): Promise<{ items: LibraryItem[] }> {
    return { items: unwrap<LibraryItem>(await this.transport.request('GET', '/library', { query: { projectId } }), 'items') }
  }
  libraryItem(id: Id, signal?: AbortSignal): Promise<{ item: LibraryItem; text?: string }> {
    return this.transport.request('GET', '/library/' + encodeURIComponent(id), { query: { text: 1 }, signal })
  }
  addLibraryItem(body: LibraryCreate): Promise<LibraryItem> {
    return this.transport.request('POST', '/library', { body })
  }
  deleteLibraryItem(id: Id): Promise<Ok> {
    return this.transport.request('DELETE', `/library/${id}`)
  }

  // ── tasks, approvals, device actions
  async tasks(status?: Task['status']): Promise<{ tasks: Task[] }> {
    return { tasks: unwrap<Task>(await this.transport.request('GET', '/tasks', { query: { status } }), 'tasks') }
  }
  createTask(body: TaskCreate): Promise<Task> {
    return this.transport.request('POST', '/tasks', { body })
  }
  task(id: Id): Promise<{ task: Task }> {
    return this.transport.request('GET', `/tasks/${id}`)
  }
  taskEvents(id: Id, after: number, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    return this.transport.stream('GET', `/tasks/${id}/events`, { query: { after }, signal })
  }
  cancelTask(id: Id): Promise<Ok> {
    return this.transport.request('POST', `/tasks/${id}/cancel`)
  }
  approvals(status?: Approval['status']): Promise<{ approvals: Approval[] }> {
    return this.transport.request('GET', '/approvals', { query: { status } })
  }
  decideApproval(id: Id, body: ApprovalDecision): Promise<Approval> {
    return this.transport.request('POST', `/approvals/${id}`, { body })
  }
  deviceActions(status?: DeviceAction['status']): Promise<{ actions: DeviceAction[] }> {
    return this.transport.request('GET', '/device-actions', { query: { status } })
  }
  deviceActionResult(id: Id, body: DeviceActionResult): Promise<Ok> {
    return this.transport.request('POST', `/device-actions/${id}/result`, { body })
  }

  // ── schedules
  async schedules(): Promise<{ schedules: Schedule[] }> {
    return { schedules: unwrap<Schedule>(await this.transport.request('GET', '/schedules'), 'schedules') }
  }
  createSchedule(body: ScheduleInput): Promise<Schedule> {
    return this.transport.request('POST', '/schedules', { body })
  }
  updateSchedule(id: Id, patch: Partial<ScheduleInput>): Promise<Schedule> {
    return this.transport.request('PATCH', `/schedules/${id}`, { body: patch })
  }
  deleteSchedule(id: Id): Promise<Ok> {
    return this.transport.request('DELETE', `/schedules/${id}`)
  }
  runSchedule(id: Id): Promise<{ ok: boolean; taskId?: Id }> {
    return this.transport.request('POST', `/schedules/${id}/run`)
  }

  // ── connectors
  connectors(): Promise<{ connectors: Connector[] }> {
    return this.transport.request('GET', '/connectors')
  }
  connect(id: Connector['id'], credentials: ConnectorCredentials): Promise<Connector> {
    return this.transport.request('PUT', `/connectors/${id}`, { body: credentials })
  }
  disconnect(id: Connector['id']): Promise<Ok> {
    return this.transport.request('DELETE', `/connectors/${id}`)
  }
  oauthStartUrl(id: Connector['id'], returnUrl: string): Promise<string | null> {
    return this.transport.oauthStartUrl(id, returnUrl)
  }

  // ── usage, briefing, devices, import
  usage(days = 30): Promise<UsageSummary> {
    return this.transport.request('GET', '/usage', { query: { days } })
  }
  briefing(): Promise<Briefing> {
    return this.transport.request('GET', '/briefing')
  }
  registerDevice(body: DeviceRegistration): Promise<Ok> {
    return this.transport.request('POST', '/devices', { body })
  }
  importWebBackup(backup: unknown): Promise<ImportResult> {
    return this.transport.request('POST', '/import/web-backup', { body: backup })
  }
}
