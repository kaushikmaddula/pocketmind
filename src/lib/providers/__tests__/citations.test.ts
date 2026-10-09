import { describe, expect, it } from 'vitest'
import { annotationCitation, CitationList, citationKey, cleanCitationTitle, cleanCitationUrl, dedupeCitations } from '../citations'
import { parseResponsesUsage } from '../responses'

describe('cleanCitationUrl / citationKey', () => {
  it('strips tracking params and rejects non-http URLs', () => {
    expect(cleanCitationUrl('https://example.com/a?utm_source=openai')).toBe('https://example.com/a')
    expect(cleanCitationUrl('https://example.com/a?id=7&utm_medium=x&fbclid=1')).toBe('https://example.com/a?id=7')
    expect(cleanCitationUrl('https://example.com/search?q=a%20b')).toBe('https://example.com/search?q=a%20b')
    expect(cleanCitationUrl('javascript:alert(1)')).toBeUndefined()
    expect(cleanCitationUrl('data:text/html,hi')).toBeUndefined()
    expect(cleanCitationUrl('not a url')).toBeUndefined()
  })

  it('treats scheme, www, case, fragment, trailing slash and query order as the same source', () => {
    const key = citationKey('https://example.com/News?a=1&b=2')
    expect(citationKey('http://www.EXAMPLE.com/News/?b=2&a=1#top')).toBe(key)
    expect(citationKey('https://example.com/News?a=1&b=2&utm_source=openai')).toBe(key)
    expect(citationKey('https://example.com/news?a=1&b=2')).not.toBe(key)
    expect(citationKey('https://example.com/News?a=2&b=2')).not.toBe(key)
  })
})

describe('titles and annotations', () => {
  it('drops placeholder titles', () => {
    expect(cleanCitationTitle('1', 'https://x.ai')).toBeUndefined()
    expect(cleanCitationTitle('[2]', 'https://x.ai')).toBeUndefined()
    expect(cleanCitationTitle('  ', 'https://x.ai')).toBeUndefined()
    expect(cleanCitationTitle('https://x.ai/', 'https://x.ai/')).toBeUndefined()
    expect(cleanCitationTitle('  Grok \n news ', 'https://x.ai')).toBe('Grok news')
  })

  it('reads flat and nested url_citation annotations only', () => {
    expect(annotationCitation({ type: 'url_citation', url: 'https://a.com', title: 'A', start_index: 0 })).toEqual({ url: 'https://a.com', title: 'A' })
    expect(annotationCitation({ type: 'url_citation', url_citation: { url: 'https://b.com', content: '…' } })).toEqual({ url: 'https://b.com' })
    expect(annotationCitation({ type: 'file_citation', file_id: 'f' })).toBeUndefined()
    expect(annotationCitation({ type: 'file', file: { hash: 'h' } })).toBeUndefined()
    expect(annotationCitation(null)).toBeUndefined()
  })
})

describe('CitationList', () => {
  it('dedupes by normalized URL, keeps order and the first real title', () => {
    const list = new CitationList()
    expect(list.add('https://www.a.com/x/', '1')).toBe(true)
    expect(list.add('https://b.com')).toBe(true)
    expect(list.add('https://a.com/x', 'Article X')).toBe(true)
    expect(list.add('https://a.com/x#frag', 'Other title')).toBe(false)
    expect(list.add('ftp://c.com')).toBe(false)
    expect(list.list).toEqual([{ url: 'https://www.a.com/x/', title: 'Article X' }, { url: 'https://b.com/' }])
  })

  it('returns copies so callers can keep the list they were given', () => {
    const list = new CitationList()
    list.add('https://a.com')
    const first = list.list
    list.add('https://a.com', 'A')
    expect(first).toEqual([{ url: 'https://a.com/' }])
    expect(list.list).toEqual([{ url: 'https://a.com/', title: 'A' }])
  })

  it('accepts plain source lists', () => {
    const list = new CitationList()
    expect(list.addSources(['https://a.com', { url: 'https://b.com', title: 'B' }, 42, null])).toBe(true)
    expect(list.addSources(['https://a.com/'])).toBe(false)
    expect(list.size).toBe(2)
  })

  it('dedupeCitations cleans stored lists', () => {
    expect(
      dedupeCitations([
        { url: 'https://a.com/?utm_source=openai' },
        { url: 'https://a.com', title: 'A' },
        { url: 'javascript:void(0)', title: 'bad' },
      ]),
    ).toEqual([{ url: 'https://a.com/', title: 'A' }])
  })
})

describe('parseResponsesUsage', () => {
  it('keeps OpenAI usage where output includes reasoning', () => {
    expect(parseResponsesUsage({ input_tokens: 10, output_tokens: 50, total_tokens: 60, output_tokens_details: { reasoning_tokens: 40 } })).toEqual({
      usage: { inputTokens: 10, outputTokens: 50, reasoningTokens: 40 },
    })
  })

  it('folds xAI reasoning into output and converts ticks', () => {
    expect(
      parseResponsesUsage({ input_tokens: 32, output_tokens: 9, total_tokens: 151, output_tokens_details: { reasoning_tokens: 110 }, cost_in_usd_ticks: 25_000_000 }),
    ).toEqual({ usage: { inputTokens: 32, outputTokens: 119, reasoningTokens: 110 }, costUsd: 0.0025 })
  })
})
