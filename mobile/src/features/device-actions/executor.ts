/**
 * Runs a device action on this iPhone after the owner confirmed it, and reports the outcome to the Brain.
 * Shortcuts report back through an x-callback-url (`pocketmind://device-result?...`), so their result is
 * posted when Shortcuts returns to the app.
 */
import type { DeviceAction, DeviceActionResult } from '@shared/protocol'
import * as Calendar from 'expo-calendar'
import * as Clipboard from 'expo-clipboard'
import * as Linking from 'expo-linking'
import * as MailComposer from 'expo-mail-composer'
import { Share } from 'react-native'
import { getClient } from '@/state/connection'
import { actionUrl, nextTimeOfDay, str, toDate } from './describe'
import { useDeviceActions } from './store'

/** null = waiting for another app to call back (Shortcuts) */
export type ExecOutcome = DeviceActionResult | null

export interface ExecOptions {
  /** alarms: 'shortcut' runs the owner's "PocketMind Alarm" shortcut, 'reminder' creates a timed reminder */
  alarmVia?: 'shortcut' | 'reminder'
}

export const ALARM_SHORTCUT = 'PocketMind Alarm'

function callbackUrls(id: string) {
  const base = Linking.createURL('device-result')
  return {
    success: `${base}?id=${encodeURIComponent(id)}&status=done`,
    cancel: `${base}?id=${encodeURIComponent(id)}&status=dismissed`,
    error: `${base}?id=${encodeURIComponent(id)}&status=failed`,
  }
}

async function openLink(url: string | null, what: string): Promise<DeviceActionResult> {
  if (!url) return { status: 'failed', detail: `The ${what} details were incomplete` }
  try {
    await Linking.openURL(url)
    return { status: 'done', detail: `Opened ${what}` }
  } catch {
    return { status: 'failed', detail: `${what} isn't available on this iPhone` }
  }
}

async function reminderCalendar() {
  const perm = await Calendar.requestRemindersPermissions()
  if (!perm.granted) throw new Error('Reminders access is off. Allow it in Settings → PocketMind.')
  const calendars = await Calendar.getCalendars(Calendar.EntityTypes.REMINDER)
  const writable = calendars.filter((cal) => cal.allowsModifications)
  const cal = writable.find((x) => /reminders/i.test(x.title)) ?? writable[0]
  if (!cal) throw new Error('No Reminders list found on this iPhone')
  return cal
}

async function addReminder(title: string, notes: string | undefined, due: Date | undefined): Promise<DeviceActionResult> {
  const cal = await reminderCalendar()
  await cal.createReminder({ title, notes, dueDate: due, startDate: due, alarms: due ? [{ absoluteDate: due.toISOString() }] : undefined })
  return { status: 'done', detail: due ? `Added to ${cal.title} for ${due.toISOString()}` : `Added to ${cal.title}` }
}

export async function execute(action: DeviceAction, options: ExecOptions = {}): Promise<ExecOutcome> {
  const p = action.params
  try {
    switch (action.kind) {
      case 'reminder':
        return await addReminder(str(p.title) ?? action.title, str(p.notes), toDate(p.dueAt))
      case 'calendar_event': {
        const perm = await Calendar.requestCalendarPermissions(true)
        if (!perm.granted) return { status: 'failed', detail: 'Calendar access is off' }
        const start = toDate(p.startAt)
        if (!start) return { status: 'failed', detail: 'The event had no start time' }
        const end = toDate(p.endAt) ?? new Date(start.getTime() + 30 * 60_000)
        const cal = Calendar.getDefaultCalendarSync()
        await cal.createEvent({ title: str(p.title) ?? action.title, startDate: start, endDate: end, location: str(p.location), notes: str(p.notes), alarms: [{ relativeOffset: -15 }] })
        return { status: 'done', detail: `Added to ${cal.title || 'Calendar'}` }
      }
      case 'open_url':
        return await openLink(actionUrl(action), 'the link')
      case 'whatsapp':
        return await openLink(actionUrl(action), 'WhatsApp with the message ready')
      case 'sms':
        return await openLink(actionUrl(action), 'Messages with the text ready')
      case 'call':
        return await openLink(actionUrl(action), 'the phone call')
      case 'run_shortcut': {
        const url = actionUrl(action, callbackUrls(action.id))
        if (!url) return { status: 'failed', detail: 'No shortcut name' }
        await Linking.openURL(url)
        return null
      }
      case 'email_compose': {
        if (!(await MailComposer.isAvailableAsync())) {
          const to = str(p.to) ?? ''
          return await openLink(`mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(str(p.subject) ?? '')}&body=${encodeURIComponent(str(p.body) ?? '')}`, 'Mail')
        }
        const res = await MailComposer.composeAsync({ recipients: str(p.to) ? [str(p.to)!] : [], subject: str(p.subject) ?? '', body: str(p.body) ?? '' })
        if (res.status === MailComposer.MailComposerStatus.SENT) return { status: 'done', detail: 'Email sent' }
        if (res.status === MailComposer.MailComposerStatus.SAVED) return { status: 'done', detail: 'Saved as a draft' }
        return { status: 'dismissed', detail: 'Email cancelled' }
      }
      case 'copy':
        await Clipboard.setStringAsync(str(p.text) ?? '')
        return { status: 'done', detail: 'Copied to the clipboard' }
      case 'share': {
        const res = await Share.share({ message: str(p.text) ?? '', url: str(p.url) })
        return res.action === Share.dismissedAction ? { status: 'dismissed', detail: 'Share cancelled' } : { status: 'done', detail: 'Shared' }
      }
      case 'alarm': {
        const time = str(p.time) ?? ''
        if (options.alarmVia === 'shortcut') {
          const url = actionUrl({ ...action, kind: 'run_shortcut', params: { name: ALARM_SHORTCUT, input: [time, str(p.label)].filter(Boolean).join(' ') } }, callbackUrls(action.id))
          if (url) await Linking.openURL(url)
          return null
        }
        const at = nextTimeOfDay(time)
        if (!at) return { status: 'failed', detail: `Couldn't read the time “${time}”` }
        const res = await addReminder(str(p.label) ? `⏰ ${str(p.label)}` : `⏰ Alarm ${time}`, 'Set by PocketMind (iOS apps can’t set Clock alarms)', at)
        return { ...res, detail: `Reminder with an alert at ${time} (iOS doesn't let apps set Clock alarms)` }
      }
    }
  } catch (err) {
    return { status: 'failed', detail: err instanceof Error ? err.message : 'Something went wrong' }
  }
  return { status: 'failed', detail: 'Unknown action' }
}

/** Tell the Brain; the local store is updated first so the UI never waits on the network. */
export async function report(id: string, result: DeviceActionResult): Promise<void> {
  useDeviceActions.getState().setStatus(id, result.status)
  await getClient().deviceActionResult(id, result)
}
