/**
 * STUB (brain-harness agent replaces this). Minimal working behaviour so core can run end to end:
 * route to settings.routing.chat, plain system prompt, no tools, no verification.
 */
import type { HarnessModule } from '../contracts'

export const harness: HarnessModule = {
  name: 'harness',
  migrations: [],
  routes: [],
  hooks: {
    async planTurn(_input, ctx) {
      const s = ctx.settings()
      return {
        model: s.routing.chat,
        fallbacks: [],
        effort: 'balanced',
        system: [{ role: 'system', content: `You are PocketMind, a personal AI. Today is ${ctx.now().toDateString()}.` }],
        tools: [],
        verify: false,
        reason: 'stub harness',
        taskType: 'chat',
      }
    },
    async verify() {
      return { ok: true, issues: [] }
    },
    async afterTurn() {},
    async summarize(messages) {
      return messages.map((m) => `${m.role}: ${m.text.slice(0, 200)}`).join('\n')
    },
  },
}
