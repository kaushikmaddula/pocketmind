/** Usage ledger, budget caps and the charging ModelClient wrapper. Money is USD. */
import type { BrainSettings, Id, Usage, UsageSummary } from '../../../shared/protocol'
import { BrainError, type Db, type ModelChunk, type ModelClient, type ModelRequest } from '../contracts'
import { jsonWithRepair } from './models'
import { localDay, roundUsd } from './util'

export interface Ledger {
  /** records one call; throws budget_exceeded when this call pushed a cap over */
  charge(feature: string, model: string, usage: Usage): void
  /** throws budget_exceeded when a cap is already reached (call before spending) */
  check(): void
  /** Reserve estimated tool spend before concurrent external calls. Release after settlement. */
  reserve(usd: number): () => void
  /** cost so far of this run */
  readonly spent: number
}

function totals(db: Db, timezone: string, now: number): { today: number; month: number } {
  const day = localDay(now, timezone)
  const today = db.one<{ c: number | null }>('SELECT SUM(cost_usd) AS c FROM usage WHERE day = ?', day)?.c ?? 0
  const month = db.one<{ c: number | null }>('SELECT SUM(cost_usd) AS c FROM usage WHERE day >= ? AND day <= ?', `${day.slice(0, 7)}-01`, day)?.c ?? 0
  return { today, month }
}

function overMessage(budget: BrainSettings['budget'], t: { today: number; month: number }, runSpent: number | undefined): string | undefined {
  if (t.today >= budget.dailyUsd) return `Daily AI budget reached ($${t.today.toFixed(2)} of $${budget.dailyUsd.toFixed(2)}). Raise it in Settings → Budget.`
  if (t.month >= budget.monthlyUsd) return `Monthly AI budget reached ($${t.month.toFixed(2)} of $${budget.monthlyUsd.toFixed(2)}).`
  if (runSpent !== undefined && runSpent >= budget.perTaskUsd) {
    return `This task hit its $${budget.perTaskUsd.toFixed(2)} cap ($${runSpent.toFixed(2)} spent). Raise the per-task budget to go further.`
  }
  return undefined
}

// Concurrent agents can start several calls before any one charge reaches SQLite.
const pendingTools = new WeakMap<Db, number>()

/**
 * One ledger per run (per-task cap applies) or for route-level background work (`runId` undefined → no per-task cap).
 * The usage row is always written before the cap check, so spend is never lost.
 */
export function createLedger(db: Db, settings: () => BrainSettings, runId: Id | undefined, now: () => number = Date.now): Ledger {
  let spent = 0
  let pending = 0
  const counted = new WeakSet<Usage>()
  return {
    get spent() {
      return spent
    },
    charge(feature, model, usage) {
      if (counted.has(usage)) return
      counted.add(usage)
      const s = settings()
      const at = now()
      const cost = Math.max(0, usage.costUsd || 0)
      db.run(
        `INSERT INTO usage (run_id, feature, model, input_tokens, output_tokens, reasoning_tokens, cached_tokens, cost_usd, day, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        runId ?? null,
        feature,
        model,
        usage.inputTokens || 0,
        usage.outputTokens || 0,
        usage.reasoningTokens || 0,
        usage.cachedTokens || 0,
        cost,
        localDay(at, s.timezone),
        at,
      )
      spent += cost
      if (runId) db.run('UPDATE runs SET cost_usd = cost_usd + ?, updated_at = ? WHERE id = ?', cost, at, runId)
      // Over the cap only counts when strictly above it after this call (the call itself already happened).
      const t = totals(db, s.timezone, at)
      const b = s.budget
      if (t.today > b.dailyUsd || t.month > b.monthlyUsd || (runId && spent > b.perTaskUsd)) {
        throw new BrainError('budget_exceeded', overMessage(b, t, runId ? spent : undefined) ?? 'Budget reached', false, 402)
      }
    },
    reserve(usd) {
      const s = settings()
      const t = totals(db, s.timezone, now())
      const all = pendingTools.get(db) ?? 0
      if (t.today + all + usd > s.budget.dailyUsd || t.month + all + usd > s.budget.monthlyUsd ||
          (runId && spent + pending + usd > s.budget.perTaskUsd)) {
        throw new BrainError('budget_exceeded', 'Not enough budget left for Exa.', false, 402)
      }
      pendingTools.set(db, all + usd)
      pending += usd
      let released = false
      return () => {
        if (released) return
        released = true
        pending -= usd
        pendingTools.set(db, Math.max(0, (pendingTools.get(db) ?? 0) - usd))
      }
    },
    check() {
      const s = settings()
      const msg = overMessage(s.budget, totals(db, s.timezone, now()), runId ? spent : undefined)
      if (msg) throw new BrainError('budget_exceeded', msg, false, 402)
    },
  }
}

/** Wraps a ModelClient so every call is budget-checked first and charged when its usage arrives. */
export function chargingClient(base: ModelClient, ledger: Ledger): ModelClient {
  const wrapped: ModelClient = {
    async *stream(req: ModelRequest): AsyncIterable<ModelChunk> {
      ledger.check()
      for await (const chunk of base.stream(req)) {
        yield chunk
        // Charged after the consumer saw the usage chunk, so a budget error surfaces once the data is delivered.
        if (chunk.type === 'usage') ledger.charge(req.feature, chunk.model, chunk.usage)
      }
    },
    async complete(req) {
      ledger.check()
      const res = await base.complete(req)
      ledger.charge(req.feature, res.model, res.usage)
      return res
    },
    json<T>(req: Parameters<ModelClient['json']>[0]): Promise<T> {
      // Reuses the repair logic over the charged complete(), so both attempts are counted.
      return jsonWithRepair<T>((r) => wrapped.complete(r), req)
    },
    embed: (texts) => base.embed(texts),
    catalog: () => base.catalog(),
    getModel: (id) => base.getModel(id),
  }
  return wrapped
}

export function usageSummary(db: Db, settings: BrainSettings, days: number, now = Date.now()): UsageSummary {
  const tz = settings.timezone
  const today = localDay(now, tz)
  const since = localDay(now - (Math.max(1, days) - 1) * 86_400_000, tz)
  const t = totals(db, tz, now)
  const byDay = db
    .all<{ day: string; usd: number; tokens: number }>(
      `SELECT day, SUM(cost_usd) AS usd, SUM(input_tokens + output_tokens) AS tokens FROM usage
       WHERE day >= ? AND day <= ? GROUP BY day ORDER BY day`,
      since,
      today,
    )
    .map((r) => ({ day: r.day, usd: roundUsd(r.usd), tokens: r.tokens }))
  const byModel = db
    .all<{ model: string; usd: number; tokens: number; calls: number }>(
      `SELECT model, SUM(cost_usd) AS usd, SUM(input_tokens + output_tokens) AS tokens, COUNT(*) AS calls FROM usage
       WHERE day >= ? GROUP BY model ORDER BY usd DESC`,
      since,
    )
    .map((r) => ({ ...r, usd: roundUsd(r.usd) }))
  const byFeature = db
    .all<{ feature: string; usd: number; calls: number }>(
      `SELECT feature, SUM(cost_usd) AS usd, COUNT(*) AS calls FROM usage WHERE day >= ? GROUP BY feature ORDER BY usd DESC`,
      since,
    )
    .map((r) => ({ ...r, usd: roundUsd(r.usd) }))
  return { todayUsd: roundUsd(t.today), monthUsd: roundUsd(t.month), byDay, byModel, byFeature, budget: settings.budget }
}
