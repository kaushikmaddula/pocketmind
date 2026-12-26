import type { DeviceAction } from '@shared/protocol'
import { actionUrl, cleanPhone, describeAction, nextTimeOfDay, toDate } from '../describe'

const action = (kind: DeviceAction['kind'], params: DeviceAction['params']): DeviceAction => ({ id: 'da1', kind, title: 't', params, status: 'pending', createdAt: 0 })

describe('device action descriptions and links', () => {
  it('parses dates from epoch ms, numeric strings and ISO', () => {
    expect(toDate(1_700_000_000_000)?.getTime()).toBe(1_700_000_000_000)
    expect(toDate('1700000000000')?.getTime()).toBe(1_700_000_000_000)
    expect(toDate('2026-10-17T09:00:00.000Z')?.toISOString()).toBe('2026-10-17T09:00:00.000Z')
    expect(toDate('nope')).toBeUndefined()
    expect(toDate(undefined)).toBeUndefined()
  })

  it('finds the next occurrence of a time of day', () => {
    const now = new Date(2026, 9, 16, 21, 0)
    expect(nextTimeOfDay('06:30', now)?.getDate()).toBe(17)
    expect(nextTimeOfDay('22:15', now)?.getDate()).toBe(16)
    expect(nextTimeOfDay('soon', now)).toBeUndefined()
  })

  it('cleans phone numbers', () => {
    expect(cleanPhone('+91 98000-00001')).toBe('+919800000001')
    expect(cleanPhone('12')).toBeUndefined()
    expect(cleanPhone(undefined)).toBeUndefined()
  })

  it('describes exactly what will happen', () => {
    const now = new Date(2026, 9, 16, 21, 0)
    const fields = describeAction(action('reminder', { title: 'Call supplier', dueAt: new Date(2026, 9, 17, 9, 0).getTime(), notes: 'Diwali stock' }), now)
    expect(fields.map((f) => f.label)).toEqual(['Reminder', 'When', 'Notes'])
    expect(fields[1]!.value).toMatch(/^Tomorrow, /)
    expect(describeAction(action('whatsapp', { text: 'hi' })).find((f) => f.label === 'To')?.value).toBe('Choose in WhatsApp')
  })

  it('builds WhatsApp, SMS, call and URL links', () => {
    expect(actionUrl(action('whatsapp', { phone: '+91 98000 00001', text: 'Build ready?' }))).toBe('https://wa.me/919800000001?text=Build%20ready%3F')
    expect(actionUrl(action('sms', { phone: '+919800000001', text: 'Late!' }))).toBe('sms:+919800000001&body=Late!')
    expect(actionUrl(action('call', { phone: '040 0000 0000' }))).toBe('tel:04000000000')
    expect(actionUrl(action('open_url', { url: 'https://expo.dev' }))).toBe('https://expo.dev')
    expect(actionUrl(action('open_url', { url: 'javascript:alert(1)' }))).toBeNull()
    expect(actionUrl(action('sms', { text: 'no number' }))).toBeNull()
  })

  it('builds Shortcuts links, with x-callback when asked', () => {
    expect(actionUrl(action('run_shortcut', { name: 'Log Water', input: '250 ml' }))).toBe('shortcuts://run-shortcut?name=Log%20Water&input=text&text=250%20ml')
    const cb = actionUrl(action('run_shortcut', { name: 'Log Water' }), { success: 'pocketmind://device-result?id=da1&status=done', cancel: 'c', error: 'e' })
    expect(cb).toBe('shortcuts://x-callback-url/run-shortcut?name=Log%20Water&x-success=pocketmind%3A%2F%2Fdevice-result%3Fid%3Dda1%26status%3Ddone&x-cancel=c&x-error=e')
  })
})
