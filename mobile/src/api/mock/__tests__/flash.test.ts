import { FLASH_LABEL, FLASH_MODEL } from '@/features/models/flash'
import { BrainClient } from '../../client'
import { seedAssistants, seedConversations } from '../data'
import { MockTransport } from '../mock-transport'

const now = Date.parse('2026-01-31T20:00:00Z')
const demo = () => new BrainClient(new MockTransport({ empty: true, speed: 0, now: () => now }))

describe('DeepSeek Flash demo', () => {
  it('uses one model across the catalog, routing, assistants and saved replies', async () => {
    const api = demo()
    expect(api.isMock).toBe(true)
    expect((await api.models()).models).toEqual([expect.objectContaining({ id: FLASH_MODEL, name: FLASH_LABEL })])
    const settings = await api.updateSettings({ helperModel: 'legacy', criticModel: 'legacy' })
    const { conversations, messages } = seedConversations(now)
    const ids = [
      ...Object.values(settings.routing), settings.helperModel, settings.criticModel,
      ...seedAssistants(now).map((a) => a.model),
      ...conversations.map((c) => c.model),
      ...messages.filter((m) => m.role === 'assistant').map((m) => m.model),
      ...messages.flatMap((m) => m.steps?.flatMap((s) => s.model ? [s.model] : []) ?? []),
    ]
    expect(new Set(ids)).toEqual(new Set([FLASH_MODEL]))
  })

  it.each(['research a topic', 'show a photo of a cabin'])('ignores stale model choices when asked to %s', async (text) => {
    const api = demo()
    const models = new Set<string | undefined>()
    for await (const { event } of api.chat({ text, options: { model: 'legacy', council: ['a', 'b'] } })) {
      if (event.type === 'route') models.add(event.model)
      if (event.type === 'step' && event.step.model) models.add(event.step.model)
      if (event.type === 'done') models.add(event.message.model)
    }
    expect(models).toEqual(new Set([FLASH_MODEL]))
  })

  it('reconciles both periods and starts the month on the local calendar date', async () => {
    const api = demo()
    const week = await api.usage(7)
    const month = await api.usage(30)
    expect(week.byDay).toHaveLength(7)
    expect(month.byDay).toHaveLength(30)
    expect(week.byDay).toEqual(month.byDay.slice(-7))
    expect(week.byDay[6]?.day).toBe('2026-02-01')
    for (const usage of [week, month]) {
      expect(usage.monthUsd).toBe(week.todayUsd)
      expect(usage.byModel).toHaveLength(1)
      const model = usage.byModel[0]!
      expect(model.model).toBe(FLASH_MODEL)
      expect(model.usd).toBeCloseTo(usage.byDay.reduce((t, d) => t + d.usd, 0), 8)
      expect(model.tokens).toBe(usage.byDay.reduce((t, d) => t + d.tokens, 0))
      expect(model.usd).toBeCloseTo(usage.byFeature.reduce((t, f) => t + f.usd, 0), 8)
      expect(model.calls).toBe(usage.byFeature.reduce((t, f) => t + f.calls, 0))
    }
  })
})
