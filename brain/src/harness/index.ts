/**
 * The harness module: what context the model gets (profile, memories, style card, prompt v2), which model answers
 * (router), and how answers are checked and improve over time (verifier, memory learning, curator, style learning).
 */
import type { HarnessModule } from '../contracts'
import { summarize } from './compaction'
import { warn } from './helper'
import { importV1Memories } from './import'
import { runCurator } from './memory/curate'
import { learnAndNotify } from './memory/extract'
import { MEMORY_MIGRATIONS, PROJECT_MEMORY_MIGRATIONS } from './memory/store'
import { planTurn } from './plan'
import { CURATE_EVERY, ensureTimers, harnessRoutes, STYLE_EVERY } from './routes'
import { HARNESS_DEFAULT_SETTINGS } from './settings'
import { FEEDBACK_MIGRATIONS, learnStyle, refreshStyle } from './style'
import { titleIfNeeded } from './title'
import { harnessTools } from './tools'
import { verifyDraft } from './verify'

export const harness: HarnessModule = {
  name: 'harness',
  migrations: [...MEMORY_MIGRATIONS, ...FEEDBACK_MIGRATIONS, ...PROJECT_MEMORY_MIGRATIONS],
  routes: harnessRoutes,
  tools: () => harnessTools(),
  defaultSettings: HARNESS_DEFAULT_SETTINGS,

  async onTimer(key, ctx) {
    // re-arm first so a failing run doesn't stop the schedule
    const now = ctx.now().getTime()
    if (key === 'curate') {
      ctx.timers.set('harness:curate', now + CURATE_EVERY)
      await runCurator(ctx)
    } else if (key === 'style-refresh') {
      ctx.timers.set('harness:style-refresh', now + STYLE_EVERY)
      await refreshStyle(ctx)
    }
  },

  async onImport(backup, ctx) {
    ensureTimers(ctx)
    return importV1Memories(backup, ctx)
  },

  async onFeedback(message, feedback, ctx) {
    ensureTimers(ctx)
    await learnStyle(ctx, message, feedback)
  },

  hooks: {
    planTurn,
    verify: verifyDraft,
    async afterTurn(result, ctx) {
      if (ctx.incognito) return
      try {
        await Promise.all([
          learnAndNotify(result, ctx),
          titleIfNeeded(ctx, result.conversationId, result.userMessage.text, result.assistantMessage.text),
        ])
      } catch (err) {
        warn('afterTurn', err)
      }
    },
    summarize: (messages, ctx) => summarize(messages, ctx),
  },
}
