import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { db } from '@/lib/db'
import { getSettings, useSettings } from '@/lib/settings'
import { formatRecoveryCode } from '@/lib/sync'
import { setSyncFetch } from '@/lib/sync/api'
import { resetEngineForTests } from '@/lib/sync/engine'
import { CloudBackupSection } from '../CloudBackupSection'
import { RestoreFields, useRestore } from '../RestoreForm'

const requests: { url: string; method?: string }[] = []

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
  resetEngineForTests()
  requests.length = 0
  setSyncFetch(async (url, init) => {
    requests.push({ url, method: init?.method })
    return new Response('{"ok":true}', { status: 201, headers: { 'Content-Type': 'application/json' } })
  })
})
afterEach(() => {
  cleanup()
  setSyncFetch(undefined)
})

function Section() {
  const settings = useSettings()
  return settings ? <CloudBackupSection settings={settings} /> : null
}

describe('CloudBackupSection', () => {
  it('turns on, claims the namespace and shows the recovery code once with Copy and Save to Passwords', async () => {
    render(<Section />)
    fireEvent.click(await screen.findByRole('button', { name: /Turn on cloud backup/ }))

    expect(await screen.findByText(/Without this code your backup can’t be opened/)).toBeTruthy()
    const { sync } = await getSettings()
    expect(sync).toMatchObject({ enabled: true })
    expect(requests).toEqual([{ url: expect.stringMatching(/^\/api\/sync\?op=register&id=[0-9a-f]{32}$/), method: 'POST' }])

    const formatted = formatRecoveryCode(sync!.code)
    expect(screen.getByLabelText('Recovery code').textContent).toBe(formatted)
    expect(screen.getByRole('button', { name: /Copy/ })).toBeTruthy()

    const form = screen.getByRole('form', { name: 'Save recovery code to Passwords' })
    const username = form.querySelector<HTMLInputElement>('input[autocomplete="username"]')!
    const password = form.querySelector<HTMLInputElement>('input[autocomplete="new-password"]')!
    expect(username.value).toBe('PocketMind')
    expect(password.type).toBe('password')
    expect(password.value).toBe(formatted)
    fireEvent.click(screen.getByRole('button', { name: /Save to Passwords/ }))
    expect(await screen.findByText('If asked, tap Save Password')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'I’ve saved it' }))
    expect(await screen.findByRole('button', { name: /Sync now/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Show recovery code/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Turn off/ })).toBeTruthy()
    expect(screen.getByText(/of 2,000 writes this month/)).toBeTruthy()
  })

  it('turns off but keeps the code, so turning on again resumes the same backup', async () => {
    render(<Section />)
    fireEvent.click(await screen.findByRole('button', { name: /Turn on cloud backup/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'I’ve saved it' }))
    const code = (await getSettings()).sync!.code

    fireEvent.click(await screen.findByRole('button', { name: /Turn off/ }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: /Turn off cloud backup/ })).getByRole('button', { name: /^Turn off$/ }))
    await waitFor(async () => expect((await getSettings()).sync?.enabled).toBe(false))
    expect(requests.filter((r) => r.method === 'DELETE')).toEqual([])

    fireEvent.click(await screen.findByRole('button', { name: /Turn on cloud backup/ }))
    await waitFor(async () => expect((await getSettings()).sync).toMatchObject({ enabled: true, code }))
  })
})

function Restore() {
  const restore = useRestore('remote', () => undefined)
  return <RestoreFields restore={restore} formId="f" />
}

it('the restore form lets iCloud Keychain fill the saved code', async () => {
  render(<Restore />)
  const form = screen.getByRole('form', { name: 'Restore from cloud backup' })
  expect(form.querySelector<HTMLInputElement>('input[autocomplete="username"]')!.value).toBe('PocketMind')
  const code = screen.getByLabelText('Recovery code') as HTMLInputElement
  expect(code.getAttribute('autocomplete')).toBe('current-password')
  expect(code.type).toBe('password')

  fireEvent.change(code, { target: { value: 'nope' } })
  fireEvent.submit(form)
  expect(await screen.findByText(/isn’t a recovery code/)).toBeTruthy()
  expect(requests).toEqual([])
})
