import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ThinkingPicker } from '../components/ThinkingPicker'

afterEach(cleanup)

describe('ThinkingPicker', () => {
  it('renders nothing for models that cannot think', () => {
    const { container } = render(<ThinkingPicker value="default" options={[]} onChange={() => {}} />)
    expect(container.innerHTML).toBe('')
  })

  it('shows the current level and changes it from the menu', () => {
    const onChange = vi.fn()
    render(<ThinkingPicker value="default" options={['default', 'low', 'medium', 'high']} onChange={onChange} />)
    const pill = screen.getByRole('button', { name: 'Thinking: Auto' })
    fireEvent.click(pill)
    expect(screen.getByRole('menu', { name: 'Thinking level' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /High/ }))
    expect(onChange).toHaveBeenCalledWith('high')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('only offers levels the model supports and falls back to Auto', () => {
    render(<ThinkingPicker value="low" options={['default', 'medium', 'high']} onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Thinking: Auto' }))
    expect(screen.queryByRole('menuitemradio', { name: /Low/ })).toBeNull()
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3)
  })
})
