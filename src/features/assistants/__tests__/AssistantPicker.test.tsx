import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { db } from '@/lib/db'
import { upsertBuiltInAssistants } from '@/lib/assistants/builtins'
import { AssistantPicker } from '../AssistantPicker'

beforeEach(async () => {
  await db.assistants.clear()
  await upsertBuiltInAssistants()
})
afterEach(cleanup)

describe('AssistantPicker', () => {
  it('shows Default, every assistant and a Manage link', async () => {
    const onSelect = vi.fn()
    render(<AssistantPicker selectedId="builtin-tutor" onSelect={onSelect} />)

    const tutor = await screen.findByRole('button', { name: /Tutor/ })
    expect(tutor.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /Default/ }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('link', { name: /Manage/ }).getAttribute('href')).toBe('/assistants')

    fireEvent.click(screen.getByRole('button', { name: /Coder/ }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'builtin-coder' }))

    fireEvent.click(screen.getByRole('button', { name: /Default/ }))
    expect(onSelect).toHaveBeenLastCalledWith(undefined)
  })
})
