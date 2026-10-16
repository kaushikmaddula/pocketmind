/**
 * Google (OAuth 2.0, offline access): Gmail search/read/draft/send, Calendar list/free slots/create, Drive search/read.
 * The owner creates the OAuth client (docs/GOOGLE-SETUP.md); the Brain keeps the refresh token encrypted.
 */
import { BrainError, type Db, type Env, type Kv, type RunContext, type Tool } from '../contracts'
import { formatLocal, isoInZone, localDayRange, parseDateTime, safeTz, zonedParts, zonedToUtc } from '../agents/lib/time'
import { randomToken } from './crypto'
import { apiFetch, apiJson, argList, argNum, argStr, safeTool, truncate } from './lib'
import { getSecret, isConnected, markError, updateSecret } from './store'

const P = 'Google'
export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/drive.readonly',
]

export interface GoogleSecret {
  accessToken: string
  refreshToken: string
  expiresAt: number
  scope?: string
  email?: string
}

// ───────────── OAuth ─────────────

export function redirectUri(env: Env): string {
  if (!env.PUBLIC_URL) throw new BrainError('bad_request', 'PUBLIC_URL is not set on the Brain, so Google cannot redirect back', false, 400)
  return `${env.PUBLIC_URL.replace(/\/$/, '')}/v1/connectors/google/oauth/callback`
}

function requireClient(env: Env): { id: string; secret: string } {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new BrainError('bad_request', 'Google is not set up yet: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the Brain (see docs/GOOGLE-SETUP.md)', false, 400)
  }
  return { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET }
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  let s = ''
  for (const b of digest) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const STATE_TTL = 10 * 60_000

export async function googleAuthUrl(env: Env, kv: Kv, now: number): Promise<string> {
  const client = requireClient(env)
  const state = randomToken(24)
  const verifier = randomToken(48)
  kv.put(`oauth:${state}`, { connector: 'google', verifier, createdAt: now })
  const q = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri(env),
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: 'S256',
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`
}

interface TokenResponse {
  access_token: string
  expires_in: number
  refresh_token?: string
  scope?: string
  id_token?: string
}

/** Exchanges the callback code; returns what to store. Throws a readable error for every failure mode. */
export async function googleCallback(env: Env, kv: Kv, params: URLSearchParams, now: number) {
  const error = params.get('error')
  if (error) throw new BrainError('bad_request', error === 'access_denied' ? 'You cancelled the Google sign-in.' : `Google said: ${error}`, false, 400)
  const state = params.get('state') ?? ''
  const code = params.get('code') ?? ''
  const saved = state ? kv.get<{ connector: string; verifier: string; createdAt: number }>(`oauth:${state}`) : undefined
  if (state) kv.delete(`oauth:${state}`)
  if (!saved || saved.connector !== 'google' || now - saved.createdAt > STATE_TTL) {
    throw new BrainError('bad_request', 'This sign-in link expired or was already used. Start again from the app.', false, 400)
  }
  if (!code) throw new BrainError('bad_request', 'Google did not return a code', false, 400)
  const client = requireClient(env)
  const tok = await apiJson<TokenResponse>(P, 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    rawBody: new URLSearchParams({
      code,
      client_id: client.id,
      client_secret: client.secret,
      redirect_uri: redirectUri(env),
      grant_type: 'authorization_code',
      code_verifier: saved.verifier,
    }).toString(),
  })
  if (!tok.refresh_token) {
    throw new BrainError('bad_request', 'Google did not grant offline access. Remove PocketMind at myaccount.google.com/permissions and connect again.', false, 400)
  }
  const info = await apiJson<{ email?: string }>(P, 'https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${tok.access_token}` } })
  const secret: GoogleSecret = {
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    expiresAt: now + tok.expires_in * 1000,
    scope: tok.scope,
    email: info.email,
  }
  const granted = new Set((tok.scope ?? '').split(' '))
  const missing = GOOGLE_SCOPES.filter((s) => s.startsWith('https://') && !granted.has(s))
  return { secret, account: info.email ?? 'Google account', meta: { email: info.email, missingScopes: missing } }
}

/** Valid access token, refreshing (and saving) when it is about to expire. */
export async function googleToken(ctx: { env: Env; db: Db; now(): Date }): Promise<string> {
  const s = await getSecret<GoogleSecret>(ctx.env, ctx.db, 'google')
  const now = ctx.now().getTime()
  if (s.expiresAt - 60_000 > now) return s.accessToken
  const client = requireClient(ctx.env)
  try {
    const tok = await apiJson<TokenResponse>(P, 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      rawBody: new URLSearchParams({ client_id: client.id, client_secret: client.secret, refresh_token: s.refreshToken, grant_type: 'refresh_token' }).toString(),
    })
    const next: GoogleSecret = { ...s, accessToken: tok.access_token, expiresAt: now + tok.expires_in * 1000, refreshToken: tok.refresh_token ?? s.refreshToken }
    await updateSecret(ctx.env, ctx.db, 'google', next, now)
    return next.accessToken
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/invalid_grant/i.test(msg)) {
      markError(ctx.db, 'google', 'Google access expired or was revoked — reconnect Google', now)
      throw new BrainError('tool_error', 'Google access expired or was revoked. Ask the owner to reconnect Google in Settings → Connectors.')
    }
    throw err
  }
}

type GCtx = { env: Env; db: Db; now(): Date; signal?: AbortSignal }

async function g<T>(ctx: GCtx, url: string, init: Parameters<typeof apiJson>[2] = {}): Promise<T> {
  const token = await googleToken(ctx)
  return apiJson<T>(P, url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` } }, ctx.signal)
}

// ───────────── Gmail ─────────────

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'

export interface MailSummary {
  id: string
  threadId: string
  from: string
  subject: string
  date: string
  snippet: string
  unread: boolean
}

interface GmailMessage {
  id: string
  threadId: string
  snippet?: string
  labelIds?: string[]
  payload?: GmailPart
  internalDate?: string
}
interface GmailPart {
  mimeType?: string
  filename?: string
  headers?: { name: string; value: string }[]
  body?: { data?: string; size?: number; attachmentId?: string }
  parts?: GmailPart[]
}

const header = (p: GmailPart | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''

export function decodeB64Url(data: string): string {
  const b64 = data.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

export function encodeB64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Prefers text/plain; falls back to stripped HTML. Lists attachment names. */
export function messageText(payload: GmailPart | undefined): { text: string; attachments: string[] } {
  const plain: string[] = []
  const html: string[] = []
  const attachments: string[] = []
  const walk = (p: GmailPart | undefined) => {
    if (!p) return
    if (p.filename && p.body?.attachmentId) attachments.push(p.filename)
    else if (p.mimeType === 'text/plain' && p.body?.data) plain.push(decodeB64Url(p.body.data))
    else if (p.mimeType === 'text/html' && p.body?.data) html.push(decodeB64Url(p.body.data))
    p.parts?.forEach(walk)
  }
  walk(payload)
  const text = plain.length ? plain.join('\n') : htmlToText(html.join('\n'))
  return { text: text.trim(), attachments }
}

export async function gmailSearch(ctx: GCtx, q: string, max = 10): Promise<MailSummary[]> {
  const list = await g<{ messages?: { id: string }[] }>(ctx, `${GMAIL}/messages?q=${encodeURIComponent(q)}&maxResults=${max}`)
  const ids = (list.messages ?? []).map((m) => m.id)
  const msgs = await Promise.all(
    ids.map((id) => g<GmailMessage>(ctx, `${GMAIL}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`)),
  )
  return msgs.map((m) => ({
    id: m.id,
    threadId: m.threadId,
    from: header(m.payload, 'From'),
    subject: header(m.payload, 'Subject') || '(no subject)',
    date: header(m.payload, 'Date'),
    snippet: m.snippet ?? '',
    unread: m.labelIds?.includes('UNREAD') ?? false,
  }))
}

export function formatMail(list: MailSummary[]): string {
  if (!list.length) return 'No matching emails.'
  return list.map((m) => `- ${m.unread ? '🔵 ' : ''}**${m.subject}** — ${m.from} (${m.date}) [id ${m.id}]\n  ${truncate(m.snippet, 200)}`).join('\n')
}

/** RFC 2047 for non-ASCII subjects. */
function encodeHeader(v: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7F]*$/.test(v) ? v : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(v)))}?=`
}

export function buildMime(m: { to: string; cc?: string; subject: string; body: string; inReplyTo?: string; references?: string }): string {
  const lines = [`To: ${m.to}`]
  if (m.cc) lines.push(`Cc: ${m.cc}`)
  lines.push(`Subject: ${encodeHeader(m.subject)}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: 8bit')
  if (m.inReplyTo) lines.push(`In-Reply-To: ${m.inReplyTo}`, `References: ${m.references ?? m.inReplyTo}`)
  return `${lines.join('\r\n')}\r\n\r\n${m.body.replace(/\r?\n/g, '\r\n')}`
}

async function replyHeaders(ctx: GCtx, messageId: string) {
  const m = await g<GmailMessage>(ctx, `${GMAIL}/messages/${messageId}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=Subject&metadataHeaders=From`)
  const mid = header(m.payload, 'Message-ID')
  return { threadId: m.threadId, inReplyTo: mid, references: [header(m.payload, 'References'), mid].filter(Boolean).join(' '), subject: header(m.payload, 'Subject'), from: header(m.payload, 'From') }
}

// ───────────── Calendar ─────────────

const CAL = 'https://www.googleapis.com/calendar/v3'

export interface CalEvent {
  id: string
  summary?: string
  location?: string
  htmlLink?: string
  start: { dateTime?: string; date?: string }
  end: { dateTime?: string; date?: string }
  attendees?: { email: string; responseStatus?: string; self?: boolean }[]
  hangoutLink?: string
  status?: string
}

export async function listEvents(ctx: GCtx, timeMin: number, timeMax: number, max = 25): Promise<CalEvent[]> {
  const q = new URLSearchParams({ timeMin: new Date(timeMin).toISOString(), timeMax: new Date(timeMax).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: String(max) })
  return (await g<{ items?: CalEvent[] }>(ctx, `${CAL}/calendars/primary/events?${q}`)).items?.filter((e) => e.status !== 'cancelled') ?? []
}

export function formatEvents(events: CalEvent[], tz: string): string {
  if (!events.length) return 'Nothing on the calendar.'
  return events
    .map((e) => {
      const allDay = !!e.start.date
      const start = allDay ? `${e.start.date} (all day)` : formatLocal(Date.parse(e.start.dateTime ?? ''), tz)
      const end = !allDay && e.end.dateTime ? `–${formatLocal(Date.parse(e.end.dateTime), tz, { date: false })}` : ''
      const who = e.attendees?.filter((a) => !a.self).map((a) => a.email).slice(0, 4).join(', ')
      return `- ${start}${end}: **${e.summary ?? '(no title)'}**${e.location ? ` @ ${e.location}` : ''}${who ? ` with ${who}` : ''}${e.hangoutLink ? ` ${e.hangoutLink}` : ''}`
    })
    .join('\n')
}

/** Free slots ≥ minutes inside working hours, given busy intervals. Pure, for testing. */
export function freeSlots(busy: { start: number; end: number }[], range: { start: number; end: number }, tz: string, minutes: number, hours = { from: 9, to: 19 }): { start: number; end: number }[] {
  const sorted = [...busy].sort((a, b) => a.start - b.start)
  const out: { start: number; end: number }[] = []
  let day = localDayRange(range.start, tz)
  for (let guard = 0; guard < 62 && day.start < range.end; guard++) {
    const p = zonedParts(day.start + 3 * 3_600_000, tz)
    const ws = Math.max(range.start, zonedToUtc(p.year, p.month, p.day, hours.from, 0, tz) ?? day.start)
    const we = Math.min(range.end, zonedToUtc(p.year, p.month, p.day, hours.to, 0, tz) ?? day.end)
    let cursor = ws
    for (const b of sorted) {
      if (b.end <= cursor || b.start >= we) continue
      if (b.start - cursor >= minutes * 60_000) out.push({ start: cursor, end: b.start })
      cursor = Math.max(cursor, b.end)
    }
    if (we - cursor >= minutes * 60_000) out.push({ start: cursor, end: we })
    day = localDayRange(day.start, tz, 1)
  }
  return out
}

// ───────────── Drive ─────────────

const DRIVE = 'https://www.googleapis.com/drive/v3'

interface DriveFile {
  id: string
  name: string
  mimeType: string
  modifiedTime?: string
  webViewLink?: string
  size?: string
}

const EXPORTS: Record<string, string> = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
  'application/vnd.google-apps.presentation': 'text/plain',
}

// ───────────── tools ─────────────

const available = (ctx: RunContext) => isConnected(ctx.db, 'google')
const tzOf = (ctx: RunContext) => safeTz(ctx.settings().timezone)

export function googleTools(): Tool[] {
  const tools: Tool[] = [
    {
      name: 'gmail_search',
      description: 'Search the owner\'s Gmail with Gmail query syntax (e.g. "is:unread is:important newer_than:2d", "from:amazon.in invoice"). Returns sender, subject, date, snippet and id.',
      parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string' }, max: { type: 'number', description: 'default 10, max 25' } } },
      risk: 'read',
      title: (a) => `Searching Gmail: ${a.query}`,
      available,
      async run(args, ctx) {
        const list = await gmailSearch(ctx, argStr(args, 'query'), argNum(args, 'max', 10, 1, 25))
        return { content: formatMail(list), display: `${list.length} emails` }
      },
    },
    {
      name: 'gmail_read',
      description: 'Read one email (or its whole thread) by id from gmail_search.',
      parameters: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, thread: { type: 'boolean', description: 'read the whole thread' } } },
      risk: 'read',
      title: () => 'Reading an email',
      available,
      async run(args, ctx) {
        const id = argStr(args, 'id')
        const messages = args.thread
          ? (await g<{ messages: GmailMessage[] }>(ctx, `${GMAIL}/threads/${id}?format=full`).catch(async () => {
              const m = await g<GmailMessage>(ctx, `${GMAIL}/messages/${id}?format=full`)
              return g<{ messages: GmailMessage[] }>(ctx, `${GMAIL}/threads/${m.threadId}?format=full`)
            })).messages
          : [await g<GmailMessage>(ctx, `${GMAIL}/messages/${id}?format=full`)]
        const parts = messages.map((m) => {
          const { text, attachments } = messageText(m.payload)
          return [
            `**From:** ${header(m.payload, 'From')}`,
            `**To:** ${header(m.payload, 'To')}`,
            `**Date:** ${header(m.payload, 'Date')}`,
            `**Subject:** ${header(m.payload, 'Subject')}`,
            attachments.length ? `**Attachments:** ${attachments.join(', ')}` : '',
            '',
            truncate(text, 6000 / messages.length),
          ]
            .filter((l) => l !== '')
            .join('\n')
        })
        return { content: parts.join('\n\n---\n\n') }
      },
    },
    {
      name: 'gmail_draft',
      description: 'Create a Gmail draft (new email or a reply). The owner sees and can edit it first; nothing is sent.',
      parameters: {
        type: 'object',
        required: ['to', 'subject', 'body'],
        properties: {
          to: { type: 'string' },
          cc: { type: 'string' },
          subject: { type: 'string' },
          body: { type: 'string', description: 'plain text' },
          replyToId: { type: 'string', description: 'message id to reply to (keeps the thread)' },
        },
      },
      risk: 'draft',
      title: (a) => `Drafting an email to ${a.to}`,
      preview: (a) => mailPreview(a, 'draft'),
      editable: (a) => ({ to: String(a.to ?? ''), cc: String(a.cc ?? ''), subject: String(a.subject ?? ''), body: String(a.body ?? '') }),
      available,
      async run(args, ctx) {
        return sendOrDraft(args, ctx, 'draft')
      },
    },
    {
      name: 'gmail_send',
      description: 'Send an email from the owner\'s Gmail. Always needs the owner\'s approval.',
      parameters: {
        type: 'object',
        required: ['to', 'subject', 'body'],
        properties: { to: { type: 'string' }, cc: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' }, replyToId: { type: 'string' } },
      },
      risk: 'act',
      title: (a) => `Sending an email to ${a.to}`,
      preview: (a) => mailPreview(a, 'send'),
      editable: (a) => ({ to: String(a.to ?? ''), cc: String(a.cc ?? ''), subject: String(a.subject ?? ''), body: String(a.body ?? '') }),
      available,
      async run(args, ctx) {
        return sendOrDraft(args, ctx, 'send')
      },
    },
    {
      name: 'calendar_list',
      description: "List events on the owner's Google Calendar. Defaults to today; dates are in the owner's time zone.",
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'start, e.g. "2026-10-17" or "2026-10-17T09:00" (local)' },
          to: { type: 'string', description: 'end (exclusive)' },
          days: { type: 'number', description: 'alternative to "to": number of days from "from" (default 1)' },
        },
      },
      risk: 'read',
      title: () => 'Checking your calendar',
      available,
      async run(args, ctx) {
        const tz = tzOf(ctx)
        const range = rangeFrom(args, ctx, tz)
        const events = await listEvents(ctx, range.start, range.end, 50)
        return { content: formatEvents(events, tz), display: `${events.length} events` }
      },
    },
    {
      name: 'calendar_free_slots',
      description: 'Find free slots of a given length in the owner\'s calendar (working hours 09:00–19:00 local unless told otherwise).',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string' },
          days: { type: 'number', description: 'default 3' },
          minutes: { type: 'number', description: 'slot length, default 30' },
          startHour: { type: 'number' },
          endHour: { type: 'number' },
        },
      },
      risk: 'read',
      title: () => 'Finding free time',
      available,
      async run(args, ctx) {
        const tz = tzOf(ctx)
        const range = rangeFrom({ ...args, days: args.days ?? 3 }, ctx, tz)
        const fb = await g<{ calendars: Record<string, { busy: { start: string; end: string }[] }> }>(ctx, `${CAL}/freeBusy`, {
          method: 'POST',
          body: { timeMin: new Date(range.start).toISOString(), timeMax: new Date(range.end).toISOString(), timeZone: tz, items: [{ id: 'primary' }] },
        })
        const busy = (fb.calendars.primary?.busy ?? []).map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }))
        const slots = freeSlots(busy, range, tz, argNum(args, 'minutes', 30, 5, 600), { from: argNum(args, 'startHour', 9, 0, 23), to: argNum(args, 'endHour', 19, 1, 24) })
        const content = slots.length
          ? slots.slice(0, 20).map((s) => `- ${formatLocal(s.start, tz)} – ${formatLocal(s.end, tz, { date: false })}`).join('\n')
          : 'No free slots of that length.'
        return { content, display: `${slots.length} free slots` }
      },
    },
    {
      name: 'calendar_create_event',
      description: "Create an event on the owner's Google Calendar (invites attendees if given). Needs approval.",
      parameters: {
        type: 'object',
        required: ['title', 'start'],
        properties: {
          title: { type: 'string' },
          start: { type: 'string', description: 'local time, e.g. "2026-10-17T15:00"' },
          end: { type: 'string', description: 'default start + 30 min' },
          location: { type: 'string' },
          description: { type: 'string' },
          attendees: { type: 'array', items: { type: 'string' }, description: 'emails' },
          meet: { type: 'boolean', description: 'add a Google Meet link' },
        },
      },
      risk: 'act',
      title: (a) => `Adding "${a.title}" to your calendar`,
      preview: (a) => {
        const attendees = argList(a, 'attendees')
        return [
          `Add to Google Calendar: **${String(a.title ?? '')}**`,
          `${String(a.start ?? '')}${a.end ? ` – ${String(a.end)}` : ' (30 min)'} (your time zone)`,
          a.location ? `📍 ${String(a.location)}` : '',
          attendees.length ? `Invites will be emailed to: ${attendees.join(', ')}` : '',
          a.meet ? 'With a Google Meet link' : '',
          a.description ? `\n${String(a.description)}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      },
      editable: (a) => ({ title: String(a.title ?? ''), description: String(a.description ?? '') }),
      available,
      async run(args, ctx) {
        const tz = tzOf(ctx)
        const start = parseDateTime(args.start, tz)
        if (start === undefined) return { content: `Could not understand start time "${String(args.start)}". Use YYYY-MM-DDTHH:MM.`, isError: true }
        const end = parseDateTime(args.end, tz) ?? start + 30 * 60_000
        if (end <= start) return { content: 'End must be after start.', isError: true }
        const attendees = argList(args, 'attendees')
        const body: Record<string, unknown> = {
          summary: argStr(args, 'title'),
          description: argStr(args, 'description', false) || undefined,
          location: argStr(args, 'location', false) || undefined,
          start: { dateTime: isoInZone(start, tz), timeZone: tz },
          end: { dateTime: isoInZone(end, tz), timeZone: tz },
          attendees: attendees.map((email) => ({ email })),
        }
        if (args.meet) body.conferenceData = { createRequest: { requestId: randomToken(8), conferenceSolutionKey: { type: 'hangoutsMeet' } } }
        const q = `sendUpdates=${attendees.length ? 'all' : 'none'}${args.meet ? '&conferenceDataVersion=1' : ''}`
        const ev = await g<CalEvent>(ctx, `${CAL}/calendars/primary/events?${q}`, { method: 'POST', body })
        return { content: `Created: ${ev.summary} on ${formatLocal(start, tz)}–${formatLocal(end, tz, { date: false })} ${ev.htmlLink ?? ''}${ev.hangoutLink ? ` Meet: ${ev.hangoutLink}` : ''}`, display: 'Event created' }
      },
    },
    {
      name: 'drive_search',
      description: "Search the owner's Google Drive by text (or a raw Drive query like \"name contains 'invoice'\").",
      parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string' }, max: { type: 'number' } } },
      risk: 'read',
      title: (a) => `Searching Drive: ${a.query}`,
      available,
      async run(args, ctx) {
        const raw = argStr(args, 'query')
        const q = /\b(contains|=|in parents|mimeType)\b/.test(raw) ? raw : `fullText contains '${raw.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
        const params = new URLSearchParams({ q: `${q} and trashed = false`, pageSize: String(argNum(args, 'max', 10, 1, 30)), fields: 'files(id,name,mimeType,modifiedTime,webViewLink,size)' })
        const { files } = await g<{ files: DriveFile[] }>(ctx, `${DRIVE}/files?${params}`)
        const content = files.length ? files.map((f) => `- **${f.name}** (${f.mimeType.replace('application/vnd.google-apps.', 'google ')}, modified ${f.modifiedTime?.slice(0, 10)}) [id ${f.id}] ${f.webViewLink ?? ''}`).join('\n') : 'No files found.'
        return { content, display: `${files.length} files` }
      },
    },
    {
      name: 'drive_read',
      description: 'Read a Google Doc, Sheet (as CSV), Slides deck or text file from Drive by id.',
      parameters: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      risk: 'read',
      title: () => 'Reading a Drive file',
      available,
      async run(args, ctx) {
        const id = argStr(args, 'id')
        const f = await g<DriveFile>(ctx, `${DRIVE}/files/${encodeURIComponent(id)}?fields=id,name,mimeType,size,webViewLink`)
        const token = await googleToken(ctx)
        const exportAs = EXPORTS[f.mimeType]
        let url: string
        if (exportAs) url = `${DRIVE}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent(exportAs)}`
        else if (/^text\/|json|xml|csv|markdown/.test(f.mimeType)) url = `${DRIVE}/files/${encodeURIComponent(id)}?alt=media`
        else return { content: `"${f.name}" is a ${f.mimeType} file; only Docs, Sheets, Slides and text files can be read here. Link: ${f.webViewLink ?? ''}`, isError: true }
        const res = await apiFetch(P, url, { headers: { authorization: `Bearer ${token}`, accept: '*/*' } }, ctx.signal)
        return { content: `# ${f.name}\n\n${truncate(await res.text(), 7500)}`, display: f.name }
      },
    },
  ]
  return tools.map(safeTool)
}

function rangeFrom(args: Record<string, unknown>, ctx: RunContext, tz: string): { start: number; end: number } {
  const now = ctx.now().getTime()
  const start = parseDateTime(args.from, tz) ?? localDayRange(now, tz).start
  const days = argNum(args, 'days', 1, 1, 31)
  const end = parseDateTime(args.to, tz) ?? start + days * 86_400_000
  return { start, end: Math.max(end, start + 60_000) }
}

function mailPreview(a: Record<string, unknown>, mode: 'draft' | 'send'): string {
  const head = mode === 'send' ? 'Send this email from your Gmail:' : 'Save this as a Gmail draft (nothing is sent):'
  return `${head}\n\n**To:** ${String(a.to ?? '')}${a.cc ? `\n**Cc:** ${String(a.cc)}` : ''}\n**Subject:** ${String(a.subject ?? '')}${a.replyToId ? '\n(reply in the same thread)' : ''}\n\n${String(a.body ?? '')}`
}

async function sendOrDraft(args: Record<string, unknown>, ctx: RunContext, mode: 'draft' | 'send') {
  const replyToId = argStr(args, 'replyToId', false)
  const reply = replyToId ? await replyHeaders(ctx, replyToId) : undefined
  const subject = argStr(args, 'subject', false) || (reply ? (/^re:/i.test(reply.subject) ? reply.subject : `Re: ${reply.subject}`) : '')
  const to = argStr(args, 'to')
  const cc = argStr(args, 'cc', false)
  const body = argStr(args, 'body')
  const raw = encodeB64Url(buildMime({ to, cc: cc || undefined, subject, body, inReplyTo: reply?.inReplyTo || undefined, references: reply?.references }))
  if (mode === 'draft') {
    const d = await g<{ id: string; message: { id: string } }>(ctx, `${GMAIL}/drafts`, { method: 'POST', body: { message: { raw, ...(reply ? { threadId: reply.threadId } : {}) } } })
    return { content: `Draft saved in Gmail (draft id ${d.id}). The owner can send it from Gmail.`, display: 'Draft saved' }
  }
  const m = await g<{ id: string; threadId: string }>(ctx, `${GMAIL}/messages/send`, { method: 'POST', body: { raw, ...(reply ? { threadId: reply.threadId } : {}) } })
  return { content: `Sent (message id ${m.id}).`, display: 'Email sent' }
}

/** For the briefing: today's events + important unread mail, each optional. */
export async function googleBriefingData(ctx: RunContext): Promise<{ events?: string; mail?: string; error?: string }> {
  if (!isConnected(ctx.db, 'google')) return {}
  const tz = tzOf(ctx)
  const day = localDayRange(ctx.now().getTime(), tz)
  try {
    const [events, mail] = await Promise.all([listEvents(ctx, day.start, day.end, 30), gmailSearch(ctx, 'is:unread is:important newer_than:1d -category:promotions -category:social', 8)])
    return { events: formatEvents(events, tz), mail: formatMail(mail) }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}
