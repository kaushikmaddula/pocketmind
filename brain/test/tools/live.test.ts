/**
 * LIVE tests — real network, real OpenRouter (cheap models). Skipped unless LIVE_TOOLS=1.
 *   LIVE_TOOLS=1 npx vitest run test/tools/live.test.ts   (key from OPENROUTER_API_KEY or the macOS Keychain)
 * Embeddings use the hashing fake here (Workers AI only exists inside workerd; the live worker covers bge-m3).
 */
import { describe, expect, it, vi } from 'vitest'
import type { ModelRequest, ModelResult } from '../../src/contracts'
import { runCode } from '../../src/tools/code/run-code'
import { convertCurrency } from '../../src/tools/currency'
import { generateImage } from '../../src/tools/generate-image'
import { getTime } from '../../src/tools/time'
import { describeImage } from '../../src/tools/util/extract'
import { toBase64 } from '../../src/tools/util/text'
import { weather } from '../../src/tools/weather'
import { webFetch } from '../../src/tools/web-fetch'
import { ddgSearch, sonarSearch, webSearch } from '../../src/tools/web-search'
import { fakeCtx, fakeModels, nodeImport, type FakeCtx } from './helpers'

vi.mock('../../src/core/api', async (orig) => ({
  ...(await orig<typeof import('../../src/core/api')>()),
  saveAttachment: async (ctx: FakeCtx, bytes: Uint8Array, mime: string, name: string) => {
    const { id, size } = await ctx.files.put(bytes.slice().buffer as ArrayBuffer, { mime, name })
    return { id, kind: 'image', name, mime, size, url: `/v1/attachments/${id}` }
  },
}))

const { execFileSync } = await nodeImport('child_process')
const { writeFileSync } = await nodeImport('fs')

const LIVE = process.env.LIVE_TOOLS === '1'
/** env var, else the owner's macOS Keychain entry (never printed) */
const KEY =
  process.env.OPENROUTER_API_KEY ||
  (LIVE ? execFileSync('security', ['find-generic-password', '-s', 'codex-openrouter-api-key', '-w']).toString().trim() : '')

/** Minimal real ModelClient.complete over OpenRouter (what core's client will do), for tools that call ctx.models. */
function liveCtx(): FakeCtx {
  const models = fakeModels()
  models.complete = async (req: ModelRequest): Promise<ModelResult> => {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: req.model, messages: req.messages, max_tokens: req.maxTokens, temperature: req.temperature, usage: { include: true } }),
    })
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { cost?: number }; error?: { message: string } }
    if (!res.ok) throw new Error(j.error?.message ?? `HTTP ${res.status}`)
    log('model', `${req.feature} ${req.model} cost=$${j.usage?.cost}`)
    return { text: j.choices?.[0]?.message?.content ?? '', toolCalls: [], citations: [], images: [], usage: { inputTokens: 0, outputTokens: 0, costUsd: j.usage?.cost ?? 0 }, model: req.model, finishReason: 'stop' }
  }
  const ctx = fakeCtx({ models, now: () => new Date() })
  ctx.env.OPENROUTER_API_KEY = KEY
  return ctx
}

const out: string[] = []
function log(label: string, text: string) {
  const line = `\n===== ${label} =====\n${text}`
  out.push(line)
  console.log(line)
  writeFileSync('/tmp/pm-tools-live.log', out.join('\n'))
}

describe.skipIf(!LIVE)('LIVE tools', () => {
  it('web_search (Exa via OpenRouter) — current news', async () => {
    const ctx = liveCtx()
    const res = await webSearch.run({ query: 'India vs West Indies T20I Bengaluru', recency: 'week', count: 5 }, ctx)
    log('web_search', `${res.content.slice(0, 2500)}\ncharges=${JSON.stringify(ctx.charges)}`)
    expect(res.isError).toBeFalsy()
    expect(res.citations?.length).toBeGreaterThan(2)
  }, 60_000)

  it.skipIf(!process.env.LIVE_QUERY)('web_search for LIVE_QUERY (debugging aid)', async () => {
    const res = await webSearch.run({ query: process.env.LIVE_QUERY ?? '' }, liveCtx())
    log('web_search LIVE_QUERY', res.content)
  }, 60_000)

  it('DuckDuckGo fallback engine (free; bot-blocks unpredictably, so report-only)', async () => {
    try {
      const hits = await ddgSearch('iPhone 17 price India', { count: 5, recency: 'month', region: 'in' })
      log('ddg', hits.slice(0, 5).map((h) => `${h.title} | ${h.url} | ${h.snippet.slice(0, 100)}`).join('\n'))
    } catch (e) {
      log('ddg', `blocked: ${(e as Error).message}`)
    }
  }, 30_000)

  it('Perplexity Sonar fallback engine', async () => {
    const ctx = liveCtx()
    const hits = await sonarSearch(ctx, 'iPhone 17 price India', { count: 5, recency: 'any', region: 'in' })
    log('sonar', `${hits.map((h) => `${h.title} | ${h.url} | ${h.snippet.slice(0, 120)}`).join('\n')}\ncharges=${JSON.stringify(ctx.charges)}`)
    expect(hits.length).toBeGreaterThan(2)
    expect(hits.some((h) => h.snippet.length > 20)).toBe(true)
  }, 60_000)

  it('web_fetch — a news article, with a question', async () => {
    const ctx = liveCtx()
    const search = await webSearch.run({ query: 'RBI monetary policy October 2026 repo rate decision', count: 5 }, ctx)
    const url = search.citations?.find((c) => !/youtube|pdf/.test(c.url))?.url ?? 'https://www.thehindu.com/business/'
    const res = await webFetch.run({ url, question: 'what did RBI decide on the repo rate' }, ctx)
    log('web_fetch article', `${url}\n${res.content.slice(0, 2500)}`)
    expect(res.content.length).toBeGreaterThan(500)
  }, 90_000)

  it('web_fetch — a PDF (page 1)', async () => {
    const res = await webFetch.run({ url: 'https://arxiv.org/pdf/1706.03762', pages: '1' }, liveCtx())
    log('web_fetch pdf', res.content.slice(0, 1500))
    expect(res.content).toMatch(/Attention Is All You Need/i)
  }, 60_000)

  it('web_fetch — a YouTube transcript', async () => {
    const res = await webFetch.run({ url: 'https://www.youtube.com/watch?v=arj7oStGLkU', question: 'what is the instant gratification monkey' }, liveCtx())
    log('web_fetch youtube', res.content.slice(0, 2000))
    expect(res.content).toMatch(/\[\d+:\d{2}\]/)
  }, 60_000)

  it('run_code — EMI maths', async () => {
    const res = await runCode.run({ code: 'const P=5000000,r=0.085/12,n=240; const emi=P*r*(1+r)**n/((1+r)**n-1); console.log("EMI", inr(emi)); ({ emi: round(emi), totalInterest: inr(emi*n-P) })' }, liveCtx())
    log('run_code', res.content)
    expect(res.content).toContain('₹43,391.16')
  })

  it('weather — Hyderabad', async () => {
    const res = await weather.run({ location: 'Hyderabad' }, liveCtx())
    log('weather', res.content)
    expect(res.content).toContain('Telangana, India')
  }, 30_000)

  it('convert_currency — USD → INR', async () => {
    const res = await convertCurrency.run({ amount: 100, from: 'USD' }, liveCtx())
    log('convert_currency', res.content)
    expect(res.content).toMatch(/\$100\.00 = ₹[\d,]+\.\d\d/)
  }, 30_000)

  it('get_time — London + countdown', async () => {
    const res = await getTime.run({ timezone: 'London', date: '2026-12-25' }, liveCtx())
    log('get_time', res.content)
    expect(res.content).toContain('Europe/London')
  }, 30_000)

  it('generate_image + read it back with a vision model', async () => {
    const ctx = liveCtx()
    const res = await generateImage.run({ prompt: 'A flat illustration of a cup of masala chai on a wooden table with the word "CHAI" written on the cup', aspectRatio: '1:1' }, ctx)
    const id = res.imageIds?.[0] ?? ''
    const file = ctx.files.store.get(id)
    if (file) writeFileSync('/tmp/pm-tools-live-image.png', file.bytes)
    log('generate_image', `${res.content}\nbytes=${file?.bytes.byteLength} mime=${file?.mime}\ncharges=${JSON.stringify(ctx.charges)}`)
    expect(file?.bytes.byteLength).toBeGreaterThan(10_000)
    const desc = await describeImage(ctx, `data:${file?.mime};base64,${toBase64(file?.bytes ?? new Uint8Array())}`, undefined, 'read_attachment')
    log('vision description of generated image', desc)
    expect(desc.toLowerCase()).toContain('chai')
  }, 180_000)
})
