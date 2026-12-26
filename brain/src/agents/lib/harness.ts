/**
 * Late-bound link to the harness module. Briefings, reviews and Telegram turns want the same personal context a chat
 * turn gets (profile, memories, style) without reading harness tables. modules.ts imports this module, so the import
 * is dynamic to avoid a load-order cycle.
 */
import type { HarnessHooks, RunContext, TurnInput, TurnPlan } from '../../contracts'

let hooksOverride: HarnessHooks | undefined

export function setHarnessHooks(h: HarnessHooks | undefined): void {
  hooksOverride = h
}

export async function harnessHooks(): Promise<HarnessHooks> {
  if (hooksOverride) return hooksOverride
  const mod = await import('../../modules')
  return mod.harnessModule.hooks
}

/** Plans a synthetic turn to borrow the harness system messages; falls back to a minimal prompt. */
export async function ownerSystem(ctx: RunContext, purpose: string, model: string): Promise<TurnPlan['system']> {
  const input: TurnInput = {
    conversationId: '',
    history: [],
    userText: purpose,
    attachments: [],
    options: { model, effort: 'quick', webSearch: 'off', verify: false },
  }
  try {
    const plan = await (await harnessHooks()).planTurn(input, ctx)
    if (plan.system.length) return plan.system
  } catch (err) {
    console.warn('harness planTurn failed for', purpose, err instanceof Error ? err.message : err)
  }
  const s = ctx.settings()
  return [{ role: 'system', content: `You are PocketMind, ${s.ownerName ? `${s.ownerName}'s` : 'the owner\'s'} personal AI. Time zone ${s.timezone}.` }]
}
