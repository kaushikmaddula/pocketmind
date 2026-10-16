import { describe, expect, it } from 'vitest'
import { assertPublicDns, assertPublicUrl, decodeText, isPrivateIPv4, isPrivateIPv6, safeFetch } from '../../src/tools/util/net'
import { dohRoute, fakeFetch } from './helpers'

describe('SSRF guard: assertPublicUrl', () => {
  const blocked = [
    'http://localhost/',
    'http://LOCALHOST:8080/admin',
    'http://foo.localhost/',
    'http://127.0.0.1/',
    'http://127.1/',
    'http://2130706433/', // 127.0.0.1 as a decimal
    'http://0x7f.0.0.1/',
    'http://0177.0.0.1/', // octal
    'http://10.0.0.5/',
    'http://172.16.4.4/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/', // cloud metadata
    'http://100.64.0.1/',
    'http://0.0.0.0/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://metadata.google.internal/',
    'http://printer.local/',
    'http://intranet/',
    'file:///etc/passwd',
    'ftp://example.com/',
    'gopher://example.com/',
    'javascript:alert(1)',
    'http://user:pass@example.com/',
    'not a url',
  ]
  for (const u of blocked) it(`blocks ${u}`, () => expect(() => assertPublicUrl(u)).toThrow())

  const allowed = ['https://example.com/', 'http://8.8.8.8/', 'https://www.thehindu.com/news', 'https://[2606:4700::1111]/', 'https://sub.domain.co.in:8443/x?y=1']
  for (const u of allowed) it(`allows ${u}`, () => expect(assertPublicUrl(u).toString()).toBeTruthy())

  it('ip helpers', () => {
    expect(isPrivateIPv4('172.32.0.1')).toBe(false)
    expect(isPrivateIPv4('172.31.255.255')).toBe(true)
    expect(isPrivateIPv6('2001:4860::8888')).toBe(false)
    expect(isPrivateIPv6('::ffff:10.0.0.1')).toBe(true)
  })
})

describe('DNS rebinding check', () => {
  it('rejects hostnames that resolve to private IPs', async () => {
    const f = fakeFetch([dohRoute({ 'evil.example': '127.0.0.1' })])
    await expect(assertPublicDns('evil.example', f)).rejects.toThrow(/private/)
    await expect(assertPublicDns('good.example', f)).resolves.toBeUndefined()
  })
  it('fails open when DoH is unreachable', async () => {
    const f = fakeFetch([['cloudflare-dns.com', () => { throw new Error('offline') }]])
    await expect(assertPublicDns('unknown-host.example', f)).resolves.toBeUndefined()
  })
})

describe('safeFetch', () => {
  it('re-checks every redirect hop', async () => {
    const f = fakeFetch([
      dohRoute(),
      ['https://site.example/start', () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } })],
    ])
    await expect(safeFetch('https://site.example/start', { fetchImpl: f })).rejects.toThrow(/Blocked/)
  })
  it('follows public redirects', async () => {
    const f = fakeFetch([
      dohRoute(),
      ['https://a.example/final', () => new Response('done', { headers: { 'content-type': 'text/plain' } })],
      ['https://a.example/', () => new Response(null, { status: 301, headers: { location: '/final' } })],
    ])
    const r = await safeFetch('https://a.example/', { fetchImpl: f })
    expect(r.url).toBe('https://a.example/final')
    expect(new TextDecoder().decode(r.bytes)).toBe('done')
  })
  it('caps the body size', async () => {
    const big = new Uint8Array(50_000).fill(65)
    const f = fakeFetch([dohRoute(), ['big.example', () => new Response(big)]])
    const r = await safeFetch('https://big.example/', { fetchImpl: f, maxBytes: 1000 })
    expect(r.bytes.byteLength).toBe(1000)
    expect(r.truncated).toBe(true)
  })
  it('times out', async () => {
    const f = fakeFetch([
      dohRoute(),
      ['slow.example', (_u, init) => new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted'))))],
    ])
    await expect(safeFetch('https://slow.example/', { fetchImpl: f, timeoutMs: 50 })).rejects.toThrow(/Timed out/)
  })
  it('stops after too many redirects', async () => {
    const f = fakeFetch([dohRoute(), ['loop.example', () => new Response(null, { status: 302, headers: { location: 'https://loop.example/again' } })]])
    await expect(safeFetch('https://loop.example/', { fetchImpl: f })).rejects.toThrow(/redirects/)
  })
})

describe('decodeText', () => {
  it('uses the charset from headers or meta', () => {
    const latin = new Uint8Array([0x63, 0x61, 0x66, 0xe9])
    expect(decodeText(latin, 'text/plain; charset=iso-8859-1')).toBe('café')
    const html = new TextEncoder().encode('<meta charset="utf-8"><p>₹</p>')
    expect(decodeText(html, 'text/html')).toContain('₹')
  })
})
