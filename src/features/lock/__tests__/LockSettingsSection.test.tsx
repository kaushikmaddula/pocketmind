import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { db } from '@/lib/db'
import { createLock, pinLengthOf, verifyPin } from '@/lib/lock'
import { getSettings, updateSettings } from '@/lib/settings'
import { LockSettingsSection } from '../LockSettingsSection'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
})
afterEach(cleanup)

function enter(pin: string) {
  for (const d of pin) fireEvent.click(screen.getByRole('button', { name: d }))
}

describe('LockSettingsSection', () => {
  it('sets a 5-digit PIN after confirming it', async () => {
    render(<LockSettingsSection />)
    fireEvent.click(await screen.findByRole('button', { name: /Set PIN/ }))
    expect(await screen.findByText('Choose a 4–6 digit PIN')).toBeTruthy()

    enter('13579')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(await screen.findByText('Enter the new PIN again')).toBeTruthy()

    enter('13570')
    expect(await screen.findByText('PINs didn’t match. Try again.')).toBeTruthy()
    expect(screen.getByText('Choose a 4–6 digit PIN')).toBeTruthy()

    enter('13579')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    await screen.findByText('Enter the new PIN again')
    enter('13579')

    await waitFor(async () => expect((await getSettings()).lock).toBeTruthy())
    const { lock } = await getSettings()
    expect(lock!.autoLockMinutes).toBe(1)
    expect(pinLengthOf(lock)).toBe(5)
    expect(await verifyPin('13579', lock!)).toBe(true)
    expect(await screen.findByRole('button', { name: /Change PIN/ })).toBeTruthy()
  })

  it('changes the auto-lock delay and removes the PIN with the current one', async () => {
    await updateSettings({ lock: await createLock('2468', 1) })
    render(<LockSettingsSection />)

    fireEvent.click(await screen.findByRole('button', { name: /Auto-lock/ }))
    fireEvent.click(await screen.findByRole('radio', { name: '15 min' }))
    await waitFor(async () => expect((await getSettings()).lock?.autoLockMinutes).toBe(15))
    expect(pinLengthOf((await getSettings()).lock)).toBe(4)

    fireEvent.click(screen.getByRole('button', { name: /Remove PIN/ }))
    expect(await screen.findByText('Enter your current PIN')).toBeTruthy()
    enter('1111')
    expect(await screen.findByText('Wrong PIN')).toBeTruthy()
    expect((await getSettings()).lock).toBeTruthy()

    enter('2468')
    await waitFor(async () => expect((await getSettings()).lock).toBeUndefined())
    expect(await screen.findByRole('button', { name: /Set PIN/ })).toBeTruthy()
  })
})
