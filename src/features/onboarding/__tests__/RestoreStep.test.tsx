import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import handler from '../../../../api/sync'
import { db } from '@/lib/db'
import { getSettings, updateSettings } from '@/lib/settings'
import { formatRecoveryCode } from '@/lib/sync'
import { setSyncFetch } from '@/lib/sync/api'
import { pushSnapshot, resetEngineForTests, turnOn } from '@/lib/sync/engine'
import { resetStore } from '@/lib/sync/__tests__/fakeBlob'
import { WelcomeScreen } from '../WelcomeScreen'

vi.mock('@vercel/blob', async () => (await import('@/lib/sync/__tests__/fakeBlob')).fakeBlobModule)
vi.mock('@/features/settings/catalogSync', () => ({ syncCatalog: vi.fn(async () => ({ ok: true, count: 0 })) }))

beforeEach(async () => {
  resetStore()
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
  resetEngineForTests()
  setSyncFetch((url, init) => handler.fetch(new Request(`https://pm.test${url}`, init)))
})
afterEach(() => {
  cleanup()
  setSyncFetch(undefined)
})

it('restores a backup from the welcome screen and lands in the chat', async () => {
  // an earlier install backed up and was deleted
  await db.conversations.put({ id: 'c1', title: 'Before the reinstall', modelKey: 'k', memoryEnabled: true, createdAt: 1, updatedAt: 1 })
  await updateSettings({ keys: { openrouter: 'sk-or-old' }, onboarded: true })
  const { code } = await turnOn()
  await pushSnapshot({ manual: true })
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
  resetEngineForTests()

  const location = memoryLocation({ path: '/welcome', record: true })
  render(
    <Router hook={location.hook}>
      <WelcomeScreen />
    </Router>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Restore from cloud backup' }))
  const field = (await screen.findByLabelText('Recovery code')) as HTMLInputElement
  expect(field.getAttribute('autocomplete')).toBe('current-password')
  fireEvent.change(field, { target: { value: formatRecoveryCode(code) } })
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }))

  await waitFor(() => expect(location.history.at(-1)).toBe('/'), { timeout: 5000 })
  const settings = await getSettings()
  expect(settings.onboarded).toBe(true)
  expect(settings.keys.openrouter).toBe('sk-or-old')
  expect(settings.sync).toMatchObject({ enabled: true, code })
  expect((await db.conversations.get('c1'))!.title).toBe('Before the reinstall')
})
