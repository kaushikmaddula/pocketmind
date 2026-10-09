import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import { getSettings, updateSettings } from '@/lib/settings'
import { DEFAULT_SETTINGS } from '@/lib/types'
import { SpeedSection } from '../SpeedSection'

beforeEach(async () => {
  await db.settings.clear()
})

afterEach(() => {
  cleanup()
})

describe('SpeedSection', () => {
  it('shows Fastest as the default and saves the chosen routing', async () => {
    render(<SpeedSection settings={DEFAULT_SETTINGS} />)
    const group = screen.getByRole('radiogroup', { name: 'Response routing' })
    expect(group).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Fastest' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(/OpenRouter only\. Fastest picks the lowest-latency provider/)).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Cheapest' }))
    await waitFor(async () => expect((await getSettings()).routing).toBe('cheapest'))
  })

  it('reflects the saved preference', async () => {
    const settings = await updateSettings({ routing: 'balanced' })
    render(<SpeedSection settings={settings} />)
    expect(screen.getByRole('radio', { name: 'Balanced' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radio', { name: 'Fastest' }).getAttribute('aria-checked')).toBe('false')
  })
})
