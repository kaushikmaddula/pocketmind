import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { db } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import type { Memory } from '@/lib/types'
import { MemoryScreen } from '../MemoryScreen'

function mem(id: string, text: string, source: Memory['source'], updatedAt = Date.now()): Memory {
  return { id, text, source, createdAt: updatedAt, updatedAt }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})
afterEach(cleanup)

describe('MemoryScreen', () => {
  it('explains memory when there is nothing yet', async () => {
    render(<MemoryScreen />)
    expect(await screen.findByText('No memories yet')).toBeTruthy()
    expect(screen.getByText(/Memories are stored only on this device/)).toBeTruthy()
    expect(screen.queryByText('Clear all memories')).toBeNull()
  })

  it('lists memories and edits one', async () => {
    await db.memories.bulkAdd([mem('a', 'Lives in Pune', 'auto'), mem('b', 'Vegetarian', 'manual', Date.now() - 1000)])
    render(<MemoryScreen />)

    expect(await screen.findByText('Lives in Pune')).toBeTruthy()
    expect(screen.getByText('2 memories')).toBeTruthy()
    expect(screen.getByText(/^Learned · /)).toBeTruthy()
    expect(screen.getByText(/^Added by you · /)).toBeTruthy()
    expect(screen.queryByLabelText('Search memories')).toBeNull()

    fireEvent.click(screen.getByText('Lives in Pune'))
    const field = await screen.findByRole('textbox', { name: 'Memory' })
    fireEvent.change(field, { target: { value: 'Lives in Mumbai' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(async () => expect((await db.memories.get('a'))?.text).toBe('Lives in Mumbai'))
  })

  it('toggles memory and disables auto-learning when off', async () => {
    render(<MemoryScreen />)
    const toggle = await screen.findByRole('switch', { name: 'Memory' })
    fireEvent.click(toggle)
    await waitFor(async () => expect((await getSettings()).memoryEnabled).toBe(false))
    await waitFor(() => expect((screen.getByRole('switch', { name: 'Learn automatically' }) as HTMLButtonElement).disabled).toBe(true))
  })

  it('shows search for long lists and clears all after confirming', async () => {
    await db.memories.bulkAdd(Array.from({ length: 10 }, (_, i) => mem(`m${i}`, `Fact ${i}`, 'auto', i)))
    render(<MemoryScreen />)

    const search = await screen.findByLabelText('Search memories')
    fireEvent.change(search, { target: { value: 'fact 7' } })
    await waitFor(() => expect(screen.queryByText('Fact 3')).toBeNull())
    expect(screen.getByText('Fact 7')).toBeTruthy()

    fireEvent.click(screen.getByText('Clear all memories'))
    fireEvent.click(await screen.findByRole('button', { name: 'Clear all' }))
    await waitFor(async () => expect(await db.memories.count()).toBe(0))
  })
})
