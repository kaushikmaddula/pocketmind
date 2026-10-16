/**
 * Cloudflare Browser Rendering for pages that only show content after JavaScript runs (SPAs, some news sites,
 * bot walls that pass real browsers). Free plan: ~10 browser-minutes a day, so web_fetch only uses it as a fallback.
 */
import { BrainError } from '../../contracts'
import { assertPublicUrl } from './net'

export interface RenderedPage {
  url: string
  html: string
  title: string
}

export async function renderPage(browserBinding: Fetcher, rawUrl: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<RenderedPage> {
  const target = assertPublicUrl(rawUrl)
  const { default: puppeteer } = await import('@cloudflare/puppeteer')
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined
  const timeout = opts.timeoutMs ?? 25_000
  try {
    browser = await puppeteer.launch(browserBinding as unknown as Parameters<typeof puppeteer.launch>[0], { keep_alive: 60_000 })
    const page = await browser.newPage()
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
    const onAbort = () => void browser?.close().catch(() => undefined)
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    await page.goto(target.toString(), { waitUntil: 'networkidle2', timeout })
    const html = await page.content()
    const title = await page.title()
    opts.signal?.removeEventListener('abort', onAbort)
    return { url: page.url(), html, title }
  } catch (e) {
    if (opts.signal?.aborted) throw new BrainError('cancelled', 'Cancelled', false, 499)
    const msg = (e as Error).message ?? String(e)
    const limited = /429|rate limit|limit/i.test(msg)
    throw new BrainError('tool_error', `Browser rendering failed: ${msg.slice(0, 200)}`, limited, limited ? 429 : 502)
  } finally {
    await browser?.close().catch(() => undefined)
  }
}
