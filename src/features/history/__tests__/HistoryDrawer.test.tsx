import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { db } from '@/lib/db'
import type { Conversation } from '@/lib/types'
import { HistoryDrawer } from '../HistoryDrawer'

const DAY = 86_400_000

function conv(id: string, title: string, updatedAt: number, pinned?: boolean): Conversation {
  return { id, title, modelKey: 'm', memoryEnabled: true, pinned, createdAt: updatedAt, updatedAt }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  window.history.replaceState(null, '', '/')
})
afterEach(cleanup)

async function seed() {
  const now = Date.now()
  await db.conversations.bulkAdd([
    conv('c1', 'Japan trip', now - 60_000),
    conv('c2', 'Rust lifetimes', now - 90 * DAY),
    conv('c3', 'Budget plan', now - 200 * DAY, true),
  ])
  await db.messages.add({ id: 'x', conversationId: 'c2', role: 'user', content: 'Explain the borrow checker please', status: 'done', createdAt: 1 })
  await db.memories.add({ id: 'm', text: 'Vegetarian', source: 'manual', createdAt: 1, updatedAt: 1 })
}

describe('HistoryDrawer', () => {
  it('shows an empty state without chats', async () => {
    render(<HistoryDrawer open onClose={() => {}} />)
    expect(await screen.findByText('No chats yet')).toBeTruthy()
  })

  it('groups conversations and highlights the active one', async () => {
    await seed()
    render(<HistoryDrawer open onClose={() => {}} activeId="c1" />)

    expect(await screen.findByText('Japan trip')).toBeTruthy()
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(headings).toEqual(['Pinned', 'Today', 'Older'])
    expect(screen.getByText('Japan trip').closest('button')?.getAttribute('aria-current')).toBe('page')
    expect(await screen.findByText('1')).toBeTruthy() // memory count in the footer
  })

  it('searches titles and message content', async () => {
    await seed()
    render(<HistoryDrawer open onClose={() => {}} />)
    await screen.findByText('Japan trip')

    fireEvent.change(screen.getByLabelText('Search chats'), { target: { value: 'borrow' } })
    expect(await screen.findByText(/borrow checker/)).toBeTruthy()
    expect(screen.getByText('Rust lifetimes')).toBeTruthy()
    expect(screen.queryByText('Japan trip')).toBeNull()

    fireEvent.change(screen.getByLabelText('Search chats'), { target: { value: 'zebra' } })
    expect(await screen.findByText('No matches')).toBeTruthy()
  })

  it('opens a chat and closes the drawer', async () => {
    await seed()
    const onClose = vi.fn()
    render(<HistoryDrawer open onClose={onClose} />)
    fireEvent.click(await screen.findByText('Rust lifetimes'))
    expect(onClose).toHaveBeenCalled()
    expect(window.location.pathname).toBe('/c/c2')
  })

  it('links to Assistants and Compare from the footer', async () => {
    const onClose = vi.fn()
    render(<HistoryDrawer open onClose={onClose} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Compare' }))
    expect(window.location.pathname).toBe('/compare')
    fireEvent.click(screen.getByRole('button', { name: 'Assistants' }))
    expect(window.location.pathname).toBe('/assistants')
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('pins a chat from the actions sheet', async () => {
    await seed()
    render(<HistoryDrawer open onClose={() => {}} />)
    const row = (await screen.findByText('Japan trip')).closest('li')!
    fireEvent.click(within(row).getByRole('button', { name: 'Chat options' }))
    fireEvent.click(await screen.findByText('Pin'))
    await waitFor(async () => expect((await db.conversations.get('c1'))?.pinned).toBe(true))
  })
})
