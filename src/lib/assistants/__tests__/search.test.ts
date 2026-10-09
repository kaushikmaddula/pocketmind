import { describe, expect, it } from 'vitest'
import type { SavedPrompt } from '@/lib/types'
import { searchPrompts } from '../search'

function prompt(id: string, title: string, text: string): SavedPrompt {
  return { id, title, text, createdAt: 0, updatedAt: 0 }
}

const prompts = [
  prompt('body', 'Make it shorter', 'Summarize and shorten this text'),
  prompt('word', 'Quick summary', 'TL;DR please'),
  prompt('prefix', 'Summarize this', 'Summarize the text below'),
  prompt('scattered', 'Email summarizer', 'Turn this email into a reply'),
  prompt('other', 'Explain like I’m 5', 'Explain this simply'),
]

const ids = (list: SavedPrompt[]) => list.map((p) => p.id)

describe('searchPrompts', () => {
  it('returns everything in original order for an empty query', () => {
    expect(ids(searchPrompts(prompts, ''))).toEqual(ids(prompts))
    expect(ids(searchPrompts(prompts, '   '))).toEqual(ids(prompts))
  })

  it('ranks title matches above body matches', () => {
    expect(ids(searchPrompts(prompts, 'summ'))).toEqual(['prefix', 'word', 'scattered', 'body'])
  })

  it('ranks title prefix > title word start > title substring', () => {
    const list = [prompt('sub', 'Resummarize', ''), prompt('start', 'Quick summarize', ''), prompt('pre', 'Summarize', '')]
    expect(ids(searchPrompts(list, 'summarize'))).toEqual(['pre', 'start', 'sub'])
  })

  it('matches every word across title and body, case- and accent-insensitive', () => {
    expect(ids(searchPrompts(prompts, 'EMAIL reply'))).toEqual(['scattered'])
    expect(ids(searchPrompts([prompt('fr', 'Résumé', 'Écris un résumé')], 'resume'))).toEqual(['fr'])
  })

  it('returns nothing when no prompt matches', () => {
    expect(searchPrompts(prompts, 'zebra')).toEqual([])
  })

  it('treats regex characters literally', () => {
    expect(ids(searchPrompts([prompt('q', 'What? (short)', '')], '(short'))).toEqual(['q'])
  })
})
