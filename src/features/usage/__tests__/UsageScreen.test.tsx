import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { db } from '@/lib/db'
import type { Message, ModelInfo } from '@/lib/types'
import { UsageScreen } from '../UsageScreen'

const model: ModelInfo = {
  key: 'openai:gpt-5',
  provider: 'openai',
  id: 'gpt-5',
  name: 'GPT-5',
  inputModalities: ['text'],
  outputModalities: ['text'],
  supportsReasoning: true,
  supportsTools: true,
  kind: 'chat',
}

const reply = (id: string, modelKey: string, costUsd: number, createdAt = Date.now()): Message => ({
  id,
  conversationId: 'c1',
  role: 'assistant',
  content: 'hi',
  modelKey,
  status: 'done',
  usage: { inputTokens: 1200, outputTokens: 300, costUsd },
  createdAt,
})

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})
afterEach(cleanup)

describe('UsageScreen', () => {
  it('shows an empty state', async () => {
    render(<UsageScreen />)
    expect(await screen.findByText('No usage yet')).toBeTruthy()
  })

  it('summarises spend by model and provider', async () => {
    await db.models.put(model)
    await db.messages.bulkPut([
      reply('a', 'openai:gpt-5', 0.25),
      reply('b', 'xai:grok-4', 0.75),
      { ...reply('u', 'openai:gpt-5', 9), role: 'user' },
      reply('old', 'openai:gpt-5', 4, Date.now() - 60 * 86_400_000),
    ])
    render(<UsageScreen />)

    expect(await screen.findByText('GPT-5')).toBeTruthy()
    expect(screen.getByText('grok-4')).toBeTruthy()
    expect(screen.getByText('xAI (Grok)')).toBeTruthy()
    expect(screen.getByText('$1.00')).toBeTruthy()
    expect(screen.getByText('2.4k')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Daily cost' })).toBeTruthy()

    const today = screen.getAllByRole('button', { pressed: false }).at(-1)!
    fireEvent.click(today)
    expect(today.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    expect(await screen.findByText('$5.00')).toBeTruthy()
  })
})
