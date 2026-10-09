import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Citation, ModelInfo } from '@/lib/types'
import { SearchToggle } from '../SearchToggle'
import { SourcesList } from '../SourcesList'
import { toSourceChips } from '../sources'

afterEach(cleanup)

const model = (supportsWebSearch?: boolean): ModelInfo => ({
  key: 'openai:gpt-5.5',
  provider: 'openai',
  id: 'gpt-5.5',
  name: 'GPT-5.5',
  inputModalities: ['text'],
  outputModalities: ['text'],
  supportsReasoning: true,
  supportsTools: true,
  supportsWebSearch,
  kind: 'chat',
})

describe('SearchToggle', () => {
  it('renders nothing without a search-capable model', () => {
    const { container, rerender } = render(<SearchToggle enabled onChange={() => {}} />)
    expect(container.innerHTML).toBe('')
    rerender(<SearchToggle enabled onChange={() => {}} model={model(false)} />)
    expect(container.innerHTML).toBe('')
    rerender(<SearchToggle enabled onChange={() => {}} model={model()} />)
    expect(container.innerHTML).toBe('')
  })

  it('toggles with aria-pressed and shows the label only when on', () => {
    const onChange = vi.fn()
    const { rerender } = render(<SearchToggle enabled={false} onChange={onChange} model={model(true)} />)
    const button = screen.getByRole('button', { name: 'Web search' })
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByText('Search')).toBeNull()
    fireEvent.click(button)
    expect(onChange).toHaveBeenLastCalledWith(true)

    rerender(<SearchToggle enabled onChange={onChange} model={model(true)} />)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Search')).toBeTruthy()
    fireEvent.click(button)
    expect(onChange).toHaveBeenLastCalledWith(false)
  })
})

const citations: Citation[] = [
  { url: 'https://www.apnews.com/article/reef?utm_source=openai', title: 'Coral reef bounces back' },
  { url: 'https://apnews.com/article/reef/' },
  { url: 'https://bbc.co.uk/news', title: 'bbc.co.uk' },
  { url: 'https://x.ai/news', title: 'Grok news' },
  { url: 'https://en.wikipedia.org/wiki/Pune', title: 'Pune - Wikipedia' },
  { url: 'https://weather.com/', title: 'Weather' },
  { url: 'javascript:alert(1)', title: 'Evil' },
]

describe('toSourceChips', () => {
  it('dedupes, extracts domains and drops titles that just repeat the domain', () => {
    expect(toSourceChips(citations)).toEqual([
      { url: 'https://www.apnews.com/article/reef', domain: 'apnews.com', title: 'Coral reef bounces back' },
      { url: 'https://bbc.co.uk/news', domain: 'bbc.co.uk' },
      { url: 'https://x.ai/news', domain: 'x.ai', title: 'Grok news' },
      { url: 'https://en.wikipedia.org/wiki/Pune', domain: 'en.wikipedia.org', title: 'Pune - Wikipedia' },
      { url: 'https://weather.com/', domain: 'weather.com', title: 'Weather' },
    ])
  })
})

describe('SourcesList', () => {
  it('renders nothing without usable sources', () => {
    const { container } = render(<SourcesList citations={[{ url: 'javascript:alert(1)' }]} />)
    expect(container.innerHTML).toBe('')
  })

  it('shows numbered chips that open safely in a new tab, collapsed to four with a +N chip', () => {
    render(<SourcesList citations={citations} />)
    expect(screen.getByRole('region', { name: 'Sources' })).toBeTruthy()
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(4)
    expect(links[0]?.getAttribute('href')).toBe('https://www.apnews.com/article/reef')
    expect(links[0]?.textContent).toContain('1')
    expect(links[0]?.textContent).toContain('apnews.com')
    expect(links[0]?.textContent).toContain('Coral reef bounces back')
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank')
      expect(a.getAttribute('rel')).toBe('noopener noreferrer')
    }
    expect(document.querySelector('img')).toBeNull()

    const more = screen.getByRole('button', { name: 'Show 1 more source' })
    expect(more.textContent).toBe('+1')
    fireEvent.click(more)
    expect(screen.getAllByRole('link')).toHaveLength(5)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getAllByRole('link')[4]?.textContent).toContain('5')
  })

  it('has no +N chip for four or fewer sources', () => {
    render(<SourcesList citations={citations.slice(0, 4)} />)
    expect(screen.getAllByRole('link')).toHaveLength(3)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
