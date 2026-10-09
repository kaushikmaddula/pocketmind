// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import type { ModelInfo } from '@/lib/types'

const catalog = vi.hoisted(() => ({
  refreshCatalog: vi.fn<(keys: unknown) => Promise<ModelInfo[]>>(),
  pickHelperModel: vi.fn<(models: ModelInfo[]) => ModelInfo | undefined>(),
}))
vi.mock('@/lib/catalog', () => catalog)

const { finishOnboarding } = await import('../finishOnboarding')

function m(id: string): ModelInfo {
  return {
    key: `openai:${id}`,
    provider: 'openai',
    id,
    name: id,
    inputModalities: ['text'],
    outputModalities: ['text'],
    supportsReasoning: false,
    supportsTools: true,
    kind: 'chat',
  }
}

describe('finishOnboarding', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
    catalog.refreshCatalog.mockReset()
    catalog.pickHelperModel.mockReset()
  })

  it('saves keys, picks default + helper models and marks onboarded', async () => {
    const models = [m('gpt-4o'), m('gpt-5-nano'), m('gpt-5')]
    catalog.refreshCatalog.mockResolvedValue(models)
    catalog.pickHelperModel.mockReturnValue(models[1])

    const result = await finishOnboarding({ openai: ' sk-test ' })
    expect(result).toEqual({ modelCount: 3, catalogFailed: false })
    expect(catalog.refreshCatalog).toHaveBeenCalledWith({ openai: ' sk-test ' })

    const s = await getSettings()
    expect(s.keys).toEqual({ openai: 'sk-test' })
    expect(s.defaultModelKey).toBe('openai:gpt-5')
    expect(s.helperModelKey).toBe('openai:gpt-5-nano')
    expect(s.onboarded).toBe(true)
  })

  it('still finishes when the catalog fails to load', async () => {
    catalog.refreshCatalog.mockRejectedValue(new Error('offline'))
    catalog.pickHelperModel.mockReturnValue(undefined)

    const result = await finishOnboarding({ openai: 'sk-test' })
    expect(result.catalogFailed).toBe(true)
    const s = await getSettings()
    expect(s.onboarded).toBe(true)
    expect(s.keys.openai).toBe('sk-test')
    expect(s.defaultModelKey).toBeUndefined()
  })
})
