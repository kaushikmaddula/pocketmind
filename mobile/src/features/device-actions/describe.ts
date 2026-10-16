/**
 * Human descriptions of device actions for the confirm sheet: what exactly will happen, field by field.
 * Pure (no native imports) so it can be unit-tested.
 */
import type { DeviceAction, DeviceActionKind } from '@shared/protocol'
import type { IconName } from '@/components/icon'

export const DEVICE_ACTION_ICON: Record<DeviceActionKind, IconName> = {
  reminder: 'checklist',
  calendar_event: 'calendar.badge.plus',
  open_url: 'safari',
  run_shortcut: 'square.stack.3d.up',
  whatsapp: 'message',
  sms: 'message.fill',
  call: 'phone',
  email_compose: 'envelope',
  copy: 'doc.on.doc',
  share: 'square.and.arrow.up',
  alarm: 'alarm',
}

export const DEVICE_ACTION_VERB: Record<DeviceActionKind, string> = {
  reminder: 'Add reminder',
  calendar_event: 'Add to calendar',
  open_url: 'Open link',
  run_shortcut: 'Run shortcut',
  whatsapp: 'Open WhatsApp',
  sms: 'Open Messages',
  call: 'Call',
  email_compose: 'Write email',
  copy: 'Copy',
  share: 'Share',
  alarm: 'Set alarm',
}

export function str(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  return String(v)
}

/** epoch ms, ISO string or numeric string → Date */
export function toDate(v: unknown): Date | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const n = typeof v === 'number' ? v : /^\d+$/.test(String(v)) ? Number(v) : Date.parse(String(v))
  return Number.isFinite(n) ? new Date(n) : undefined
}

export function formatWhen(d: Date | undefined, now = new Date()): string | undefined {
  if (!d) return undefined
  const sameDay = d.toDateString() === now.toDateString()
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  const day = sameDay ? 'Today' : d.toDateString() === tomorrow.toDateString() ? 'Tomorrow' : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
  return `${day}, ${time}`
}

/** "06:30" → next Date at that local time (today if still ahead, else tomorrow). */
export function nextTimeOfDay(hhmm: string, now = new Date()): Date | undefined {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim())
  if (!m) return undefined
  const d = new Date(now)
  d.setHours(Number(m[1]), Number(m[2]), 0, 0)
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1)
  return d
}

/** Only digits and a leading + survive (WhatsApp/SMS/tel links). */
export function cleanPhone(v: unknown): string | undefined {
  const s = str(v)
  if (!s) return undefined
  const cleaned = s.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '')
  return cleaned.replace(/\+/g, '').length >= 3 ? cleaned : undefined
}

export interface Field {
  label: string
  value: string
}

export function describeAction(a: DeviceAction, now = new Date()): Field[] {
  const p = a.params
  const f: Field[] = []
  const add = (label: string, value: string | undefined) => value && f.push({ label, value })
  switch (a.kind) {
    case 'reminder':
      add('Reminder', str(p.title))
      add('When', formatWhen(toDate(p.dueAt), now))
      add('Notes', str(p.notes))
      break
    case 'calendar_event':
      add('Event', str(p.title))
      add('Starts', formatWhen(toDate(p.startAt), now))
      add('Ends', formatWhen(toDate(p.endAt), now))
      add('Where', str(p.location))
      add('Notes', str(p.notes))
      break
    case 'open_url':
      add('Link', str(p.url))
      break
    case 'run_shortcut':
      add('Shortcut', str(p.name))
      add('Input', str(p.input))
      break
    case 'whatsapp':
      add('To', str(p.phone) ?? 'Choose in WhatsApp')
      add('Message', str(p.text))
      break
    case 'sms':
      add('To', str(p.phone))
      add('Message', str(p.text))
      break
    case 'call':
      add('Number', str(p.phone))
      break
    case 'email_compose':
      add('To', str(p.to))
      add('Subject', str(p.subject))
      add('Message', str(p.body))
      break
    case 'copy':
      add('Text', str(p.text))
      break
    case 'share':
      add('Text', str(p.text))
      add('Link', str(p.url))
      break
    case 'alarm':
      add('Time', str(p.time))
      add('Label', str(p.label))
      break
  }
  return f
}

/** Builds the deep link for link-based actions; null when the params are unusable. */
export function actionUrl(a: DeviceAction, callback?: { success: string; cancel: string; error: string }): string | null {
  const p = a.params
  const enc = encodeURIComponent
  switch (a.kind) {
    case 'open_url': {
      const url = str(p.url)
      return url && /^https?:\/\//i.test(url) ? url : null
    }
    case 'whatsapp': {
      const text = str(p.text) ?? ''
      const phone = cleanPhone(p.phone)?.replace('+', '')
      return `https://wa.me/${phone ?? ''}?text=${enc(text)}`
    }
    case 'sms': {
      const phone = cleanPhone(p.phone)
      if (!phone) return null
      return `sms:${phone}&body=${enc(str(p.text) ?? '')}`
    }
    case 'call': {
      const phone = cleanPhone(p.phone)
      return phone ? `tel:${phone}` : null
    }
    case 'run_shortcut': {
      const name = str(p.name)
      if (!name) return null
      const input = str(p.input)
      const base = callback ? 'shortcuts://x-callback-url/run-shortcut' : 'shortcuts://run-shortcut'
      const qs = [`name=${enc(name)}`]
      if (input) qs.push('input=text', `text=${enc(input)}`)
      if (callback) qs.push(`x-success=${enc(callback.success)}`, `x-cancel=${enc(callback.cancel)}`, `x-error=${enc(callback.error)}`)
      return `${base}?${qs.join('&')}`
    }
    default:
      return null
  }
}
