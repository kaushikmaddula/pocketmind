/**
 * Outbound HTTP for tools that take a URL from the model (web_fetch, library). The model can be steered by page
 * content, so every URL is treated as hostile: only http(s), no credentials, no private/loopback/link-local/metadata
 * addresses (checked again on every redirect hop and, for hostnames, via DNS), and hard size + time limits.
 */
import { BrainError } from '../../contracts'

export const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'

const BLOCKED_HOSTS = new Set(['localhost', 'metadata.google.internal', 'metadata', 'instance-data', 'kubernetes.default'])
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet', '.corp']

function ipv4Parts(host: string): number[] | undefined {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return undefined
  const parts = m.slice(1).map(Number)
  return parts.every((p) => p <= 255) ? parts : undefined
}

/** True for addresses a server-side fetch must never reach. */
export function isPrivateIPv4(host: string): boolean {
  const p = ipv4Parts(host)
  if (!p) return false
  const [a, b] = p as [number, number, number, number]
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local + cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && p[2] === 0) ||
    (a === 192 && b === 0 && p[2] === 2) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && p[2] === 100) ||
    (a === 203 && b === 0 && p[2] === 113) ||
    a >= 224 // multicast, reserved, broadcast
  )
}

export function isPrivateIPv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (!h.includes(':')) return false
  if (h === '::' || h === '::1') return true
  // IPv4-mapped / translated forms: ::ffff:a.b.c.d, ::ffff:7f00:1, 64:ff9b::a.b.c.d
  const mapped = /^(?:::ffff:|::|64:ff9b::)(?:0:)?(\d+\.\d+\.\d+\.\d+)$/.exec(h)
  if (mapped?.[1]) return isPrivateIPv4(mapped[1])
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h)
  if (hexMapped) {
    const hi = parseInt(hexMapped[1] as string, 16)
    const lo = parseInt(hexMapped[2] as string, 16)
    return isPrivateIPv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
  }
  const first = parseInt(h.split(':')[0] || '0', 16)
  return (
    (first & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (first & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (first & 0xffc0) === 0xfec0 || // site-local (deprecated)
    (first & 0xff00) === 0xff00 || // multicast
    first === 0x2001 && h.startsWith('2001:db8') // documentation
  )
}

/**
 * Parses and checks a URL. WHATWG URL parsing already normalises tricks like `http://2130706433/`, `0x7f.1` and
 * `[::ffff:127.0.0.1]` into canonical IPs, so the checks below see the real address.
 */
export function assertPublicUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new BrainError('bad_request', `Not a valid URL: ${raw.slice(0, 200)}`, false, 400)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BrainError('bad_request', `Only http and https URLs can be fetched (got ${url.protocol})`, false, 400)
  }
  if (url.username || url.password) throw new BrainError('bad_request', 'URLs with credentials are not allowed', false, 400)
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host) throw new BrainError('bad_request', 'URL has no host', false, 400)
  if (BLOCKED_HOSTS.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new BrainError('bad_request', `Blocked private host: ${host}`, false, 400)
  }
  if (isPrivateIPv4(host) || isPrivateIPv6(host)) {
    throw new BrainError('bad_request', `Blocked private address: ${host}`, false, 400)
  }
  // single-label hosts ("intranet", "router") only make sense on a private network
  if (!host.includes('.') && !host.includes(':')) {
    throw new BrainError('bad_request', `Blocked private host: ${host}`, false, 400)
  }
  return url
}

const dnsCache = new Map<string, { at: number; ok: boolean }>()

/**
 * Resolves a hostname over DNS-over-HTTPS and rejects it when any A/AAAA record is private (DNS rebinding to
 * 127.0.0.1 etc.). Fails open on DoH errors: Workers can't reach private networks anyway, this is defence in depth
 * (and protects `wrangler dev`, which runs on a laptop inside a home network).
 */
export async function assertPublicDns(host: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (ipv4Parts(host) || host.includes(':')) return
  const hit = dnsCache.get(host)
  if (hit && Date.now() - hit.at < 5 * 60_000) {
    if (!hit.ok) throw new BrainError('bad_request', `Blocked: ${host} resolves to a private address`, false, 400)
    return
  }
  const lookups = ['A', 'AAAA'].map(async (type) => {
    try {
      const res = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
        headers: { accept: 'application/dns-json' },
        signal: AbortSignal.timeout(2500),
      })
      if (!res.ok) return []
      const j = (await res.json()) as { Answer?: { type: number; data: string }[] }
      return (j.Answer ?? []).filter((a) => a.type === 1 || a.type === 28).map((a) => a.data)
    } catch {
      return []
    }
  })
  const ips = (await Promise.all(lookups)).flat()
  const ok = !ips.some((ip) => isPrivateIPv4(ip) || isPrivateIPv6(ip))
  dnsCache.set(host, { at: Date.now(), ok })
  if (dnsCache.size > 500) dnsCache.delete(dnsCache.keys().next().value as string)
  if (!ok) throw new BrainError('bad_request', `Blocked: ${host} resolves to a private address`, false, 400)
}

export interface FetchedResource {
  /** final URL after redirects */
  url: string
  status: number
  contentType: string
  headers: Headers
  bytes: Uint8Array
  /** body was larger than maxBytes and was cut */
  truncated: boolean
}

export interface SafeFetchOptions {
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  headers?: Record<string, string>
  signal?: AbortSignal
  method?: 'GET' | 'POST'
  body?: string
  /** skip the DoH rebinding check (unit tests) */
  skipDns?: boolean
  fetchImpl?: typeof fetch
}

/** GET with SSRF checks on every hop, a wall-clock timeout and a byte cap. */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<FetchedResource> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const maxBytes = opts.maxBytes ?? 8 * 1024 * 1024
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 15_000)
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
  let url = assertPublicUrl(rawUrl)
  for (let hop = 0; ; hop++) {
    if (!opts.skipDns) await assertPublicDns(url.hostname, fetchImpl)
    let res: Response
    try {
      res = await fetchImpl(url.toString(), {
        method: opts.method ?? 'GET',
        body: opts.body,
        redirect: 'manual',
        signal,
        headers: {
          'user-agent': BROWSER_UA,
          accept: 'text/html,application/xhtml+xml,application/pdf,application/json,text/plain;q=0.9,*/*;q=0.8',
          'accept-language': 'en-IN,en;q=0.9',
          ...opts.headers,
        },
      })
    } catch (e) {
      if (timeout.aborted) throw new BrainError('tool_error', `Timed out fetching ${url.hostname}`, true, 504)
      if (opts.signal?.aborted) throw new BrainError('cancelled', 'Cancelled', false, 499)
      throw new BrainError('tool_error', `Could not reach ${url.hostname}: ${(e as Error).message}`, true, 502)
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel()
      if (hop >= (opts.maxRedirects ?? 5)) throw new BrainError('tool_error', 'Too many redirects', false, 502)
      url = assertPublicUrl(new URL(res.headers.get('location') as string, url).toString())
      continue
    }
    const { bytes, truncated } = await readCapped(res, maxBytes)
    return {
      url: url.toString(),
      status: res.status,
      contentType: (res.headers.get('content-type') ?? '').toLowerCase(),
      headers: res.headers,
      bytes,
      truncated,
    }
  }
}

/** Reads a body up to `max` bytes, then stops (so a 2 GB file can't exhaust memory). */
export async function readCapped(res: Response, max: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (!res.body) return { bytes: new Uint8Array(), truncated: false }
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  let truncated = declared > max
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.byteLength > max) {
      parts.push(value.subarray(0, max - size))
      size = max
      truncated = true
      await reader.cancel()
      break
    }
    parts.push(value)
    size += value.byteLength
  }
  const out = new Uint8Array(size)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.byteLength
  }
  return { bytes: out, truncated }
}

/** Decodes bytes using the charset from the content type or an HTML meta tag. */
export function decodeText(bytes: Uint8Array, contentType = ''): string {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]
  if (!charset) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048))
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

/** Fetches JSON from a fixed, trusted API (weather, FX). Not for model-supplied URLs. */
export async function getJson<T>(url: string, opts: { timeoutMs?: number; signal?: AbortSignal; fetchImpl?: typeof fetch } = {}): Promise<T> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 10_000)
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
  let res: Response
  try {
    res = await (opts.fetchImpl ?? fetch)(url, { signal, headers: { accept: 'application/json', 'user-agent': 'PocketMind/2 (personal assistant)' } })
  } catch (e) {
    throw new BrainError('tool_error', `Could not reach ${new URL(url).hostname}: ${(e as Error).message}`, true, 502)
  }
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 300)
    throw new BrainError('tool_error', `${new URL(url).hostname} answered ${res.status}: ${body}`, res.status >= 500, 502)
  }
  return (await res.json()) as T
}
