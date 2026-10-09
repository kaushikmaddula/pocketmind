import { afterEach, describe, expect, it, vi } from 'vitest'
import { finalizeModel } from '../listing'
import { buildXaiImageBody, buildXaiResponsesBody, listXaiDrafts, validateXaiKey, xaiImagePrice, xaiPerMTok } from '../xai'
import { jsonResponse, mockFetch, model } from './helpers'

afterEach(() => {
  vi.unstubAllGlobals()
})

const languageModels = {
  models: [
    {
      id: 'grok-4.3',
      created: 1776556800,
      input_modalities: ['text', 'image'],
      output_modalities: ['text'],
      prompt_text_token_price: 12500,
      completion_text_token_price: 25000,
      aliases: ['grok-4.3-latest'],
      capabilities: { reasoning_effort: ['low', 'medium', 'high'], default_reasoning_effort: 'medium' },
    },
    {
      id: 'grok-4-1-fast-non-reasoning',
      created: 1763000000,
      input_modalities: ['text', 'image', 'file'],
      output_modalities: ['text'],
      prompt_text_token_price: 2000,
      completion_text_token_price: 5000,
      aliases: [],
    },
  ],
}

const imageModels = {
  models: [{ id: 'grok-imagine-image', created: 1769472000, image_price: 200000000, input_modalities: ['text'], output_modalities: ['image'] }],
}

const basicModels = {
  data: [
    { id: 'grok-4.3', context_length: 1000000, created: 1776556800 },
    { id: 'grok-4-1-fast-non-reasoning', context_length: 2000000, created: 1763000000 },
    { id: 'grok-imagine-image', image_price: 200000000 },
  ],
}

describe('xAI units', () => {
  it('converts cents per 100M tokens to USD per 1M tokens', () => {
    expect(xaiPerMTok(12500)).toBe(1.25)
    expect(xaiPerMTok(2000)).toBe(0.2)
  })

  it('converts image prices', () => {
    expect(xaiImagePrice({ image_price: 200000000 })).toBe(0.02)
    expect(xaiImagePrice({ image_price: 7 })).toBe(0.07)
    expect(
      xaiImagePrice({
        image_price: 1,
        pricing: [
          { quality: 'low', resolution: '1k', price_per_image: 100000000 },
          { quality: 'medium', resolution: '1k', price_per_image: 300000000 },
        ],
      }),
    ).toBe(0.03)
  })
})

describe('listXaiDrafts', () => {
  it('merges /language-models, /models and /image-generation-models', async () => {
    mockFetch((url) => {
      if (url.endsWith('/language-models')) return jsonResponse(languageModels)
      if (url.endsWith('/image-generation-models')) return jsonResponse(imageModels)
      return jsonResponse(basicModels)
    })
    const models = (await listXaiDrafts('xai-k')).map(finalizeModel)
    expect(models.map((m) => m.key)).toEqual(['xai:grok-4.3', 'xai:grok-4-1-fast-non-reasoning', 'xai:grok-imagine-image'])
    expect(models[0]).toMatchObject({
      name: 'Grok 4.3',
      inputModalities: ['text', 'image'],
      pricing: { inputPerMTok: 1.25, outputPerMTok: 2.5 },
      contextLength: 1000000,
      supportsReasoning: true,
      kind: 'chat',
    })
    expect(models[1]).toMatchObject({
      name: 'Grok 4.1 Fast Non-Reasoning',
      inputModalities: ['text', 'image'],
      supportsReasoning: false,
      contextLength: 2000000,
    })
    expect(models[2]).toMatchObject({ kind: 'image', outputModalities: ['image'], pricing: { perImage: 0.02 } })
  })

  it('falls back to /models when the rich endpoints fail', async () => {
    mockFetch((url) => (url.endsWith('/v1/models') ? jsonResponse(basicModels) : jsonResponse({ error: 'nope' }, 404)))
    const models = (await listXaiDrafts('xai-k')).map(finalizeModel)
    expect(models.map((m) => [m.id, m.kind])).toEqual([
      ['grok-4.3', 'chat'],
      ['grok-4-1-fast-non-reasoning', 'chat'],
      ['grok-imagine-image', 'image'],
    ])
    expect(models[0]?.contextLength).toBe(1000000)
  })

  it('surfaces an invalid key', async () => {
    mockFetch(() => jsonResponse({ code: 'Client specified an invalid argument', error: 'Incorrect API key provided: xa***cd.' }, 400))
    await expect(listXaiDrafts('xai-bad')).rejects.toMatchObject({ code: 'invalid_key', provider: 'xai' })
  })
})

describe('buildXaiResponsesBody', () => {
  it('requests effort and output cap, without tools when search is off', async () => {
    const m = model({ provider: 'xai', id: 'grok-4.3', supportsReasoning: true, supportsWebSearch: true })
    const body = await buildXaiResponsesBody({
      model: m,
      apiKey: 'k',
      reasoningEffort: 'medium',
      temperature: 0.2,
      maxOutputTokens: 1000,
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hi' },
      ],
    })
    expect(body).toEqual({
      model: 'grok-4.3',
      stream: true,
      store: false,
      reasoning: { effort: 'medium' },
      max_output_tokens: 1000,
      input: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hi' },
      ],
    })
  })

  it('sends temperature only to non-reasoning models', async () => {
    const m = model({ provider: 'xai', id: 'grok-4.20-0309-non-reasoning' })
    const body = await buildXaiResponsesBody({ model: m, apiKey: 'k', temperature: 0.2, reasoningEffort: 'high', messages: [{ role: 'user', content: 'hi' }] })
    expect(body).toMatchObject({ temperature: 0.2 })
    expect(body.reasoning).toBeUndefined()
  })

  it('builds the images body', () => {
    expect(buildXaiImageBody(model({ provider: 'xai', id: 'grok-imagine-image', kind: 'image' }), 'a fox')).toEqual({
      model: 'grok-imagine-image',
      prompt: 'a fox',
      n: 1,
      response_format: 'b64_json',
    })
  })
})

describe('validateXaiKey', () => {
  it('accepts an active key and rejects a blocked one', async () => {
    mockFetch(() => jsonResponse({ api_key_blocked: false, api_key_disabled: false, team_blocked: false }))
    expect(await validateXaiKey('xai-k')).toEqual({ ok: true })
    mockFetch(() => jsonResponse({ api_key_blocked: true, api_key_disabled: false, team_blocked: false }))
    expect(await validateXaiKey('xai-k')).toMatchObject({ ok: false, code: 'invalid_key' })
  })
})
