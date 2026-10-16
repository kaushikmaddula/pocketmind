import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/core/api', async () => (await import('../agents/helpers/core')).fakeCore)

import type { HarnessHooks, Tool } from '../../src/contracts'
import { connectors } from '../../src/connectors'
import { isConsequential, snapshotForModel, type BrowserAction, type SnapEl } from '../../src/connectors/browser'
import { buildMime, decodeB64Url, encodeB64Url, freeSlots, googleAuthUrl, googleCallback, googleToken, messageText } from '../../src/connectors/google'
import { McpClient, mcpToolName, parseSse } from '../../src/connectors/mcp'
import { blockText, notionId, pageTitle, textToBlocks } from '../../src/connectors/notion'
import { getRow, getSecret, saveConnection } from '../../src/connectors/store'
import { splitMessage } from '../../src/connectors/telegram'
import { setHarnessHooks } from '../../src/agents/lib/harness'
import { isoInZone } from '../../src/agents/lib/time'
import { call, fakeRoute, fakeRun, makeKv, migratedDb, viaLoop } from '../agents/helpers/fakes'
import { mockFetch, status } from './helpers'

const IST = 'Asia/Kolkata'
const tool = (run: Parameters<NonNullable<typeof connectors.tools>>[0], name: string) => connectors.tools?.(run).find((t) => t.name === name) as Tool
const googleEnv = { GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'csecret', PUBLIC_URL: 'https://brain.example.workers.dev' }

afterEach(() => {
  vi.unstubAllGlobals()
  setHarnessHooks(undefined)
})

describe('Google OAuth', () => {
  it('start URL asks for offline access + PKCE and stores a single-use state', async () => {
    const kv = makeKv()('connectors')
    const url = new URL(await googleAuthUrl(googleEnv as never, kv, 1000))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.searchParams.get('prompt')).toBe('consent')
    expect(url.searchParams.get('redirect_uri')).toBe('https://brain.example.workers.dev/v1/connectors/google/oauth/callback')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/gmail.compose')
    expect(kv.get(`oauth:${url.searchParams.get('state')}`)).toMatchObject({ connector: 'google' })
  })

  it('start route needs the OAuth client; returns 302 or JSON', async () => {
    const rc0 = fakeRoute()
    expect((await call(connectors.routes, rc0, 'GET', '/v1/connectors/google/oauth/start')).status).toBe(400)
    const rc = fakeRoute({ env: googleEnv })
    const r302 = await call(connectors.routes, rc, 'GET', '/v1/connectors/google/oauth/start')
    expect(r302.status).toBe(302)
    expect(r302.headers.get('location')).toMatch(/^https:\/\/accounts\.google\.com/)
    const j = (await (await call(connectors.routes, rc, 'GET', '/v1/connectors/google/oauth/start?format=json')).json()) as { url: string }
    expect(j.url).toMatch(/^https:\/\/accounts\.google\.com/)
  })

  it('callback exchanges the code (with the PKCE verifier), saves tokens encrypted, and the state is single-use', async () => {
    const f = mockFetch([
      ['POST', /oauth2\.googleapis\.com\/token/, { access_token: 'ya29.a', expires_in: 3599, refresh_token: '1//r', scope: 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/drive.readonly' }],
      ['GET', /openidconnect\.googleapis\.com\/v1\/userinfo/, { email: 'owner@gmail.com' }],
    ])
    const rc = fakeRoute({ env: googleEnv })
    const start = new URL(((await (await call(connectors.routes, rc, 'GET', '/v1/connectors/google/oauth/start?format=json')).json()) as { url: string }).url)
    const state = start.searchParams.get('state') as string
    const res = await call(connectors.routes, rc, 'GET', `/v1/connectors/google/oauth/callback?state=${state}&code=4/abc`)
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('Connected as owner@gmail.com')
    const body = new URLSearchParams(f.calls[0]?.body)
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{60,}$/)
    expect(getRow(rc.db, 'google')).toMatchObject({ status: 'connected', account: 'owner@gmail.com' })
    expect(await getSecret(rc.env, rc.db, 'google')).toMatchObject({ refreshToken: '1//r', email: 'owner@gmail.com' })
    // replay is refused
    const again = await call(connectors.routes, rc, 'GET', `/v1/connectors/google/oauth/callback?state=${state}&code=4/abc`)
    expect(again.status).toBe(400)
    expect(await again.text()).toContain('expired or was already used')
  })

  it('callback reports cancel and missing refresh token clearly', async () => {
    const kv = makeKv()('connectors')
    await expect(googleCallback(googleEnv as never, kv, new URLSearchParams('error=access_denied'), 0)).rejects.toThrow(/cancelled/)
    mockFetch([['POST', /token/, { access_token: 'a', expires_in: 10 }]])
    const url = new URL(await googleAuthUrl(googleEnv as never, kv, 0))
    await expect(googleCallback(googleEnv as never, kv, new URLSearchParams({ state: url.searchParams.get('state') ?? '', code: 'c' }), 1)).rejects.toThrow(/offline access/)
  })

  it('refreshes an expired access token and saves it; invalid_grant marks the connector', async () => {
    const db = migratedDb()
    const run = fakeRun({ db, env: googleEnv, now: () => new Date(10_000_000) })
    await saveConnection(run.env, db, 'google', { secret: { accessToken: 'old', refreshToken: 'r1', expiresAt: 10_000_000 + 30_000 }, account: 'me' }, 1)
    mockFetch([['POST', /token/, { access_token: 'fresh', expires_in: 3600 }]])
    expect(await googleToken(run)).toBe('fresh')
    expect(await getSecret(run.env, db, 'google')).toMatchObject({ accessToken: 'fresh', refreshToken: 'r1', expiresAt: 10_000_000 + 3_600_000 })
    await saveConnection(run.env, db, 'google', { secret: { accessToken: 'old', refreshToken: 'r1', expiresAt: 0 }, account: 'me' }, 1)
    mockFetch([['POST', /token/, status(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })]])
    await expect(googleToken(run)).rejects.toThrow(/reconnect Google/)
    expect(getRow(db, 'google')?.status).toBe('error')
  })
})

describe('Gmail / Calendar / Drive mapping', () => {
  it('decodes message bodies, prefers text/plain, lists attachments', () => {
    const payload = {
      mimeType: 'multipart/mixed',
      parts: [
        { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: encodeB64Url('<p>Hello <b>₹500</b></p>') } }, { mimeType: 'text/plain', body: { data: encodeB64Url('Hello ₹500') } }] },
        { mimeType: 'application/pdf', filename: 'invoice.pdf', body: { attachmentId: 'att1' } },
      ],
    }
    expect(messageText(payload)).toEqual({ text: 'Hello ₹500', attachments: ['invoice.pdf'] })
    expect(messageText({ mimeType: 'text/html', body: { data: encodeB64Url('<div>Hi&nbsp;there</div><br>Line 2') } }).text).toMatch(/^Hi there\n+Line 2$/)
    expect(decodeB64Url(encodeB64Url('नमस्ते'))).toBe('नमस्ते')
  })

  it('builds RFC 2822 with encoded non-ASCII subjects and reply headers', () => {
    const mime = buildMime({ to: 'a@b.com', subject: 'Bill ₹1,200', body: 'Line1\nLine2', inReplyTo: '<m1@x>', references: '<m0@x> <m1@x>' })
    expect(mime).toContain('Subject: =?UTF-8?B?')
    expect(mime).toContain('In-Reply-To: <m1@x>\r\nReferences: <m0@x> <m1@x>')
    expect(mime.endsWith('\r\n\r\nLine1\r\nLine2')).toBe(true)
  })

  it('gmail_send asks first and sends exactly what was approved', async () => {
    const f = mockFetch([['POST', /messages\/send/, { id: 'm1', threadId: 't1' }]])
    const db = migratedDb()
    const run = fakeRun({ db, env: googleEnv, approve: () => ({ edits: { subject: 'Edited subject' } }) })
    await saveConnection(run.env, db, 'google', { secret: { accessToken: 'tok', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 } }, 1)
    const out = await viaLoop(run, tool(run, 'gmail_send'), { to: 'ravi@example.com', subject: 'Hi', body: 'See you at 5' })
    expect(run.approvals[0]).toMatchObject({ tool: 'gmail_send', risk: 'act', editable: { to: 'ravi@example.com', subject: 'Hi', body: 'See you at 5' } })
    expect(run.approvals[0]?.preview).toContain('**To:** ravi@example.com')
    expect(out).toMatch(/Sent/)
    const raw = decodeB64Url(String(f.bodies(/messages\/send/)[0]?.raw))
    expect(raw).toContain('Subject: Edited subject')
    expect(raw).toContain('See you at 5')
  })

  it('gmail_draft rejected → no API call', async () => {
    const f = mockFetch([])
    const db = migratedDb()
    const run = fakeRun({ db, env: googleEnv, approve: () => false })
    await saveConnection(run.env, db, 'google', { secret: { accessToken: 'tok', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 } }, 1)
    const out = await viaLoop(run, tool(run, 'gmail_draft'), { to: 'a@b.com', subject: 's', body: 'b' })
    expect(out).toMatch(/did not approve/)
    expect(f.calls).toHaveLength(0)
  })

  it('calendar_create_event sends local times with the owner time zone', async () => {
    const f = mockFetch([['POST', /calendars\/primary\/events/, { id: 'e1', summary: 'Dentist', htmlLink: 'https://calendar.google.com/e1' }]])
    const db = migratedDb()
    const run = fakeRun({ db, env: googleEnv })
    await saveConnection(run.env, db, 'google', { secret: { accessToken: 'tok', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 } }, 1)
    await viaLoop(run, tool(run, 'calendar_create_event'), { title: 'Dentist', start: '2026-10-20T17:00', attendees: ['dr@clinic.in'] })
    expect(f.calls[0]?.url).toContain('sendUpdates=all')
    expect(f.bodies(/events/)[0]).toMatchObject({ summary: 'Dentist', start: { dateTime: '2026-10-20T17:00:00+05:30', timeZone: IST }, end: { dateTime: '2026-10-20T17:30:00+05:30' }, attendees: [{ email: 'dr@clinic.in' }] })
    expect(run.approvals[0]?.preview).toContain('Invites will be emailed to: dr@clinic.in')
  })

  it('free slots inside working hours around busy blocks', () => {
    const at = (h: number, m = 0) => Date.UTC(2026, 9, 19, h - 5, m - 30) // IST wall time on Mon 19 Oct
    const busy = [{ start: at(10), end: at(11) }, { start: at(13), end: at(14, 30) }]
    const slots = freeSlots(busy, { start: at(0), end: at(23, 59) }, IST, 60).map((s) => `${isoInZone(s.start, IST).slice(11, 16)}-${isoInZone(s.end, IST).slice(11, 16)}`)
    expect(slots).toEqual(['09:00-10:00', '11:00-13:00', '14:30-19:00'])
  })
})

describe('Notion mapping', () => {
  it('blocks → text, titles, ids', () => {
    expect(blockText({ id: '1', type: 'heading_2', heading_2: { rich_text: [{ plain_text: 'Plan' }] } })).toBe('## Plan')
    expect(blockText({ id: '2', type: 'to_do', to_do: { rich_text: [{ plain_text: 'Ship' }], checked: true } })).toBe('- [x] Ship')
    expect(pageTitle({ id: 'p', object: 'page', properties: { Name: { type: 'title', title: [{ plain_text: 'Car app' }] } } })).toBe('Car app')
    expect(notionId('https://www.notion.so/My-Page-0123456789abcdef0123456789abcdef?pvs=4')).toBe('0123456789abcdef0123456789abcdef')
    const blocks = textToBlocks('# Title\n\nPara one\n- bullet') as { type: string }[]
    expect(blocks.map((b) => b.type)).toEqual(['heading_1', 'paragraph', 'bulleted_list_item'])
  })

  it('notion_create_page is gated and uses the approved title', async () => {
    const f = mockFetch([['POST', /\/v1\/pages$/, { id: 'pg', url: 'https://notion.so/pg' }]])
    const db = migratedDb()
    const run = fakeRun({ db, approve: () => ({ edits: { title: 'Trip plan v2' } }) })
    await saveConnection(run.env, db, 'notion', { secret: { token: 'secret_x' } }, 1)
    const out = await viaLoop(run, tool(run, 'notion_create_page'), { parentId: '0123456789abcdef0123456789abcdef', title: 'Trip plan', content: 'Day 1: Hampi' })
    expect(out).toContain('https://notion.so/pg')
    expect(f.calls[0]?.headers.get('notion-version')).toBe('2022-06-28')
    expect(f.bodies(/pages/)[0]).toMatchObject({ parent: { page_id: '0123456789abcdef0123456789abcdef' }, properties: { title: { title: [{ text: { content: 'Trip plan v2' } }] } } })
  })
})

describe('Telegram', () => {
  it('splits long messages on paragraph boundaries', () => {
    const parts = splitMessage(`${'a'.repeat(3000)}\n\n${'b'.repeat(3000)}`)
    expect(parts).toEqual(['a'.repeat(3000), 'b'.repeat(3000)])
  })

  async function connectedBot() {
    const f = mockFetch([
      ['POST', /\/getMe$/, { ok: true, result: { username: 'pm_brain_bot', first_name: 'PM' } }],
      ['POST', /\/setWebhook$/, { ok: true, result: true }],
      ['POST', /\/sendMessage$/, { ok: true, result: { message_id: 1 } }],
      ['POST', /\/sendChatAction$/, { ok: true, result: true }],
    ])
    const rc = fakeRoute({ env: { PUBLIC_URL: 'https://brain.example.workers.dev' } })
    const c = (await (await call(connectors.routes, rc, 'PUT', '/v1/connectors/telegram', { token: '123:ABC' })).json()) as { account: string }
    const secret = await getSecret<{ webhookSecret: string }>(rc.env, rc.db, 'telegram')
    return { f, rc, c, secret }
  }

  const hook = (rc: ReturnType<typeof fakeRoute>, secret: string, update: unknown) => {
    const route = connectors.routes.find((r) => r.path === '/v1/connectors/telegram/webhook')
    expect(route?.auth).toBe(false)
    return route?.handler(new Request('https://x/v1/connectors/telegram/webhook', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(update) }), {}, rc) as Promise<Response>
  }

  it('connect sets the webhook with a secret and shows a pairing link', async () => {
    const { f, c } = await connectedBot()
    const set = f.bodies(/setWebhook/)[0]
    expect(set).toMatchObject({ url: 'https://brain.example.workers.dev/v1/connectors/telegram/webhook', allowed_updates: ['message'] })
    expect(String(set?.secret_token)).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(c.account).toMatch(/^@pm_brain_bot — not paired yet: open https:\/\/t\.me\/pm_brain_bot\?start=\w+/)
  })

  it('webhook: wrong secret → 403; pairing binds the owner chat; strangers are ignored; owner messages get a Brain turn', async () => {
    const { f, rc, c, secret } = await connectedBot()
    expect((await hook(rc, 'wrong', { update_id: 1 })).status).toBe(403)
    const code = /start=(\w+)/.exec(c.account)?.[1]
    await hook(rc, secret.webhookSecret, { update_id: 2, message: { message_id: 1, chat: { id: 555, type: 'private' }, text: `/start ${code}` } })
    expect(getRow(rc.db, 'telegram')?.meta.chatId).toBe(555)
    await rc.settle()
    // a stranger after pairing
    const before = f.calls.length
    await hook(rc, secret.webhookSecret, { update_id: 3, message: { message_id: 2, chat: { id: 999, type: 'private' }, text: 'hi' } })
    await rc.settle()
    expect(f.calls.length).toBe(before)
    // the owner asks something → harness plan → loop → reply
    setHarnessHooks({
      planTurn: async () => ({ model: 'test/chat', fallbacks: [], effort: 'quick', system: [{ role: 'system', content: 'sys' }], tools: [], verify: false, reason: '', taskType: 'chat' }),
      verify: async () => ({ ok: true, issues: [] }),
      afterTurn: async () => {},
      summarize: async () => '',
    } as HarnessHooks)
    const rc2 = rc as typeof rc & { models: { responder: unknown } }
    ;(rc2.models as unknown as { responder: (r: { messages: { content: unknown }[] }) => unknown }).responder = (r) => ({ text: `You said: ${String(r.messages.at(-1)?.content)}`, toolCalls: [], citations: [], images: [], usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 }, model: 'test/chat', finishReason: 'stop' })
    const res = await hook(rc, secret.webhookSecret, { update_id: 4, message: { message_id: 3, chat: { id: 555, type: 'private' }, text: 'What is on today?' } })
    expect(res.status).toBe(200)
    await rc.settle()
    const replies = f.bodies(/sendMessage/).filter((b) => b?.reply_to_message_id === 3)
    expect(replies[0]).toMatchObject({ chat_id: 555, text: 'You said: What is on today?' })
    // duplicate delivery is ignored
    await hook(rc, secret.webhookSecret, { update_id: 4, message: { message_id: 3, chat: { id: 555, type: 'private' }, text: 'What is on today?' } })
    await rc.settle()
    expect(f.bodies(/sendMessage/).filter((b) => b?.reply_to_message_id === 3)).toHaveLength(1)
  })
})

describe('custom MCP', () => {
  it('parses SSE frames', () => {
    const msgs = parseSse('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n: ping\n\n')
    expect(msgs).toEqual([{ jsonrpc: '2.0', id: 1, result: { ok: true } }])
  })

  function mcpServer() {
    return mockFetch([
      [
        'POST',
        /mcp\.example\.com\/mcp/,
        (_u: URL, init: { bodyText?: string; headers?: HeadersInit }) => {
          const body = JSON.parse(init.bodyText ?? '{}') as { id?: number; method: string; params?: { name?: string; arguments?: Record<string, unknown> } }
          if (body.method === 'notifications/initialized') return new Response(null, { status: 202 })
          const auth = new Headers(init.headers).get('authorization')
          if (auth !== 'Bearer mcp-token') return status(401, {})
          const reply = (result: unknown) =>
            new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result })}\n\n`, { headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 'sess-1' } })
          if (body.method === 'initialize') return reply({ protocolVersion: '2025-06-18', serverInfo: { name: 'Docs MCP', version: '1' }, capabilities: {} })
          if (body.method === 'tools/list')
            return reply({
              tools: [
                { name: 'search_docs', description: 'Search docs', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: true } },
                { name: 'create-ticket', description: 'Create a ticket', inputSchema: { type: 'object', properties: { title: { type: 'string' } } } },
              ],
            })
          if (body.method === 'tools/call') return reply({ content: [{ type: 'text', text: `called ${body.params?.name} ${JSON.stringify(body.params?.arguments)}` }] })
          return status(400, {})
        },
      ],
    ])
  }

  it('connects (initialize + tools/list), exposes mcp_<server>_<tool> with the right risk, gates writes', async () => {
    const f = mcpServer()
    const rc = fakeRoute()
    const res = await call(connectors.routes, rc, 'PUT', '/v1/connectors/custom_mcp', { url: 'https://mcp.example.com/mcp', token: 'mcp-token', extra: { name: 'Docs' } })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { account: string }).account).toBe('docs (2 tools)')
    const run = fakeRun({ db: rc.db, approve: (r) => r.tool !== 'mcp_docs_create_ticket' })
    const tools = connectors.tools?.(run).filter((t) => t.name.startsWith('mcp_')) ?? []
    expect(tools.map((t) => [t.name, t.risk])).toEqual([
      ['mcp_docs_search_docs', 'read'],
      ['mcp_docs_create_ticket', 'act'],
    ])
    const read = await tools[0]?.run({ q: 'durable objects' }, run)
    expect(read?.content).toBe('called search_docs {"q":"durable objects"}')
    const write = await viaLoop(run, tools[1] as Tool, { title: 'x' })
    expect(write).toMatch(/did not approve/)
    expect(run.approvals.at(-1)?.preview).toContain('Call **create-ticket** on the docs MCP server')
    expect(f.calls.filter((c) => c.body?.includes('create-ticket'))).toHaveLength(0)
    // the session id from initialize is sent back
    expect(f.calls.some((c) => c.headers.get('mcp-session-id') === 'sess-1')).toBe(true)
  })

  it('a bad token fails the connect with a clear message', async () => {
    mcpServer()
    const rc = fakeRoute()
    const res = await call(connectors.routes, rc, 'PUT', '/v1/connectors/custom_mcp', { url: 'https://mcp.example.com/mcp', token: 'wrong' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/HTTP 401 \(token rejected\)/)
  })

  it('tool names are sanitised and capped at 64 chars', () => {
    expect(mcpToolName('My Server!', 'do.thing-now')).toBe('mcp_my_server_do_thing_now')
    expect(mcpToolName('s', 'x'.repeat(100))).toHaveLength(64)
    expect(new McpClient({ name: 'a', url: 'https://x' })).toBeTruthy()
  })
})

describe('browser agent safety', () => {
  const el = (p: Partial<SnapEl>): SnapEl => ({ i: 1, tag: 'button', text: '', inForm: false, formHasSensitive: false, ...p })
  const act = (p: Partial<BrowserAction>): BrowserAction => ({ action: 'click', reason: '', consequential: false, ...p })

  it('stops before paying, booking or sending even if the model says it is harmless', () => {
    expect(isConsequential(act({}), el({ text: 'Proceed to Pay ₹1,499' }))).toBe(true)
    expect(isConsequential(act({}), el({ text: 'Book now' }))).toBe(true)
    expect(isConsequential(act({}), el({ text: 'Send message' }))).toBe(true)
    expect(isConsequential(act({}), el({ text: 'Place Order' }))).toBe(true)
    expect(isConsequential(act({}), el({ text: 'Continue', inForm: true, formHasSensitive: true }))).toBe(true)
    expect(isConsequential(act({}), el({ text: 'Continue', type: 'submit', inForm: true }))).toBe(true)
    expect(isConsequential(act({ action: 'press_enter' }), el({ tag: 'input', type: 'text', name: 'email', inForm: true }))).toBe(true)
    expect(isConsequential(act({ consequential: true }), el({ text: 'Next' }))).toBe(true)
  })

  it('lets ordinary browsing through', () => {
    expect(isConsequential(act({}), el({ tag: 'a', text: 'Mobiles' }))).toBe(false)
    expect(isConsequential(act({}), el({ text: 'Search', type: 'submit', inForm: true }))).toBe(false)
    expect(isConsequential(act({ action: 'press_enter' }), el({ tag: 'input', type: 'search', name: 'q', inForm: true }))).toBe(false)
    expect(isConsequential(act({ action: 'type', text: 'iPhone 17' }), el({ tag: 'input' }))).toBe(false)
    expect(isConsequential(act({ action: 'navigate', url: 'amazon.in' }), undefined)).toBe(false)
  })

  it('snapshot text for the model lists numbered elements', () => {
    const s = snapshotForModel({ url: 'https://x.in', title: 'Shop', text: 'Hello', elements: [el({ i: 0, tag: 'a', text: 'Deals', href: '/deals' }), el({ i: 1, tag: 'input', type: 'search', name: 'q', placeholder: 'Search' })] })
    expect(s).toContain('[0] <a> "Deals" href=/deals')
    expect(s).toContain('[1] <input type=search> name=q placeholder="Search"')
  })
})
