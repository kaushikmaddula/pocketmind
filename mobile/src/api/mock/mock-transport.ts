/**
 * The demo Brain: implements every protocol route in memory, with streams that behave like the real
 * thing (sequenced events, resumable runs, stop, approvals, device actions, background tasks).
 * Enabled when the Brain URL is `mock://`. State resets when the app restarts.
 */
import type {
  Approval,
  ApprovalDecision,
  Assistant,
  Attachment,
  BrainEvent,
  BrainSettings,
  ChatRequest,
  Connector,
  ConnectorCredentials,
  Conversation,
  DeviceAction,
  DeviceActionResult,
  FeedbackRequest,
  LibraryCreate,
  LibraryItem,
  Memory,
  Message,
  Profile,
  Project,
  Schedule,
  SearchHit,
  StyleCard,
  Task,
  TaskCreate,
} from '@shared/protocol'
import { PROTOCOL_VERSION } from '@shared/protocol'
import { FLASH_MODEL } from '@/features/models/flash'
import { BrainError } from '../errors'
import { applyEvent, newTurn, type Turn } from '../reducer'
import type { FileSource, Method, RequestOptions, StreamEvent, Transport, UploadFile } from '../transport'
import * as seed from './data'
import { RunLog, type ScriptStep } from './run-log'
import { chatScript, interviewScript, taskScript } from './scenarios'

export interface MockOptions {
  /** multiplier on script delays: 1 = realistic, 0 = instant (tests) */
  speed?: number
  /** start empty instead of with demo data */
  empty?: boolean
  now?: () => number
}

type Handler = (params: Record<string, string>, options: RequestOptions) => unknown

export class MockTransport implements Transport {
  readonly kind = 'mock' as const
  readonly label = 'Demo Brain'
  private readonly speed: number
  private readonly now: () => number
  private counter = 0

  conversations = new Map<string, Conversation>()
  messages = new Map<string, Message[]>()
  memories: Memory[] = []
  profile: Profile
  style: StyleCard
  settings: BrainSettings
  assistants: Assistant[] = []
  projects: Project[] = []
  library: LibraryItem[] = []
  private readonly noteText = new Map<string, string>()
  tasks: Task[] = []
  taskRuns = new Map<string, RunLog>()
  approvals: Approval[] = []
  deviceActions: DeviceAction[] = []
  schedules: Schedule[] = []
  connectors: Connector[] = []
  attachments = new Map<string, { attachment: Attachment; uri: string }>()
  runs = new Map<string, RunLog>()
  private runTurns = new Map<string, { turn: Turn }>()
  interview: { conversationId: string; turn: number } | null = null

  private routes: { method: Method; pattern: RegExp; keys: string[]; handler: Handler }[] = []

  constructor(options: MockOptions = {}) {
    this.speed = options.speed ?? 1
    this.now = options.now ?? Date.now
    const now = this.now()
    this.settings = seed.seedSettings()
    this.profile = seed.seedProfile(now)
    this.style = seed.seedStyle(now)
    if (!options.empty) {
      const { conversations, messages } = seed.seedConversations(now)
      for (const c of conversations) this.conversations.set(c.id, c)
      for (const m of messages) this.messagesOf(m.conversationId).push(m)
      this.memories = seed.seedMemories(now)
      this.assistants = seed.seedAssistants(now)
      this.projects = seed.seedProjects(now)
      this.library = seed.seedLibrary(now)
      this.tasks = seed.seedTasks(now)
      this.approvals = seed.seedApprovals(now)
      this.schedules = seed.seedSchedules(now)
      this.connectors = seed.seedConnectors()
      // a research task still running in the background, so the Tasks inbox shows a live one
      this.startTask({ kind: 'research', prompt: 'Compare Cloudflare Durable Objects pricing for a personal AI backend' })
      // the processing library item finishes after a few seconds
      setTimeoutSafe(() => this.patchLibrary('lib3', { status: 'ready', chunkCount: 18, size: 22_000, summary: 'Video: what Durable Objects are and when to use them.' }), 8000 * this.speed)
    } else {
      this.connectors = seed.seedConnectors().map((c) => ({ ...c, status: 'not_connected', account: undefined, error: undefined }))
    }
    this.registerRoutes()
  }

  private id(prefix: string): string {
    this.counter += 1
    return `${prefix}${this.now().toString(36)}${this.counter.toString(36)}`
  }

  private messagesOf(conversationId: string): Message[] {
    let list = this.messages.get(conversationId)
    if (!list) this.messages.set(conversationId, (list = []))
    return list
  }

  private on(method: Method, path: string, handler: Handler) {
    const keys: string[] = []
    const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_, k: string) => (keys.push(k), '([^/]+)'))}$`)
    this.routes.push({ method, pattern, keys, handler })
  }

  private match(method: Method, path: string) {
    const clean = path.split('?')[0]!
    for (const r of this.routes) {
      if (r.method !== method) continue
      const m = clean.match(r.pattern)
      if (!m) continue
      const params: Record<string, string> = {}
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]!)))
      return { handler: r.handler, params }
    }
    return null
  }

  async request<T>(method: Method, path: string, options: RequestOptions = {}): Promise<T> {
    if (this.speed > 0) await new Promise((r) => setTimeout(r, 120 * this.speed))
    const route = this.match(method, path)
    if (!route) throw new BrainError('not_found', `No route ${method} ${path}`, 404)
    const result = route.handler(route.params, options)
    // deep copy so screens can never mutate server state by accident
    return JSON.parse(JSON.stringify(result ?? { ok: true })) as T
  }

  stream(method: Method, path: string, options: RequestOptions = {}): AsyncIterable<StreamEvent> {
    const clean = path.split('?')[0]!
    if (method === 'POST' && clean === '/chat') return this.startChat(options.body as ChatRequest).tail(0, options.signal)
    if (method === 'POST' && clean === '/profile/interview') return this.startInterview((options.body as { text?: string })?.text).tail(0, options.signal)
    const run = clean.match(/^\/runs\/([^/]+)\/events$/)
    if (method === 'GET' && run) {
      const log = this.runs.get(run[1]!)
      if (!log) return failing(new BrainError('not_found', 'Run not found', 404))
      return log.tail(Number(options.query?.after ?? 0), options.signal)
    }
    const task = clean.match(/^\/tasks\/([^/]+)\/events$/)
    if (method === 'GET' && task) {
      const log = this.taskRuns.get(task[1]!)
      if (!log) return replayTask(this.tasks.find((t) => t.id === task[1]))
      return log.tail(Number(options.query?.after ?? 0), options.signal)
    }
    return failing(new BrainError('not_found', `No stream ${method} ${path}`, 404))
  }

  async upload(file: UploadFile): Promise<Attachment> {
    const id = this.id('att-')
    const kind: Attachment['kind'] = file.mime.startsWith('image/') ? 'image' : file.mime === 'application/pdf' ? 'pdf' : file.mime.startsWith('audio/') ? 'audio' : 'file'
    const attachment: Attachment = { id, kind, name: file.name, mime: file.mime, size: file.size, url: `/v1/attachments/${id}`, width: file.width, height: file.height }
    this.attachments.set(id, { attachment, uri: file.uri })
    return attachment
  }

  fileSource(url: string): FileSource {
    const m = url.match(/\/attachments\/([^/?]+)/)
    if (m) {
      const stored = this.attachments.get(m[1]!)
      if (stored) return { uri: stored.uri }
    }
    return { uri: url }
  }

  async oauthStartUrl(connectorId: string): Promise<string | null> {
    this.patchConnector(connectorId, { status: 'connected', account: 'demo@gmail.com', connectedAt: this.now(), error: undefined })
    return null
  }

  // ───────────────────────── chat runs

  /** Mirrors stream events onto the stored assistant message, so GET /conversations/:id sees progress. */
  private startRunFor(turnRef: { turn: Turn }, script: ScriptStep[], log: RunLog, onExtra?: (event: BrainEvent) => void) {
    void log.play(script, this.speed, (event) => {
      turnRef.turn = applyEvent(turnRef.turn, event, this.now())
      this.saveAssistant(turnRef.turn)
      onExtra?.(event)
    })
  }

  private saveAssistant(turn: Turn) {
    const list = this.messagesOf(turn.conversationId)
    const i = list.findIndex((m) => m.id === turn.message.id)
    if (i === -1) list.push(turn.message)
    else list[i] = turn.message
    const conv = this.conversations.get(turn.conversationId)
    if (conv) {
      conv.updatedAt = this.now()
      conv.preview = turn.message.text.slice(0, 120) || conv.preview
      conv.messageCount = list.length
      conv.headMessageId = turn.message.id
      if (turn.title && (!conv.title || conv.title === 'New chat')) conv.title = turn.title
    }
  }

  private startChat(req: ChatRequest): RunLog {
    if (!req || typeof req.text !== 'string') throw new BrainError('bad_request', 'text is required', 400)
    const now = this.now()
    let conversationId = req.conversationId
    let isNew = false
    if (!conversationId || !this.conversations.has(conversationId)) {
      conversationId = this.id('c-')
      isNew = true
      this.conversations.set(conversationId, {
        id: conversationId,
        title: 'New chat',
        createdAt: now,
        updatedAt: now,
        assistantId: req.options?.assistantId,
        projectId: req.options?.projectId,
        incognito: req.options?.incognito,
        model: FLASH_MODEL,
        messageCount: 0,
      })
    }
    const list = this.messagesOf(conversationId)

    // edit-and-resend / regenerate: drop the replaced turn and everything after it in this branch
    let userMessageId = this.id('m-')
    if (req.editMessageId) {
      const i = list.findIndex((m) => m.id === req.editMessageId)
      if (i !== -1) list.splice(i)
    } else if (req.regenerateMessageId) {
      const i = list.findIndex((m) => m.id === req.regenerateMessageId)
      if (i !== -1) {
        list.splice(i)
        const user = [...list].reverse().find((m) => m.role === 'user')
        if (user) userMessageId = user.id
      }
    }
    const attachments = (req.attachmentIds ?? []).map((id) => this.attachments.get(id)?.attachment).filter((a): a is Attachment => !!a)
    if (!req.regenerateMessageId || !list.some((m) => m.id === userMessageId)) {
      list.push({ id: userMessageId, conversationId, role: 'user', text: req.text, attachments: attachments.length ? attachments : undefined, status: 'complete', createdAt: now, parentId: list[list.length - 1]?.id })
    }
    const assistantMessageId = this.id('m-')
    const runId = this.id('run-')
    const log = new RunLog(runId)
    this.runs.set(runId, log)
    const fresh = newTurn(conversationId, assistantMessageId, now)
    const ref = { turn: { ...fresh, message: { ...fresh.message, parentId: userMessageId } } }
    const script = chatScript({
      request: req,
      runId,
      conversationId,
      userMessageId,
      assistantMessageId,
      isNewConversation: isNew,
      now: this.now,
      id: (p) => this.id(p),
      finalMessage: () => ref.turn.message,
    })
    this.runTurns.set(runId, ref)
    this.startRunFor(ref, script, log, (event) => {
      if (event.type === 'approval') this.approvals.unshift(event.approval)
      if (event.type === 'device_action') this.deviceActions.unshift(event.action)
      if (event.type === 'memory' && event.added > 0) {
        this.memories.unshift({ id: this.id('mem-'), text: `From chat: “${req.text.slice(0, 80)}”`, kind: 'preference', sourceConversationId: conversationId, createdAt: this.now(), updatedAt: this.now() })
      }
    })
    return log
  }

  private startInterview(text: string | undefined): RunLog {
    const now = this.now()
    if (!this.interview || (!text && this.interview.turn >= 5)) {
      const conversationId = this.id('c-interview-')
      this.interview = { conversationId, turn: 0 }
    } else if (text) {
      this.interview.turn += 1
    }
    const { conversationId, turn } = this.interview
    if (text) this.messagesOf(conversationId).push({ id: this.id('m-'), conversationId, role: 'user', text, status: 'complete', createdAt: now })
    const runId = this.id('run-')
    const log = new RunLog(runId)
    this.runs.set(runId, log)
    const assistantMessageId = this.id('m-')
    const ref = { turn: newTurn(conversationId, assistantMessageId, now) }
    const script = interviewScript({ runId, conversationId, userMessageId: this.id('m-'), assistantMessageId, now: this.now, id: (p) => this.id(p), finalMessage: () => ref.turn.message }, turn)
    this.startRunFor(ref, script, log, (event) => {
      if (event.type === 'memory') {
        this.profile = {
          markdown: `${this.profile.markdown}\n\n## From the interview\n${this.messagesOf(conversationId)
            .filter((m) => m.role === 'user')
            .map((m) => `- ${m.text}`)
            .join('\n')}`,
          updatedAt: this.now(),
          interviewDone: true,
        }
      }
    })
    return log
  }

  private startTask(body: TaskCreate | { kind: Task['kind']; prompt: string; scheduleId?: string; title?: string }): Task {
    const now = this.now()
    const task: Task = {
      id: this.id('task-'),
      kind: body.kind,
      title: ('title' in body && body.title) || body.prompt.slice(0, 60),
      status: 'running',
      prompt: body.prompt,
      assistantId: 'assistantId' in body ? body.assistantId : undefined,
      conversationId: 'conversationId' in body ? body.conversationId : undefined,
      scheduleId: 'scheduleId' in body ? body.scheduleId : undefined,
      steps: [],
      costUsd: 0,
      createdAt: now,
      updatedAt: now,
    }
    this.tasks.unshift(task)
    const log = new RunLog(task.id)
    this.taskRuns.set(task.id, log)
    const conversationId = task.conversationId ?? `task-${task.id}`
    const ref = { turn: newTurn(conversationId, this.id('m-'), now) }
    const script = taskScript({
      request: { text: body.prompt },
      runId: task.id,
      conversationId,
      userMessageId: this.id('m-'),
      assistantMessageId: ref.turn.message.id,
      isNewConversation: false,
      taskId: task.id,
      now: this.now,
      id: (p) => this.id(p),
      finalMessage: () => ref.turn.message,
    })
    // tasks run slower than chats, like real background research
    const slow = script.map((s) => ('wait' in s ? { wait: s.wait * 3 } : s))
    void log.play(slow, this.speed, (event) => {
      ref.turn = applyEvent(ref.turn, event, this.now())
      const t = this.tasks.find((x) => x.id === task.id)
      if (!t || t.status === 'cancelled') return
      t.steps = ref.turn.message.steps ?? []
      t.citations = ref.turn.message.citations
      t.artifacts = ref.turn.message.artifacts
      t.updatedAt = this.now()
      t.costUsd = ref.turn.message.usage?.costUsd ?? t.costUsd
      if (event.type === 'done') {
        t.status = 'done'
        t.result = ref.turn.message.text
        t.finishedAt = this.now()
        if (t.scheduleId) {
          const s = this.schedules.find((x) => x.id === t.scheduleId)
          if (s) Object.assign(s, { lastRunAt: this.now(), lastResult: t.result.slice(0, 140) })
        }
      }
      if (event.type === 'error') {
        t.status = 'error'
        t.error = event.message
        t.finishedAt = this.now()
      }
    })
    return task
  }

  private patchLibrary(id: string, patch: Partial<LibraryItem>) {
    const item = this.library.find((x) => x.id === id)
    if (item) Object.assign(item, patch)
  }

  private patchConnector(id: string, patch: Partial<Connector>) {
    const c = this.connectors.find((x) => x.id === id)
    if (!c) throw new BrainError('not_found', 'Unknown connector', 404)
    Object.assign(c, patch)
    return c
  }

  // ───────────────────────── routes

  private registerRoutes() {
    const now = () => this.now()
    const body = <T>(o: RequestOptions) => (o.body ?? {}) as T
    const find = <T extends { id: string }>(list: T[], id: string, what: string): T => {
      const item = list.find((x) => x.id === id)
      if (!item) throw new BrainError('not_found', `${what} not found`, 404)
      return item
    }

    this.on('GET', '/health', () => ({ ok: true, version: 'demo' }))
    this.on('GET', '/me', () => ({ version: 'demo-2.0.0', protocol: PROTOCOL_VERSION, name: this.settings.ownerName, timezone: this.settings.timezone, features: ['mock', 'chat', 'tasks', 'approvals', 'device_actions', 'schedules', 'connectors', 'single_model'] }))
    this.on('POST', '/runs/:id/stop', ({ id }) => {
      const log = this.runs.get(id!)
      if (log && !log.done) {
        log.stopped = true
        log.push({ type: 'error', code: 'cancelled', message: 'Stopped', retryable: false })
        const ref = this.runTurns.get(id!)
        if (ref) {
          ref.turn = applyEvent(ref.turn, { type: 'error', code: 'cancelled', message: 'Stopped', retryable: false }, this.now())
          this.saveAssistant(ref.turn)
        }
      }
      return { ok: true }
    })

    // conversations
    this.on('GET', '/conversations', (_p, o) => {
      const q = String(o.query?.q ?? '').toLowerCase()
      const projectId = o.query?.projectId as string | undefined
      const items = [...this.conversations.values()]
        .filter((c) => !c.id.startsWith('c-interview-'))
        .filter((c) => !projectId || c.projectId === projectId)
        .filter((c) => !q || c.title.toLowerCase().includes(q))
        .sort((a, b) => b.updatedAt - a.updatedAt)
      return { items }
    })
    this.on('GET', '/conversations/:id', ({ id }) => {
      const conversation = this.conversations.get(id!)
      if (!conversation) throw new BrainError('not_found', 'Chat not found', 404)
      return { conversation, messages: this.messagesOf(id!) }
    })
    this.on('PATCH', '/conversations/:id', ({ id }, o) => {
      const c = this.conversations.get(id!)
      if (!c) throw new BrainError('not_found', 'Chat not found', 404)
      Object.assign(c, body<Partial<Conversation>>(o), { id: c.id, model: FLASH_MODEL })
      return c
    })
    this.on('DELETE', '/conversations/:id', ({ id }) => {
      this.conversations.delete(id!)
      this.messages.delete(id!)
      return { ok: true }
    })
    this.on('POST', '/conversations/:id/branch', ({ id }, o) => {
      const src = this.conversations.get(id!)
      if (!src) throw new BrainError('not_found', 'Chat not found', 404)
      const { fromMessageId } = body<{ fromMessageId: string }>(o)
      const list = this.messagesOf(id!)
      const cut = list.findIndex((m) => m.id === fromMessageId)
      const newId = this.id('c-')
      const copied = (cut === -1 ? list : list.slice(0, cut + 1)).map((m) => ({ ...m, id: `${m.id}-b${this.counter}`, conversationId: newId }))
      const conv: Conversation = { ...src, id: newId, title: `${src.title} (branch)`, createdAt: now(), updatedAt: now(), pinned: false, branchOf: { conversationId: src.id, messageId: fromMessageId }, messageCount: copied.length }
      this.conversations.set(newId, conv)
      this.messages.set(newId, copied)
      return conv
    })
    this.on('GET', '/search', (_p, o) => {
      const q = String(o.query?.q ?? '').toLowerCase().trim()
      if (!q) return { hits: [] }
      const hits: SearchHit[] = []
      for (const [cid, list] of this.messages) {
        const conv = this.conversations.get(cid)
        if (!conv || cid.startsWith('c-interview-')) continue
        for (const m of list) {
          const i = m.text.toLowerCase().indexOf(q)
          const inTitle = conv.title.toLowerCase().includes(q)
          if (i === -1 && !inTitle) continue
          const start = Math.max(0, i - 40)
          hits.push({ conversationId: cid, messageId: m.id, title: conv.title, snippet: i === -1 ? m.text.slice(0, 100) : `${start > 0 ? '…' : ''}${m.text.slice(start, i + q.length + 60)}`, score: i === -1 ? 0.5 : 1, createdAt: m.createdAt })
          break
        }
      }
      return { hits: hits.sort((a, b) => b.score - a.score || b.createdAt - a.createdAt) }
    })
    this.on('POST', '/messages/:id/feedback', ({ id }, o) => {
      for (const list of this.messages.values()) {
        const m = list.find((x) => x.id === id)
        if (m) m.feedback = body<FeedbackRequest>(o)
      }
      return { ok: true }
    })
    this.on('GET', '/models', () => ({ models: seed.MODELS }))

    // memory / profile / style
    this.on('GET', '/memories', (_p, o) => {
      const q = String(o.query?.q ?? '').toLowerCase()
      return { memories: this.memories.filter((m) => !q || m.text.toLowerCase().includes(q)) }
    })
    this.on('POST', '/memories', (_p, o) => {
      const b = body<{ text: string; kind?: Memory['kind']; pinned?: boolean }>(o)
      if (!b.text?.trim()) throw new BrainError('bad_request', 'Memory text is required', 400)
      const m: Memory = { id: this.id('mem-'), text: b.text.trim(), kind: b.kind ?? 'fact', pinned: b.pinned, createdAt: now(), updatedAt: now() }
      this.memories.unshift(m)
      return m
    })
    this.on('PATCH', '/memories/:id', ({ id }, o) => Object.assign(find(this.memories, id!, 'Memory'), body<Partial<Memory>>(o), { updatedAt: now() }))
    this.on('DELETE', '/memories/:id', ({ id }) => {
      this.memories = this.memories.filter((m) => m.id !== id)
      return { ok: true }
    })
    this.on('DELETE', '/memories', () => {
      this.memories = []
      return { ok: true }
    })
    this.on('GET', '/profile', () => this.profile)
    this.on('PUT', '/profile', (_p, o) => (this.profile = { ...this.profile, markdown: body<{ markdown: string }>(o).markdown ?? '', updatedAt: now() }))
    this.on('GET', '/style', () => this.style)
    this.on('PUT', '/style', (_p, o) => (this.style = { ...this.style, ...body<Partial<StyleCard>>(o), updatedAt: now() }))

    // settings
    this.on('GET', '/settings', () => this.settings)
    this.on('PATCH', '/settings', (_p, o) => {
      const patch = body<Partial<BrainSettings>>(o)
      this.settings = { ...this.settings, ...patch, budget: { ...this.settings.budget, ...patch.budget }, briefing: { ...this.settings.briefing, ...patch.briefing }, routing: this.settings.routing, helperModel: FLASH_MODEL, criticModel: FLASH_MODEL }
      return this.settings
    })

    // assistants / projects / library
    this.on('GET', '/assistants', () => ({ assistants: this.assistants }))
    this.on('POST', '/assistants', (_p, o) => {
      const a: Assistant = { tools: [], memory: true, emoji: '🤖', instructions: '', ...body<Partial<Assistant>>(o), model: FLASH_MODEL, name: body<Partial<Assistant>>(o).name || 'Untitled', id: this.id('asst-'), createdAt: now(), updatedAt: now() }
      this.assistants.push(a)
      return a
    })
    this.on('PATCH', '/assistants/:id', ({ id }, o) => Object.assign(find(this.assistants, id!, 'Assistant'), body<Partial<Assistant>>(o), { model: FLASH_MODEL, updatedAt: now() }))
    this.on('DELETE', '/assistants/:id', ({ id }) => {
      this.assistants = this.assistants.filter((a) => a.id !== id)
      return { ok: true }
    })
    this.on('GET', '/projects', () => ({ projects: this.projects }))
    this.on('POST', '/projects', (_p, o) => {
      const p: Project = { ...body<Partial<Project>>(o), name: body<Partial<Project>>(o).name || 'Untitled', id: this.id('proj-'), createdAt: now(), updatedAt: now() }
      this.projects.push(p)
      return p
    })
    this.on('PATCH', '/projects/:id', ({ id }, o) => Object.assign(find(this.projects, id!, 'Project'), body<Partial<Project>>(o), { updatedAt: now() }))
    this.on('DELETE', '/projects/:id', ({ id }) => {
      this.projects = this.projects.filter((p) => p.id !== id)
      for (const c of this.conversations.values()) if (c.projectId === id) c.projectId = undefined
      return { ok: true }
    })
    this.on('GET', '/library', (_p, o) => {
      const projectId = o.query?.projectId as string | undefined
      return { items: this.library.filter((i) => !projectId || i.projectId === projectId) }
    })
    this.on('GET', '/library/:id', ({ id }) => {
      const item = find(this.library, id!, 'Library item')
      return { item, text: this.noteText.get(item.id) }
    })
    this.on('POST', '/library', (_p, o) => {
      const b = body<LibraryCreate>(o)
      const id = this.id('lib-')
      const base = { id, projectId: b.projectId, status: 'processing' as const, chunkCount: 0, size: 0, createdAt: now() }
      let item: LibraryItem
      if (b.kind === 'url' || b.kind === 'youtube') {
        if (!/^https?:\/\//.test(b.url)) throw new BrainError('bad_request', 'That doesn’t look like a link', 400)
        item = { ...base, kind: b.kind, title: b.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60), source: b.url }
      } else if (b.kind === 'file') {
        const att = this.attachments.get(b.attachmentId)?.attachment
        item = { ...base, kind: att?.kind === 'pdf' ? 'pdf' : att?.kind === 'image' ? 'image' : 'file', title: att?.name ?? 'File', size: att?.size ?? 0 }
      } else {
        const note = b as Extract<LibraryCreate, { kind: 'note' | 'text' }>
        this.noteText.set(id, note.text)
        item = { ...base, kind: note.kind, title: note.title || 'Note', status: 'ready', chunkCount: 1, size: note.text.length, summary: note.text.slice(0, 120) }
      }
      this.library.unshift(item)
      if (item.status === 'processing') setTimeoutSafe(() => this.patchLibrary(id, { status: 'ready', chunkCount: 12, size: item.size || 18_000, summary: `Summary of ${item.title}.` }), 3000 * this.speed)
      return item
    })
    this.on('DELETE', '/library/:id', ({ id }) => {
      this.noteText.delete(id!)
      this.library = this.library.filter((i) => i.id !== id)
      return { ok: true }
    })

    // tasks
    this.on('GET', '/tasks', (_p, o) => {
      const status = o.query?.status as Task['status'] | undefined
      return { tasks: this.tasks.filter((t) => !status || t.status === status) }
    })
    this.on('POST', '/tasks', (_p, o) => this.startTask(body<TaskCreate>(o)))
    this.on('GET', '/tasks/:id', ({ id }) => ({ task: find(this.tasks, id!, 'Task') }))
    this.on('POST', '/tasks/:id/cancel', ({ id }) => {
      const t = find(this.tasks, id!, 'Task')
      if (t.status === 'running' || t.status === 'queued' || t.status === 'waiting') {
        t.status = 'cancelled'
        t.finishedAt = now()
        const log = this.taskRuns.get(t.id)
        if (log) {
          log.stopped = true
          log.push({ type: 'error', code: 'cancelled', message: 'Cancelled', retryable: false })
        }
      }
      return { ok: true }
    })

    // approvals + device actions
    this.on('GET', '/approvals', (_p, o) => {
      const status = o.query?.status as Approval['status'] | undefined
      return { approvals: this.approvals.filter((a) => !status || a.status === status) }
    })
    this.on('POST', '/approvals/:id', ({ id }, o) => {
      const a = find(this.approvals, id!, 'Approval')
      if (a.status !== 'pending') throw new BrainError('bad_request', 'Already decided', 400)
      const d = body<ApprovalDecision>(o)
      a.status = d.decision === 'approve' ? 'approved' : 'rejected'
      a.decidedAt = now()
      if (d.edits) a.editable = { ...a.editable, ...d.edits }
      if (d.always && !this.settings.autoApproveTools.includes(a.tool)) this.settings.autoApproveTools.push(a.tool)
      if (a.status === 'approved') {
        setTimeoutSafe(() => {
          a.status = 'done'
          a.result = a.tool === 'gmail_send' ? `Sent to ${a.editable?.to ?? 'recipient'}` : 'Done'
        }, 1500 * this.speed)
      }
      return a
    })
    this.on('GET', '/device-actions', (_p, o) => {
      const status = o.query?.status as DeviceAction['status'] | undefined
      return { actions: this.deviceActions.filter((a) => !status || a.status === status) }
    })
    this.on('POST', '/device-actions/:id/result', ({ id }, o) => {
      const a = find(this.deviceActions, id!, 'Device action')
      a.status = body<DeviceActionResult>(o).status
      return { ok: true }
    })

    // schedules
    this.on('GET', '/schedules', () => ({ schedules: this.schedules }))
    this.on('POST', '/schedules', (_p, o) => {
      const b = body<Partial<Schedule>>(o)
      if (!b.cron || b.cron.trim().split(/\s+/).length !== 5) throw new BrainError('bad_request', 'cron must have 5 fields', 400)
      const s: Schedule = { kind: 'prompt', enabled: true, notify: true, prompt: '', ...b, title: b.title || 'Untitled', cron: b.cron, id: this.id('sch-'), createdAt: now(), nextRunAt: now() + 3600_000 }
      this.schedules.push(s)
      return s
    })
    this.on('PATCH', '/schedules/:id', ({ id }, o) => Object.assign(find(this.schedules, id!, 'Schedule'), body<Partial<Schedule>>(o)))
    this.on('DELETE', '/schedules/:id', ({ id }) => {
      this.schedules = this.schedules.filter((s) => s.id !== id)
      return { ok: true }
    })
    this.on('POST', '/schedules/:id/run', ({ id }) => {
      const s = find(this.schedules, id!, 'Schedule')
      const task = this.startTask({ kind: s.kind === 'prompt' ? 'schedule' : s.kind, prompt: s.prompt || s.title, scheduleId: s.id, title: s.title })
      return { ok: true, taskId: task.id }
    })

    // connectors
    this.on('GET', '/connectors', () => ({ connectors: this.connectors }))
    this.on('PUT', '/connectors/:id', ({ id }, o) => {
      const creds = body<ConnectorCredentials>(o)
      if (!creds.token?.trim() && !creds.url?.trim()) throw new BrainError('bad_request', 'Paste a token first', 400)
      if (creds.token && creds.token.trim().length < 8) {
        return this.patchConnector(id!, { status: 'error', error: 'That token was rejected (demo: use 8+ characters)' })
      }
      return this.patchConnector(id!, { status: 'connected', account: id === 'custom_mcp' ? creds.url : `${id}-demo`, connectedAt: now(), error: undefined })
    })
    this.on('DELETE', '/connectors/:id', ({ id }) => {
      this.patchConnector(id!, { status: 'not_connected', account: undefined, error: undefined, connectedAt: undefined })
      return { ok: true }
    })

    // usage / briefing / devices / import
    this.on('GET', '/usage', (_p, o) => seed.seedUsage(now(), this.settings, Number(o.query?.days ?? 30)))
    this.on('GET', '/briefing', () => seed.seedBriefing(now()))
    this.on('POST', '/devices', () => ({ ok: true }))
    this.on('POST', '/import/web-backup', (_p, o) => {
      const b = body<{ app?: string; conversations?: unknown[]; messages?: unknown[]; memories?: unknown[]; assistants?: unknown[] }>(o)
      if (!Array.isArray(b.conversations) || !Array.isArray(b.messages)) throw new BrainError('bad_request', "That file isn't a PocketMind web backup", 400)
      return { conversations: b.conversations.length, messages: b.messages.length, memories: b.memories?.length ?? 0, assistants: b.assistants?.length ?? 0 }
    })
  }
}

function setTimeoutSafe(fn: () => void, ms: number) {
  if (ms <= 0) return
  setTimeout(fn, ms)
}

async function* failing(err: Error): AsyncIterable<StreamEvent> {
  throw err
}

/** A finished task without a live log: replay its stored state as a short stream. */
async function* replayTask(task: Task | undefined): AsyncIterable<StreamEvent> {
  if (!task) throw new BrainError('not_found', 'Task not found', 404)
  let seq = 0
  for (const step of task.steps) yield { seq: ++seq, event: { type: 'step', step } }
  if (task.result) yield { seq: ++seq, event: { type: 'text', delta: task.result } }
  if (task.citations?.length) yield { seq: ++seq, event: { type: 'citations', citations: task.citations } }
  if (task.status === 'error') yield { seq: ++seq, event: { type: 'error', code: 'tool_error', message: task.error ?? 'Task failed', retryable: false } }
  else
    yield {
      seq: ++seq,
      event: { type: 'done', message: { id: `${task.id}-result`, conversationId: task.conversationId ?? task.id, role: 'assistant', text: task.result ?? '', steps: task.steps, citations: task.citations, status: 'complete', createdAt: task.finishedAt ?? task.createdAt } },
    }
}
