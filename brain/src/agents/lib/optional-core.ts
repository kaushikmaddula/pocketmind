/**
 * Core functions this module would like but that core/api.ts doesn't promise yet (requested from the controller):
 *   listApprovals(db, { status }) → Approval[]          (briefing: "waiting for your approval")
 *   getUsageSummary(db, days)     → UsageSummary-like   (weekly review: AI spend)
 * Looked up at runtime so the module works before and after core adds them.
 */
import * as core from '../../core/api'

export function optionalCore<F extends (...args: never[]) => unknown>(name: string): F | undefined {
  try {
    const fn: unknown = Reflect.get(core, name)
    return typeof fn === 'function' ? (fn as F) : undefined
  } catch {
    // test mocks throw on unknown exports
    return undefined
  }
}
