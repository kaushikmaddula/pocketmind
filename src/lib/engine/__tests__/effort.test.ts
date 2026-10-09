import { describe, expect, it } from 'vitest'
import type { ModelInfo } from '@/lib/types'
import { idleTimeoutFor, isComplexPrompt, isReasoningOnly, resolveEffort } from '../effort'

type EffortModel = Pick<ModelInfo, 'provider' | 'supportsReasoning' | 'reasoningEfforts'>
const reasoning: EffortModel = { provider: 'openrouter', supportsReasoning: true }
const plain: EffortModel = { provider: 'openrouter', supportsReasoning: false }
const ask = (text: string) => ({ text })

describe('isComplexPrompt', () => {
  it('treats short plain questions as simple', () => {
    for (const q of ['hi', 'What is the capital of France?', 'Translate "good morning" to Hindi', 'thanks!', 'Who wrote Dune?']) {
      expect(isComplexPrompt(q), q).toBe(false)
    }
  })

  it('flags long, code, math and "work it out" prompts', () => {
    expect(isComplexPrompt('x'.repeat(301))).toBe(true)
    expect(isComplexPrompt('Why does this fail?\n```ts\nconst a: number = "1"\n```')).toBe(true)
    expect(isComplexPrompt('Solve x^2 - 5x + 6 = 0')).toBe(true)
    expect(isComplexPrompt('What is \\frac{1}{2} of 10?')).toBe(true)
    for (const q of ['Explain it step by step', 'Analyze my budget', 'Plan a 3 day trip', 'Compare iPhone and Pixel', 'Prove that √2 is irrational', 'Debug my script', 'Design a schema for invoices']) {
      expect(isComplexPrompt(q), q).toBe(true)
    }
    expect(isComplexPrompt(Array.from({ length: 10 }, (_, i) => `line ${i}`).join('\n'))).toBe(true)
  })

  it('does not trip on words that merely contain a keyword', () => {
    expect(isComplexPrompt('Which plant likes shade?')).toBe(false)
    expect(isComplexPrompt('Name a planet')).toBe(false)
  })

  it('treats a PDF as real work but not a photo', () => {
    expect(isComplexPrompt('What is this?', [{ kind: 'file', mimeType: 'application/pdf' }])).toBe(true)
    expect(isComplexPrompt('What is this?', [{ kind: 'image', mimeType: 'image/jpeg' }])).toBe(false)
  })
})

describe('resolveEffort', () => {
  it('Auto picks low for simple prompts and medium otherwise, never high', () => {
    expect(resolveEffort(reasoning, undefined, ask('Hi there'))).toBe('low')
    expect(resolveEffort(reasoning, 'default', ask('Hi there'))).toBe('low')
    expect(resolveEffort(reasoning, 'default', ask('Compare Postgres and SQLite for a phone app'))).toBe('medium')
    expect(resolveEffort(reasoning, 'default', ask('x'.repeat(5000)))).toBe('medium')
  })

  it('honours an explicit choice the model accepts', () => {
    expect(resolveEffort(reasoning, 'high', ask('Hi'))).toBe('high')
    expect(resolveEffort(reasoning, 'low', ask('x'.repeat(5000)))).toBe('low')
    expect(resolveEffort({ ...reasoning, reasoningEfforts: ['medium', 'high'] }, 'low', ask('Hi'))).toBeUndefined()
  })

  it('fits Auto to the accepted levels without escalating to high', () => {
    expect(resolveEffort({ ...reasoning, reasoningEfforts: ['medium', 'high'] }, 'default', ask('Hi'))).toBe('medium')
    expect(resolveEffort({ ...reasoning, reasoningEfforts: ['low', 'high'] }, 'default', ask('Analyze this'))).toBe('low')
    expect(resolveEffort({ ...reasoning, reasoningEfforts: ['high'] }, 'default', ask('Hi'))).toBeUndefined()
  })

  it('sends nothing for non-reasoning models, or xAI models with unknown levels', () => {
    expect(resolveEffort(plain, 'high', ask('Hi'))).toBeUndefined()
    expect(resolveEffort({ provider: 'xai', supportsReasoning: true }, 'default', ask('Hi'))).toBeUndefined()
    expect(resolveEffort({ provider: 'xai', supportsReasoning: true, reasoningEfforts: ['low', 'high'] }, 'default', ask('Hi'))).toBe('low')
  })
})

describe('idle timeout', () => {
  const chat = { id: 'openai/gpt-4o-mini', kind: 'chat' as const, outputModalities: ['text' as const], supportsReasoning: false }

  it('is 45 s normally, 90 s for heavier reasoning, 180 s for image models', () => {
    expect(idleTimeoutFor(chat, undefined)).toBe(45_000)
    expect(idleTimeoutFor({ ...chat, id: 'anthropic/claude-sonnet-4.5', supportsReasoning: true }, 'low')).toBe(45_000)
    expect(idleTimeoutFor({ ...chat, id: 'anthropic/claude-sonnet-4.5', supportsReasoning: true }, 'medium')).toBe(90_000)
    expect(idleTimeoutFor({ ...chat, id: 'openai/o3', supportsReasoning: true }, 'low')).toBe(90_000)
    expect(idleTimeoutFor({ ...chat, kind: 'image' }, undefined)).toBe(180_000)
    expect(idleTimeoutFor({ ...chat, outputModalities: ['image', 'text'] }, undefined)).toBe(180_000)
  })

  it('recognizes always-thinking models', () => {
    const r = (id: string) => isReasoningOnly({ id, supportsReasoning: true })
    expect(r('openai/o4-mini')).toBe(true)
    expect(r('gpt-5')).toBe(true)
    expect(r('deepseek/deepseek-r1')).toBe(true)
    expect(r('grok-4-fast-reasoning')).toBe(true)
    expect(r('qwen/qwen3-235b-a22b-thinking-2507')).toBe(true)
    expect(r('gpt-5-chat-latest')).toBe(false)
    expect(r('grok-4-fast-non-reasoning')).toBe(false)
    expect(r('anthropic/claude-sonnet-4.5')).toBe(false)
    expect(isReasoningOnly({ id: 'openai/o3', supportsReasoning: false })).toBe(false)
  })
})
