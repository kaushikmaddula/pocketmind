/**
 * The single `Brain` Durable Object (SQLite). Migrates on start, recovers runs cut off by a restart, routes every
 * request (core + module routes) and dispatches the multiplexed alarm to module timers.
 */
import { schedulePrune } from './diagnostic-log'
import { DurableObject } from 'cloudflare:workers'
import type { Env } from '../contracts'
import { agentsModule, harnessModule, modules } from '../modules'
import { recoverInterruptedRuns } from './chat'
import { BrainCore, type CoreDeps } from './core'
import { Router } from './router'
import { coreRoutes } from './routes'

/** Tests swap in fake modules / a fake model client before the DO is first touched. */
let depsOverride: Partial<CoreDeps> | undefined
export function overrideBrainDeps(deps: Partial<CoreDeps> | undefined): void {
  depsOverride = deps
}

export class Brain extends DurableObject<Env> {
  readonly core: BrainCore
  private readonly router: Router

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.core = new BrainCore(ctx, env, { modules, harness: harnessModule, agents: agentsModule, ...depsOverride })
    this.router = new Router([...coreRoutes(this.core), ...this.core.modules.flatMap((m) => m.routes)])
    ctx.blockConcurrencyWhile(async () => {
      this.core.migrate()
      schedulePrune(this.core.db, this.core.timers)
      const recovered = recoverInterruptedRuns(this.core)
      if (recovered) console.warn(`recovered ${recovered} interrupted run(s)`)
    })
  }

  async fetch(request: Request): Promise<Response> {
    return this.router.handle(request, this.core.routeContext())
  }

  async alarm(): Promise<void> {
    await this.core.timers.fire(this.core.modules, this.core.routeContext(), async (key) => {
      if (key === 'diagnostic-prune') schedulePrune(this.core.db, this.core.timers)
    })
  }
}
