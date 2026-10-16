/** Expo push: device registry + send. Sending never throws — a failed push must not fail a run. */
import type { DeviceRegistration } from '../../../shared/protocol'
import type { Db } from '../contracts'
import { badRequest, isObj } from './util'

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
const TOKEN_RE = /^(ExponentPushToken|ExpoPushToken)\[[^\]]{10,}\]$/

export function registerDevice(db: Db, body: unknown): void {
  if (!isObj(body) || typeof body.pushToken !== 'string' || !TOKEN_RE.test(body.pushToken.trim())) {
    throw badRequest('pushToken must be an Expo push token (ExponentPushToken[…])')
  }
  const reg = body as unknown as DeviceRegistration
  if (!['ios', 'android', 'web'].includes(reg.platform)) throw badRequest('platform must be ios, android or web')
  const now = Date.now()
  db.run(
    `INSERT INTO devices (token, platform, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET platform = excluded.platform, name = excluded.name, updated_at = excluded.updated_at`,
    reg.pushToken.trim(),
    reg.platform,
    typeof reg.name === 'string' ? reg.name.slice(0, 100) : null,
    now,
    now,
  )
}

export interface PushResult {
  sent: number
  failed: number
  removed: number
}

export async function sendPush(
  db: Db,
  accessToken: string | undefined,
  title: string,
  body: string,
  data?: Record<string, string>,
): Promise<PushResult> {
  const tokens = db.all<{ token: string }>('SELECT token FROM devices').map((r) => r.token)
  const result: PushResult = { sent: 0, failed: 0, removed: 0 }
  if (!tokens.length) return result
  const messages = tokens.map((to) => ({ to, title: title.slice(0, 120), body: body.slice(0, 400), data: data ?? {}, sound: 'default', priority: 'high' }))
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' }
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`
    const res = await fetch(EXPO_PUSH_URL, { method: 'POST', headers, body: JSON.stringify(messages) })
    const json = (await res.json().catch(() => ({}))) as { data?: { status?: string; details?: { error?: string } }[] }
    const tickets = Array.isArray(json.data) ? json.data : []
    tickets.forEach((t, i) => {
      if (t.status === 'ok') result.sent++
      else {
        result.failed++
        // Uninstalled app / revoked permission: forget the token so we stop sending to it.
        if (t.details?.error === 'DeviceNotRegistered' && tokens[i]) {
          db.run('DELETE FROM devices WHERE token = ?', tokens[i]!)
          result.removed++
        }
      }
    })
    if (!tickets.length) result.failed = tokens.length
  } catch (err) {
    console.warn('push failed', err instanceof Error ? err.message : err)
    result.failed = tokens.length
  }
  return result
}
