import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { db } from '@/lib/db'
import { upsertBuiltInAssistants } from '@/lib/assistants/builtins'
import { AssistantsScreen } from '../AssistantsScreen'

beforeEach(async () => {
  await Promise.all([db.assistants.clear(), db.prompts.clear()])
  await upsertBuiltInAssistants()
  window.history.replaceState(null, '', '/assistants')
})
afterEach(cleanup)

describe('AssistantsScreen', () => {
  it('opens built-ins read-only and duplicates them for editing', async () => {
    render(<AssistantsScreen />)
    fireEvent.click(await screen.findByRole('button', { name: /Coder/ }))

    expect(await screen.findByText(/Read-only/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Duplicate & edit/ }))

    const name = await screen.findByRole('textbox', { name: 'Name' })
    expect((name as HTMLInputElement).value).toBe('Coder (copy)')
    fireEvent.change(name, { target: { value: 'Rust coder' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(async () => expect((await db.assistants.toArray()).some((a) => a.name === 'Rust coder' && !a.builtIn)).toBe(true))
    expect((await db.assistants.get('builtin-coder'))?.name).toBe('Coder')
  })

  it('creates a new assistant', async () => {
    render(<AssistantsScreen />)
    fireEvent.click((await screen.findAllByRole('button', { name: /New assistant/ }))[0]!)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Name' }), { target: { value: 'Chef' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Instructions' }), { target: { value: 'Suggest recipes.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use 🍳' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Web search' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(async () => {
      const chef = (await db.assistants.toArray()).find((a) => a.name === 'Chef')
      expect(chef).toMatchObject({ emoji: '🍳', instructions: 'Suggest recipes.', webSearch: true, memoryEnabled: true })
    })
  })

  it('shows the prompts tab from the URL and adds a prompt', async () => {
    window.history.replaceState(null, '', '/assistants?tab=prompts')
    render(<AssistantsScreen />)
    expect(await screen.findByText('Type / in a chat to use a prompt.')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Prompts' }).getAttribute('aria-selected')).toBe('true')

    fireEvent.click(screen.getAllByRole('button', { name: /New prompt/ })[0]!)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Title' }), { target: { value: 'Fix grammar' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), { target: { value: 'Fix the grammar:' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Fix grammar')).toBeTruthy()
  })
})
