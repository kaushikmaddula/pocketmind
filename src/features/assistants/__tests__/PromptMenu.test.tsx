import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { db } from '@/lib/db'
import type { SavedPrompt } from '@/lib/types'
import { PromptMenu } from '../PromptMenu'

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (media: string) => ({ media, matches: media === '(pointer: fine)', addEventListener() {}, removeEventListener() {} }),
  })
})

function prompt(id: string, title: string, text: string, updatedAt: number): SavedPrompt {
  return { id, title, text, createdAt: updatedAt, updatedAt }
}

beforeEach(async () => {
  await db.prompts.clear()
})
afterEach(cleanup)

async function seed() {
  await db.prompts.bulkAdd([
    prompt('shorter', 'Make it shorter', 'Shorten and summarize this:', 3),
    prompt('sum', 'Summarize this', 'TL;DR then bullets:', 2),
    prompt('eli5', "Explain like I'm 5", 'Explain simply:', 1),
  ])
}

describe('PromptMenu', () => {
  it('lists matching prompts, title matches first, and picks on tap', async () => {
    await seed()
    const onPick = vi.fn()
    render(<PromptMenu query="summ" onPick={onPick} onClose={() => {}} />)
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['Summarize thisTL;DR then bullets:', 'Make it shorterShorten and summarize this:'])
    fireEvent.click(options[1]!)
    expect(onPick).toHaveBeenCalledWith('Shorten and summarize this:')
  })

  it('renders nothing when the query matches nothing', async () => {
    await seed()
    const { container } = render(<PromptMenu query="zebra" onPick={() => {}} onClose={() => {}} />)
    await new Promise((r) => setTimeout(r, 50))
    expect(container.innerHTML).toBe('')
  })

  it('links to the prompt library when there are no prompts at all', async () => {
    render(<PromptMenu query="" onPick={() => {}} onClose={() => {}} />)
    const link = await screen.findByRole('link', { name: /No saved prompts yet/ })
    expect(link.getAttribute('href')).toBe('/assistants?tab=prompts')
  })

  it('supports arrow keys, Enter and Escape before the composer sees them', async () => {
    await seed()
    const onPick = vi.fn()
    const onClose = vi.fn()
    const composerKeyDown = vi.fn()
    render(
      <>
        <textarea aria-label="Message" onKeyDown={composerKeyDown} />
        <PromptMenu query="" onPick={onPick} onClose={onClose} />
      </>,
    )
    await screen.findAllByRole('option')
    const input = screen.getByRole('textbox', { name: 'Message' })

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith('TL;DR then bullets:')

    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenLastCalledWith('Explain simply:')

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
    expect(composerKeyDown).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(composerKeyDown).toHaveBeenCalledOnce()
  })
})
