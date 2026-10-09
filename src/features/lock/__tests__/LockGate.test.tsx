import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { db } from '@/lib/db'
import { ATTEMPTS_STORAGE_KEY, createLock, type StoredLock } from '@/lib/lock'
import { updateSettings } from '@/lib/settings'
import { LockGate } from '../LockGate'

let lock: StoredLock
let visibility: DocumentVisibilityState = 'visible'

beforeAll(async () => {
  lock = await createLock('2580', 1)
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
  visibility = 'visible'
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function enter(pin: string) {
  for (const d of pin) fireEvent.click(screen.getByRole('button', { name: d }))
}

function setVisibility(next: DocumentVisibilityState) {
  visibility = next
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

const app = () => (
  <LockGate>
    <p>secret chat</p>
  </LockGate>
)

describe('LockGate', () => {
  it('shows the app directly when no PIN is set', async () => {
    render(app())
    await waitFor(() => expect(document.querySelector('[inert]')).toBeNull())
    expect(screen.getByText('secret chat')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('starts locked, keeps children mounted but inert, and unlocks with the right PIN', async () => {
    await updateSettings({ lock })
    render(app())
    expect(await screen.findByRole('dialog', { name: 'PocketMind is locked' })).toBeTruthy()
    expect(screen.getByText('secret chat').closest('[inert]')).not.toBeNull()

    enter('1111')
    expect(await screen.findByText('Wrong PIN')).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(ATTEMPTS_STORAGE_KEY)!).failures).toBe(1)

    enter('2580')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.querySelector('[inert]')).toBeNull()
    expect(localStorage.getItem(ATTEMPTS_STORAGE_KEY)).toBeNull()
  })

  it('auto-locks after being hidden for the configured time', async () => {
    await updateSettings({ lock })
    render(app())
    await screen.findByRole('dialog')
    enter('2580')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    const t0 = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(t0)
    setVisibility('hidden')
    now.mockReturnValue(t0 + 30_000)
    setVisibility('visible')
    expect(screen.queryByRole('dialog')).toBeNull()

    setVisibility('hidden')
    now.mockReturnValue(t0 + 30_000 + 60_000)
    setVisibility('visible')
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('secret chat')).toBeTruthy()
  })

  it('locks as soon as the app is hidden when auto-lock is immediate', async () => {
    await updateSettings({ lock: { ...lock, autoLockMinutes: 0 } })
    render(app())
    await screen.findByRole('dialog')
    enter('2580')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    setVisibility('hidden')
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('honours a persisted cooldown', async () => {
    localStorage.setItem(ATTEMPTS_STORAGE_KEY, JSON.stringify({ failures: 5, cooldownUntil: Date.now() + 30_000 }))
    await updateSettings({ lock })
    render(app())
    expect(await screen.findByText(/Too many attempts. Try again in 30s/)).toBeTruthy()
    expect((screen.getByRole('button', { name: '1' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('offers a reset when the PIN is forgotten', async () => {
    await updateSettings({ lock })
    render(app())
    fireEvent.click(await screen.findByRole('button', { name: 'Forgot PIN?' }))
    expect(screen.getByRole('alertdialog', { name: 'Reset PocketMind?' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
