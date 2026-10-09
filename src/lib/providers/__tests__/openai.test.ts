import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '@/lib/types'
import { finalizeModel } from '../listing'
import {
  buildOpenAIImageBody,
  buildOpenAIResponsesBody,
  classifyOpenAIModel,
  hideSnapshots,
  isSummaryRejection,
  listOpenAIDrafts,
} from '../openai'
import { jsonResponse, mockFetch, model } from './helpers'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('classifyOpenAIModel', () => {
  it('keeps chat models', () => {
    for (const id of ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1-nano', 'gpt-5', 'gpt-5.2-pro', 'chatgpt-4o-latest', 'o1', 'o3-mini', 'o4-mini', 'gpt-5-codex']) {
      expect(classifyOpenAIModel(id), id).toBe('chat')
    }
  })

  it('classifies image generation models', () => {
    for (const id of ['gpt-image-1', 'gpt-image-2.5-flare', 'dall-e-3', 'chatgpt-image-latest']) {
      expect(classifyOpenAIModel(id), id).toBe('image')
    }
  })

  it('hides non-chat models', () => {
    for (const id of [
      'text-embedding-3-small',
      'gpt-4o-mini-tts',
      'whisper-1',
      'gpt-4o-transcribe',
      'gpt-4o-audio-preview',
      'gpt-realtime',
      'omni-moderation-latest',
      'gpt-4o-search-preview',
      'gpt-3.5-turbo-instruct',
      'davinci-002',
      'babbage-002',
      'computer-use-preview',
      'o3-deep-research',
      'sora-2',
      'tts-1',
    ]) {
      expect(classifyOpenAIModel(id), id).toBeUndefined()
    }
  })
})

describe('hideSnapshots', () => {
  it('drops dated snapshots only when the alias exists', () => {
    expect(
      hideSnapshots(['gpt-4o', 'gpt-4o-2024-08-06', 'gpt-4-0613', 'gpt-4', 'gpt-3.5-turbo-0125', 'gpt-3.5-turbo', 'o1-2024-12-17', 'gpt-4.1-mini']),
    ).toEqual(['gpt-4o', 'gpt-4', 'gpt-3.5-turbo', 'o1-2024-12-17', 'gpt-4.1-mini'])
  })
})

describe('listOpenAIDrafts + finalize', () => {
  it('lists, classifies and applies heuristics', async () => {
    const calls = mockFetch(() =>
      jsonResponse({
        object: 'list',
        data: [
          { id: 'gpt-4o', created: 1715367049 },
          { id: 'gpt-4o-2024-08-06', created: 1722814719 },
          { id: 'text-embedding-3-large', created: 1 },
          { id: 'o3-mini', created: 2 },
          { id: 'gpt-image-1', created: 3 },
        ],
      }),
    )
    const drafts = await listOpenAIDrafts('sk-test')
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/models')
    expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
    const models = drafts.map(finalizeModel)
    expect(models.map((m) => m.key)).toEqual(['openai:gpt-4o', 'openai:o3-mini', 'openai:gpt-image-1'])
    expect(models[0]).toMatchObject({
      name: 'GPT-4o',
      inputModalities: ['text', 'image', 'file'],
      outputModalities: ['text'],
      supportsReasoning: false,
      kind: 'chat',
      createdAt: 1715367049,
    })
    expect(models[1]).toMatchObject({ inputModalities: ['text'], supportsReasoning: true })
    expect(models[2]).toMatchObject({ kind: 'image', inputModalities: ['text'], outputModalities: ['image'], supportsReasoning: false })
  })
})

describe('buildOpenAIResponsesBody', () => {
  const pdf: Attachment = {
    id: 'p',
    kind: 'file',
    name: 'doc.pdf',
    mimeType: 'application/pdf',
    size: 4,
    blob: new Blob(['%PDF'], { type: 'application/pdf' }),
  }
  const img: Attachment = {
    id: 'i',
    kind: 'image',
    name: 'a.png',
    mimeType: 'image/png',
    size: 3,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
  }

  it('maps the first system message → instructions, later ones → developer items, user parts and assistant history', async () => {
    const m = model({ provider: 'openai', id: 'gpt-4.1', inputModalities: ['text', 'image', 'file'] })
    const body = await buildOpenAIResponsesBody({
      model: m,
      apiKey: 'k',
      temperature: 0.3,
      maxOutputTokens: 8,
      messages: [
        { role: 'system', content: 'You are terse.' },
        { role: 'system', content: 'Memory: likes tea.' },
        { role: 'user', content: 'Read these', attachments: [img, pdf] },
        { role: 'assistant', content: 'Done.' },
        { role: 'user', content: 'Thanks' },
      ],
    })
    expect(body).toEqual({
      model: 'gpt-4.1',
      stream: true,
      store: false,
      instructions: 'You are terse.',
      temperature: 0.3,
      max_output_tokens: 16,
      input: [
        { role: 'developer', content: [{ type: 'input_text', text: 'Memory: likes tea.' }] },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'Read these' },
            { type: 'input_image', image_url: 'data:image/png;base64,AQID' },
            { type: 'input_file', filename: 'doc.pdf', file_data: 'data:application/pdf;base64,JVBERg==' },
          ],
        },
        { role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] },
        { role: 'user', content: [{ type: 'input_text', text: 'Thanks' }] },
      ],
    })
  })

  it('requests reasoning effort + summaries for reasoning models, without temperature', async () => {
    const m = model({ provider: 'openai', id: 'o4-mini', supportsReasoning: true })
    const base = { model: m, apiKey: 'k', temperature: 1, messages: [{ role: 'user' as const, content: 'q' }] }
    const body = await buildOpenAIResponsesBody({ ...base, reasoningEffort: 'low' })
    expect(body.reasoning).toEqual({ effort: 'low', summary: 'auto' })
    expect(body.temperature).toBeUndefined()
    expect((await buildOpenAIResponsesBody({ ...base, reasoningEffort: 'default' })).reasoning).toEqual({ summary: 'auto' })
    expect((await buildOpenAIResponsesBody({ ...base, reasoningEffort: 'high' }, { summary: false })).reasoning).toEqual({
      effort: 'high',
    })
  })

  it('detects summary rejections', () => {
    expect(isSummaryRejection(400, { param: 'reasoning.summary', message: 'x' })).toBe(true)
    expect(
      isSummaryRejection(400, {
        message: 'Your organization must be verified to generate reasoning summaries. Please go to settings.',
      }),
    ).toBe(true)
    expect(isSummaryRejection(400, { message: 'Unsupported parameter: temperature' })).toBe(false)
    expect(isSummaryRejection(401, { param: 'reasoning.summary' })).toBe(false)
  })
})

describe('buildOpenAIImageBody', () => {
  it('asks DALL·E for base64 and leaves gpt-image defaults', () => {
    expect(buildOpenAIImageBody(model({ provider: 'openai', id: 'dall-e-3', kind: 'image' }), 'cat')).toEqual({
      model: 'dall-e-3',
      prompt: 'cat',
      n: 1,
      response_format: 'b64_json',
    })
    expect(buildOpenAIImageBody(model({ provider: 'openai', id: 'gpt-image-1', kind: 'image' }), 'cat')).toEqual({
      model: 'gpt-image-1',
      prompt: 'cat',
      n: 1,
    })
  })
})
