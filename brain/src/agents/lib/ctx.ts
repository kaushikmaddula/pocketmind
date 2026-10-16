/** RunContext helpers: scoped overrides, usage maths, budget metering for subagents. */
import { BrainError, type ModelClient, type ModelChunk, type ModelRequest, type ModelResult, type RunContext, type Usage } from '../../contracts'

/**
 * A view of `ctx` with some members replaced. Uses a Proxy (not a spread) because core's RunContext may be a class
 * whose methods live on the prototype or use private fields; every forwarded method stays bound to the original.
 */
export function withOverrides<T extends object>(base: T, overrides: Partial<T>): T {
  return new Proxy(base, {
    get(target, prop) {
      if (Object.prototype.hasOwnProperty.call(overrides, prop)) return (overrides as Record<PropertyKey, unknown>)[prop]
      const value = Reflect.get(target, prop, target) as unknown
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
    },
  })
}

export const emptyUsage = (): Usage => ({ inputTokens: 0, outputTokens: 0, costUsd: 0 })

export function addUsage(a: Usage, b: Usage | undefined): Usage {
  if (!b) return a
  return {
    inputTokens: a.inputTokens + (b.inputTokens || 0),
    outputTokens: a.outputTokens + (b.outputTokens || 0),
    reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0) || undefined,
    cachedTokens: (a.cachedTokens ?? 0) + (b.cachedTokens ?? 0) || undefined,
    costUsd: a.costUsd + (b.costUsd || 0),
  }
}

export function sumUsage(list: (Usage | undefined)[]): Usage {
  return list.reduce<Usage>((acc, u) => addUsage(acc, u), emptyUsage())
}

/**
 * Records a direct model call (one we made with ctx.models, not through runAgentLoop) against the budget.
 * Never lets a budget error from bookkeeping hide the answer we already have; the next call will be refused instead.
 */
export function charge(ctx: RunContext, feature: string, result: Pick<ModelResult, 'model' | 'usage'>): void {
  try {
    ctx.chargeUsage(feature, result.model, result.usage)
  } catch (err) {
    if (err instanceof BrainError && err.code === 'budget_exceeded') return
    console.warn('chargeUsage failed', err instanceof Error ? err.message : err)
  }
}

/** Tracks spend for one subagent and aborts it when the cap is crossed. */
export class CostMeter {
  spent = 0
  constructor(
    readonly capUsd: number,
    private readonly onExceeded: () => void,
  ) {}
  add(usd: number | undefined): void {
    this.spent += usd || 0
    if (this.exceeded) this.onExceeded()
  }
  get exceeded(): boolean {
    return this.capUsd > 0 && this.spent > this.capUsd
  }
  guard(): void {
    if (this.exceeded) throw new BrainError('budget_exceeded', `Subagent budget of $${this.capUsd.toFixed(2)} reached`)
  }
}

/** Wraps a ModelClient so every call is metered (stream usage chunks and complete/json results). */
export function meteredModels(models: ModelClient, meter: CostMeter): ModelClient {
  const metered: Partial<ModelClient> = {
    async *stream(req: ModelRequest): AsyncIterable<ModelChunk> {
      meter.guard()
      for await (const chunk of models.stream(req)) {
        if (chunk.type === 'usage') meter.add(chunk.usage.costUsd)
        yield chunk
      }
    },
    async complete(req: ModelRequest): Promise<ModelResult> {
      meter.guard()
      const r = await models.complete(req)
      meter.add(r.usage.costUsd)
      return r
    },
  }
  return withOverrides(models, metered)
}

export function isAbort(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true
  if (err instanceof BrainError) return err.code === 'cancelled'
  return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Cuts text for step details / previews without breaking mid-word when possible. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${space > max * 0.7 ? cut.slice(0, space) : cut}…`
}

/** Runs async jobs with a concurrency limit, keeping input order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      try {
        out[i] = { status: 'fulfilled', value: await fn(items[i] as T, i) }
      } catch (reason) {
        out[i] = { status: 'rejected', reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}
