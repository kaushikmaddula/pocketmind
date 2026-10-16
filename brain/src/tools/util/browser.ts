/**
 * Cloudflare Browser Rendering for pages that only show content after JavaScript runs (SPAs, some news sites,
 * bot walls that pass real browsers). The free plan allows few new browsers per minute and ~10 browser-minutes a
 * day, so web_fetch only uses it as a fallback, and an idle session is reused (connect + disconnect) instead of
 * launching a new browser every time.
 */
import { BrainError } from '../../contracts'
import { assertPublicUrl } from './net'

export interface RenderedPage {
  url: string
  html: string
  title: string
}

type Puppeteer = (typeof import('@cloudflare/puppeteer'))['default']
type Browser = Awaited<ReturnType<Puppeteer['launch']>>
type Endpoint = Parameters<Puppeteer['launch']>[0]

const isRateLimit = (e: unknown) => /429|rate limit/i.test((e as Error)?.message ?? '')

async function getBrowser(puppeteer: Puppeteer, endpoint: Endpoint): Promise<Browser> {
  try {
    const idle = (await puppeteer.sessions(endpoint)).filter((s) => !s.connectionId)
    for (const s of idle) {
      try {
        return await puppeteer.connect(endpoint, s.sessionId)
      } catch {
        // session went away; try the next one
      }
    }
  } catch {
    // sessions API unavailable → launch
  }
  try {
    return await puppeteer.launch(endpoint, { keep_alive: 120_000 })
  } catch (e) {
    if (!isRateLimit(e)) throw e
    await new Promise((r) => setTimeout(r, 3000))
    return await puppeteer.launch(endpoint, { keep_alive: 120_000 })
  }
}

export async function renderPage(browserBinding: Fetcher, rawUrl: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<RenderedPage> {
  const target = assertPublicUrl(rawUrl)
  const { default: puppeteer } = await import('@cloudflare/puppeteer')
  const endpoint = browserBinding as unknown as Endpoint
  let browser: Browser | undefined
  let page: Awaited<ReturnType<Browser['newPage']>> | undefined
  const timeout = opts.timeoutMs ?? 25_000
  try {
    browser = await getBrowser(puppeteer, endpoint)
    page = await browser.newPage()
    await page.setViewport({ width: 1280, height: 900 })
    await page.setRequestInterception(true)
    page.on('request', (req) => {
      const type = req.resourceType()
      let blocked = type === 'image' || type === 'media' || type === 'font'
      try {
        // the browser runs on Cloudflare's network, but never let a page pivot to private hosts
        if (!blocked && req.url().startsWith('http')) assertPublicUrl(req.url())
      } catch {
        blocked = true
      }
      if (blocked) void req.abort().catch(() => undefined)
      else void req.continue().catch(() => undefined)
    })
    const onAbort = () => void page?.close().catch(() => undefined)
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    await page.goto(target.toString(), { waitUntil: 'networkidle2', timeout })
    const html = await page.content()
    const title = await page.title()
    opts.signal?.removeEventListener('abort', onAbort)
    return { url: page.url(), html, title }
  } catch (e) {
    if (opts.signal?.aborted) throw new BrainError('cancelled', 'Cancelled', false, 499)
    const msg = (e as Error).message ?? String(e)
    const limited = isRateLimit(e)
    throw new BrainError('tool_error', `Browser rendering failed: ${msg.slice(0, 200)}`, limited, limited ? 429 : 502)
  } finally {
    await page?.close().catch(() => undefined)
    // keep the session alive (keep_alive) for the next render instead of paying for a new launch
    await Promise.resolve(browser?.disconnect()).catch(() => undefined)
  }
}
