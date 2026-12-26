/**
 * Phone device actions. The Brain can't touch the phone, so each tool queues a DeviceAction; the app shows it, the
 * owner confirms with one tap (that tap is the approval), and the app reports back. WhatsApp/SMS/email are drafts:
 * the message opens prefilled and the owner presses send. Risk labels say what the action does, for audit and UI.
 */
import type { DeviceAction, DeviceActionKind, Risk } from '../../../shared/protocol'
import type { RunContext, Tool, ToolResult } from '../contracts'
import { clip } from './lib/ctx'
import { DEFAULT_TZ, formatLocal, parseDateTime, safeTz } from './lib/time'

type Params = DeviceAction['params']

/** Indian numbers by default: 10 digits → +91; keeps an explicit +country code. */
export function normalizePhone(raw: unknown): string | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined
  const s = String(raw).trim()
  const plus = s.startsWith('+')
  const digits = s.replace(/\D/g, '')
  if (digits.length < 6 || digits.length > 15) return undefined
  if (plus) return `+${digits}`
  if (digits.length === 10) return `+91${digits}`
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`
  return `+${digits}`
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

function result(r: Awaited<ReturnType<RunContext['requestDeviceAction']>>, what: string): ToolResult {
  switch (r.status) {
    case 'done':
      return { content: `Done on the owner's phone: ${what}.${r.detail ? ` (${r.detail})` : ''}`, display: 'Done on your phone' }
    case 'dismissed':
      return { content: `The owner dismissed "${what}" on their phone. Do not retry; ask if they want something different.`, display: 'You dismissed it' }
    case 'failed':
      return { content: `The phone could not do "${what}": ${r.detail ?? 'unknown error'}.`, isError: true, display: 'Failed on your phone' }
    default:
      return { content: `Sent to the owner's phone: ${what}. It will happen when they tap to confirm in PocketMind.`, display: 'Waiting on your phone' }
  }
}

interface DeviceToolDef {
  name: string
  kind: DeviceActionKind
  risk: Risk
  description: string
  parameters: Record<string, unknown>
  /** returns [title, params] or an error string */
  build(args: Record<string, unknown>, tz: string): [string, Params] | string
}

const DEFS: DeviceToolDef[] = [
  {
    name: 'create_reminder',
    kind: 'reminder',
    risk: 'draft',
    description: "Add a reminder to the owner's iPhone Reminders (optionally due at a time, in the owner's time zone).",
    parameters: {
      type: 'object',
      required: ['title'],
      properties: { title: { type: 'string' }, notes: { type: 'string' }, due: { type: 'string', description: 'local time "YYYY-MM-DDTHH:MM"' } },
    },
    build(a, tz) {
      const title = str(a.title)
      if (!title) return 'title is required'
      const dueAt = a.due ? parseDateTime(a.due, tz) : undefined
      if (a.due && dueAt === undefined) return `could not read due time "${String(a.due)}" (use YYYY-MM-DDTHH:MM)`
      return [`Reminder: ${title}${dueAt ? ` (${formatLocal(dueAt, tz)})` : ''}`, { title, notes: str(a.notes), dueAt }]
    },
  },
  {
    name: 'add_calendar_event',
    kind: 'calendar_event',
    risk: 'draft',
    description: "Add an event to the calendar on the owner's phone (works without Google). Times are local.",
    parameters: {
      type: 'object',
      required: ['title', 'start'],
      properties: {
        title: { type: 'string' },
        start: { type: 'string', description: 'local "YYYY-MM-DDTHH:MM"' },
        end: { type: 'string', description: 'default start + 1 hour' },
        location: { type: 'string' },
        notes: { type: 'string' },
      },
    },
    build(a, tz) {
      const title = str(a.title)
      const startAt = parseDateTime(a.start, tz)
      if (!title || startAt === undefined) return 'title and a valid start ("YYYY-MM-DDTHH:MM") are required'
      const endAt = parseDateTime(a.end, tz) ?? startAt + 3_600_000
      if (endAt <= startAt) return 'end must be after start'
      return [`Event: ${title}, ${formatLocal(startAt, tz)}`, { title, startAt, endAt, location: str(a.location), notes: str(a.notes) }]
    },
  },
  {
    name: 'run_shortcut',
    kind: 'run_shortcut',
    risk: 'act',
    description: "Run one of the owner's Apple Shortcuts by its exact name, with optional text input.",
    parameters: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, input: { type: 'string' } } },
    build(a) {
      const name = str(a.name)
      if (!name) return 'name is required'
      return [`Run shortcut "${name}"`, { name, input: str(a.input) }]
    },
  },
  {
    name: 'open_url',
    kind: 'open_url',
    risk: 'read',
    description: 'Open a link on the owner\'s phone (a web page, a maps search, an app deep link).',
    parameters: { type: 'object', required: ['url'], properties: { url: { type: 'string' } } },
    build(a) {
      const url = str(a.url)
      if (!url || !/^[a-z][a-z0-9+.-]*:/i.test(url)) return 'a full URL with scheme is required (https://…, maps://…)'
      if (/^(javascript|data|file):/i.test(url)) return 'that kind of URL is not allowed'
      return [`Open ${clip(url, 80)}`, { url }]
    },
  },
  {
    name: 'draft_whatsapp',
    kind: 'whatsapp',
    risk: 'draft',
    description: 'Open WhatsApp with a prefilled message (to a number, or let the owner pick the chat). The owner presses send.',
    parameters: { type: 'object', required: ['text'], properties: { text: { type: 'string' }, phone: { type: 'string', description: 'with country code; Indian 10-digit numbers get +91' } } },
    build(a) {
      const text = str(a.text)
      if (!text) return 'text is required'
      const phone = a.phone ? normalizePhone(a.phone) : undefined
      if (a.phone && !phone) return `"${String(a.phone)}" is not a valid phone number`
      return [`WhatsApp${phone ? ` to ${phone}` : ''}: "${clip(text, 60)}"`, { text, phone }]
    },
  },
  {
    name: 'draft_sms',
    kind: 'sms',
    risk: 'draft',
    description: 'Open Messages with a prefilled SMS/iMessage. The owner presses send.',
    parameters: { type: 'object', required: ['phone', 'text'], properties: { phone: { type: 'string' }, text: { type: 'string' } } },
    build(a) {
      const text = str(a.text)
      const phone = normalizePhone(a.phone)
      if (!text || !phone) return 'a valid phone and text are required'
      return [`SMS to ${phone}: "${clip(text, 60)}"`, { phone, text }]
    },
  },
  {
    name: 'call_phone',
    kind: 'call',
    risk: 'act',
    description: 'Start a phone call from the owner\'s iPhone (they confirm before it dials).',
    parameters: { type: 'object', required: ['phone'], properties: { phone: { type: 'string' } } },
    build(a) {
      const phone = normalizePhone(a.phone)
      if (!phone) return 'a valid phone number is required'
      return [`Call ${phone}`, { phone }]
    },
  },
  {
    name: 'compose_email_on_phone',
    kind: 'email_compose',
    risk: 'draft',
    description: "Open the phone's Mail app with a drafted email (use when Gmail isn't connected). The owner presses send.",
    parameters: { type: 'object', required: ['to', 'subject', 'body'], properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } } },
    build(a) {
      const to = str(a.to)
      if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+(,\s*[^\s@]+@[^\s@]+\.[^\s@]+)*$/.test(to)) return 'a valid "to" email is required'
      return [`Email to ${to}: ${clip(str(a.subject) ?? '', 60)}`, { to, subject: str(a.subject) ?? '', body: str(a.body) ?? '' }]
    },
  },
  {
    name: 'copy_to_clipboard',
    kind: 'copy',
    risk: 'read',
    description: "Copy text to the owner's phone clipboard.",
    parameters: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } },
    build(a) {
      const text = typeof a.text === 'string' ? a.text : undefined
      if (!text) return 'text is required'
      return [`Copy "${clip(text, 50)}"`, { text }]
    },
  },
  {
    name: 'set_alarm',
    kind: 'alarm',
    risk: 'draft',
    description: 'Set an alarm on the owner\'s phone at a local time ("07:00" today/tomorrow, or "YYYY-MM-DDTHH:MM").',
    parameters: { type: 'object', required: ['time'], properties: { time: { type: 'string' }, label: { type: 'string' } } },
    build(a) {
      const time = str(a.time)
      if (!time || !/^(\d{1,2}:\d{2}|\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2})$/.test(time)) return 'time must be "HH:MM" or "YYYY-MM-DDTHH:MM"'
      return [`Alarm ${time}${str(a.label) ? ` — ${str(a.label)}` : ''}`, { time, label: str(a.label) }]
    },
  },
]

export function deviceTools(): Tool[] {
  return DEFS.map((d) => ({
    name: d.name,
    description: d.description,
    parameters: d.parameters,
    risk: d.risk,
    title: (args) => {
      const r = d.build(args, DEFAULT_TZ)
      return typeof r === 'string' ? d.name : r[0]
    },
    // approval card for draft/act actions (core's loop asks before run); the phone then just does it
    preview: (args) => {
      const r = d.build(args, DEFAULT_TZ)
      if (typeof r === 'string') return `${d.description}\n\n(${r})`
      const lines = Object.entries(r[1])
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => `**${k}:** ${typeof v === 'number' && /At$/.test(k) ? formatLocal(v, DEFAULT_TZ) : String(v)}`)
      return `On your phone: **${r[0]}**\n\n${lines.join('\n')}`
    },
    async run(args, ctx) {
      const built = d.build(args, safeTz(ctx.settings().timezone))
      if (typeof built === 'string') return { content: `Can't do that: ${built}.`, isError: true }
      const [title, params] = built
      // strip undefined so the app gets clean params
      const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined)) as Params
      const r = await ctx.requestDeviceAction(d.kind, title, clean)
      return result(r, title)
    },
  }))
}

export const DEVICE_DEFS = DEFS
