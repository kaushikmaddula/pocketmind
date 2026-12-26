/**
 * BrainCore: everything inside the Durable Object wired together — storage, settings, run hub, approvals, timers —
 * and the factories for the RouteContext / RunContext that modules see.
 */
import type { BrainEvent, BrainSettings, DeviceActionKind, Id, Step, StepKind } from '../../../shared/protocol'
import type {
  AgentsModule,
  ApprovalRequest,
  BrainModule,
  Db,
  Env,
  HarnessModule,
  Kv,
  ModelClient,
  RouteContext,
  RunContext,
  StepHandle,
  Tool,
} from '../contracts'
import { ApprovalDesk } from './approvals'
import { getConversation } from './conversations'
import { newId } from './ids'
import { LOOP_HOOKS, type LoopHooks } from './loop'
import { OpenRouterClient } from './models'
import { sendPush } from './push'
import { RunHub, type RunKind } from './runs'
import { coreMigrations } from './schema'
import { loadSettings, patchSettings } from './settings'
import { BrainFiles, SqlDb, SqlKv, moduleMigrationGroups, runMigrations } from './storage'
import { AlarmTimers } from './timers'
import { chargingClient, createLedger, type Ledger } from './usage'

export interface CoreDeps {
  modules: BrainModule[]
  harness: HarnessModule
  agents: AgentsModule
  /** override the OpenRouter client (tests) */
  models?: ModelClient
}

/** Per-run state core keeps next to the RunContext it hands out. */
export interface RunState {
  runId: Id
  kind: RunKind
  steps: Map<Id, Step>
  /** text the owner has seen so far (text deltas, replaced by 'replace' events) */
  streamedText: string
  ledger: Ledger
}

export type CoreRunContext = RunContext & { readonly state: RunState }

export class BrainCore {
  readonly db: Db
  readonly files: BrainFiles
  readonly timers: AlarmTimers
  readonly hub: RunHub
  readonly desk: ApprovalDesk
  readonly baseModels: ModelClient
  readonly modules: BrainModule[]
  readonly harness: HarnessModule
  readonly agents: AgentsModule
  /** background promises (afterTurn, runs) so tests can await them */
  readonly pending = new Set<Promise<unknown>>()
  private cachedSettings: BrainSettings | undefined
  private readonly routeLedger: Ledger

  constructor(
    readonly state: DurableObjectState,
    readonly env: Env,
    deps: CoreDeps,
  ) {
    this.db = new SqlDb(state.storage)
    this.files = new BrainFiles(this.db, env.FILES)
    this.timers = new AlarmTimers(this.db, state.storage)
    this.hub = new RunHub(this.db)
    this.desk = new ApprovalDesk(this.db)
    this.modules = deps.modules
    this.harness = deps.harness
    this.agents = deps.agents
    this.baseModels =
      deps.models ?? new OpenRouterClient({ apiKey: env.OPENROUTER_API_KEY, ai: env.AI, kv: this.kv('core'), referer: env.PUBLIC_URL })
    this.routeLedger = createLedger(this.db, () => this.settings(), undefined)
  }

  /** Migrations (core first, then modules in order). Call inside blockConcurrencyWhile. */
  migrate(): void {
    runMigrations(this.db, [{ name: 'core', migrations: coreMigrations }, ...moduleMigrationGroups(this.modules)])
  }

  kv(ns: string): Kv {
    return new SqlKv(this.db, ns)
  }

  settings(): BrainSettings {
    this.cachedSettings ??= loadSettings(this.kv('core'), this.modules)
    return this.cachedSettings
  }

  updateSettings(patch: unknown): BrainSettings {
    this.cachedSettings = patchSettings(this.kv('core'), this.modules, patch)
    return this.cachedSettings
  }

  track<T>(p: Promise<T>): Promise<T> {
    const tracked = p.finally(() => this.pending.delete(tracked))
    this.pending.add(tracked)
    this.state.waitUntil(tracked.catch(() => {}))
    return p
  }

  /** Waits until all background work (runs, afterTurn) settled — used by tests. */
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending])
  }

  async notify(title: string, body: string, data?: Record<string, string>): Promise<void> {
    await sendPush(this.db, this.env.EXPO_ACCESS_TOKEN, title, body, data)
  }

  routeContext(): RouteContext {
    return {
      env: this.env,
      db: this.db,
      kv: (ns) => this.kv(ns),
      files: this.files,
      models: chargingClient(this.baseModels, this.routeLedger),
      reserveCost: (usd) => this.routeLedger.reserve(usd),
      chargeUsage: (feature, model, usage) => this.routeLedger.charge(feature, model, usage),
      settings: () => this.settings(),
      updateSettings: (patch) => this.updateSettings(patch),
      createRun: (opts) => this.createRun(opts),
      sse: (runId, after) => this.hub.sse(runId, after),
      waitUntil: (p) => {
        this.track(p)
      },
      timers: this.timers,
      now: () => new Date(),
      stopRun: (runId) => this.hub.stop(runId),
      finishRun: (runId) => this.hub.finish(runId),
    }
  }

  /** Background run for tasks / schedules: its own id, events stream at sse(runId). */
  createRun(opts: { taskId?: Id; conversationId?: Id; assistantId?: Id; incognito?: boolean }): RunContext {
    const runId = newId()
    const kind: RunKind = opts.taskId ? 'task' : 'background'
    const signal = this.hub.create({ id: runId, kind, conversationId: opts.conversationId, taskId: opts.taskId })
    const conversation = opts.conversationId ? getConversation(this.db, opts.conversationId) : undefined
    const ctx = this.runContext({ runId, kind, signal, ...opts, incognito: !!(opts.incognito || conversation?.incognito) })
    ctx.projectId = conversation?.projectId
    const assistantId = opts.assistantId ?? conversation?.assistantId
    const assistant = assistantId ? this.agents.hooks.getAssistant?.(this.db, assistantId) : undefined
    ctx.memoryDisabled = !this.settings().memoryEnabled || (!!assistantId && !assistant?.memory) || (!!opts.conversationId && !conversation)
    ctx.assistantTools = assistant?.tools
    return ctx
  }

  runContext(opts: { runId: Id; kind: RunKind; signal: AbortSignal; conversationId?: Id; taskId?: Id; incognito?: boolean }): CoreRunContext {
    const core = this
    const state: RunState = {
      runId: opts.runId,
      kind: opts.kind,
      steps: new Map(),
      streamedText: '',
      ledger: createLedger(this.db, () => this.settings(), opts.runId),
    }
    let toolCache: Tool[] | undefined
    const emit = (event: BrainEvent) => {
      if (event.type === 'text') state.streamedText += event.delta
      else if (event.type === 'replace') state.streamedText = event.text
      core.hub.emit(opts.runId, event)
    }
    const meta = { runId: opts.runId, taskId: opts.taskId, conversationId: opts.conversationId }

    const ctx: CoreRunContext = {
      state,
      env: this.env,
      db: this.db,
      kv: (ns) => this.kv(ns),
      files: this.files,
      models: chargingClient(this.baseModels, state.ledger),
      settings: () => {
        const settings = this.settings()
        return ctx.incognito || ctx.memoryDisabled || ctx.projectId ? { ...settings, ownerName: undefined } : settings
      },
      runId: opts.runId,
      conversationId: opts.conversationId,
      taskId: opts.taskId,
      signal: opts.signal,
      incognito: !!opts.incognito,
      waitUntil: (p) => { core.track(p) },
      emit,
      step(kind: StepKind, title: string, o?: { name?: string; parentId?: Id; model?: string }): StepHandle {
        const step: Step = { id: newId(), kind, title, status: 'running', startedAt: Date.now() }
        if (o?.name) step.name = o.name
        if (o?.parentId) step.parentId = o.parentId
        if (o?.model) step.model = o.model
        state.steps.set(step.id, step)
        emit({ type: 'step', step: { ...step } })
        const finish = (status: Step['status'], detail?: string) => {
          step.status = status
          if (detail !== undefined) step.detail = detail
          step.endedAt = Date.now()
          emit({ type: 'step', step: { ...step } })
        }
        return {
          id: step.id,
          update(patch) {
            Object.assign(step, patch)
            emit({ type: 'step', step: { ...step } })
          },
          done: (detail) => finish('done', detail),
          fail: (detail) => finish('error', detail),
        }
      },
      async requestApproval(req: ApprovalRequest) {
        if (core.settings().autoApproveTools.includes(req.tool)) {
          const approval = core.desk.create(req, meta, 'approved')
          return { approved: true, approval }
        }
        const created = core.desk.create(req, meta)
        emit({ type: 'approval', approval: created })
        void core.notify('Approval needed', req.title, { approvalId: created.id, runId: opts.runId }).catch(() => {})
        const outcome = await core.desk.wait(created.id, opts.signal)
        const approval = core.desk.get(created.id) ?? created
        emit({ type: 'approval', approval })
        return { approved: outcome.approved, edits: outcome.edits, approval }
      },
      async requestDeviceAction(kind: DeviceActionKind, title: string, params) {
        const action = core.desk.createAction(kind, title, params, meta)
        emit({ type: 'device_action', action })
        void core.notify(title, 'Tap to do this on your phone', { deviceActionId: action.id, runId: opts.runId }).catch(() => {})
        const result = await core.desk.waitAction(action.id, opts.signal)
        const updated = core.desk.getAction(action.id)
        if (updated && updated.status !== 'pending') emit({ type: 'device_action', action: updated })
        return result
      },
      reserveCost: (usd) => state.ledger.reserve(usd),
      chargeUsage: (feature, model, usage) => state.ledger.charge(feature, model, usage),
      notify: (title, body, data) => core.notify(title, body, data),
      now: () => new Date(),
      tools() {
        toolCache ??= core.collectTools(ctx)
        return toolCache
      },
      runAgent: (spec) => core.agents.hooks.runAgent(spec, ctx),
    }
    const hooks: LoopHooks = {
      completeApproval(id, ok, result) {
        const a = core.desk.complete(id, ok, result)
        if (a) emit({ type: 'approval', approval: a })
      },
    }
    Object.defineProperty(ctx, LOOP_HOOKS, { value: hooks, enumerable: false })
    return ctx
  }

  /** Every module's tools available in this run; first registration of a name wins. */
  collectTools(ctx: RunContext): Tool[] {
    const out: Tool[] = []
    const seen = new Set<string>()
    for (const m of this.modules) {
      let list: Tool[] = []
      try {
        list = m.tools?.(ctx) ?? []
      } catch (err) {
        console.error(`tools() of ${m.name} failed`, err)
      }
      for (const t of list) {
        if (seen.has(t.name)) continue
        // Delegated agents inherit the assistant's tool allowlist, including provider wildcards.
        if (ctx.assistantTools?.length && !ctx.assistantTools.some((rule) =>
          rule.endsWith('*') ? t.name.startsWith(rule.slice(0, -1)) : t.name === rule)) continue
        if ((ctx.incognito || ctx.memoryDisabled) && ['remember', 'recall_memory', 'forget_memory', 'update_profile', 'search_chats'].includes(t.name)) continue
        if (ctx.projectId && t.name === 'update_profile') continue
        try {
          if (t.available && !t.available(ctx)) continue
        } catch {
          continue
        }
        seen.add(t.name)
        out.push(t)
      }
    }
    return out
  }
}
