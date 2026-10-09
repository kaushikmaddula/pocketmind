import { describe, expect, it } from 'vitest'
import type { ModelInfo, ProviderId } from '@/lib/types'
import { pickDefaultModel } from '../defaults'

function m(provider: ProviderId, id: string, extra: Partial<ModelInfo> = {}): ModelInfo {
  return {
    key: `${provider}:${id}`,
    provider,
    id,
    name: id,
    inputModalities: ['text'],
    outputModalities: ['text'],
    supportsReasoning: false,
    supportsTools: true,
    kind: 'chat',
    ...extra,
  }
}

const pick = (models: ModelInfo[]) => pickDefaultModel(models)?.id

describe('pickDefaultModel', () => {
  it('prefers Claude Sonnet on OpenRouter, newest first', () => {
    expect(
      pick([
        m('openrouter', 'anthropic/claude-3.7-sonnet', { createdAt: 100 }),
        m('openrouter', 'anthropic/claude-sonnet-4.5', { createdAt: 300 }),
        m('openrouter', 'anthropic/claude-sonnet-4.5:thinking', { createdAt: 400 }),
        m('openrouter', 'anthropic/claude-opus-4.1', { createdAt: 350 }),
        m('openrouter', 'openai/gpt-5', { createdAt: 320 }),
        m('openrouter', 'google/gemini-2.5-pro', { createdAt: 310 }),
      ]),
    ).toBe('anthropic/claude-sonnet-4.5')
  })

  it('picks full GPT-5 over mini/nano/pro/codex variants and dated snapshots', () => {
    expect(
      pick([
        m('openai', 'gpt-4o'),
        m('openai', 'gpt-5-mini'),
        m('openai', 'gpt-5-nano'),
        m('openai', 'gpt-5-pro'),
        m('openai', 'gpt-5-codex'),
        m('openai', 'gpt-5-2025-08-07'),
        m('openai', 'gpt-5'),
        m('openai', 'gpt-image-1', { kind: 'image', outputModalities: ['image'] }),
      ]),
    ).toBe('gpt-5')
  })

  it('picks Grok 4 for xAI-only users, even as a dated id', () => {
    expect(pick([m('xai', 'grok-3-mini'), m('xai', 'grok-4-0709'), m('xai', 'grok-code-fast-1')])).toBe('grok-4-0709')
  })

  it('prefers a stable Gemini Pro over a preview', () => {
    expect(pick([m('openrouter', 'google/gemini-3-pro-preview', { createdAt: 9 }), m('openrouter', 'google/gemini-2.5-pro', { createdAt: 5 })])).toBe(
      'google/gemini-2.5-pro',
    )
  })

  it('falls back to the first text chat model', () => {
    expect(
      pick([
        m('openai', 'dall-e-3', { kind: 'image', outputModalities: ['image'] }),
        m('openai', 'gpt-4.1-mini'),
        m('openai', 'gpt-4o'),
      ]),
    ).toBe('gpt-4.1-mini')
  })

  it('returns undefined for an empty catalog', () => {
    expect(pickDefaultModel([])).toBeUndefined()
  })
})
