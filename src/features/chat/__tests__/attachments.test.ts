import { describe, expect, it } from 'vitest'
import {
  attachOptions,
  canModelRead,
  compatibilityWarning,
  composeMessageText,
  fenceTextFile,
  languageForFile,
  looksBinary,
  unreadableKinds,
} from '../attachments'

describe('attachOptions', () => {
  it('offers only what the model accepts, text files always', () => {
    expect(attachOptions({ kind: 'chat', inputModalities: ['text'] })).toEqual(['text'])
    expect(attachOptions({ kind: 'chat', inputModalities: ['text', 'image'] })).toEqual(['camera', 'photos', 'text'])
    expect(attachOptions({ kind: 'chat', inputModalities: ['text', 'image', 'file'] })).toEqual(['camera', 'photos', 'pdf', 'text'])
  })

  it('offers nothing for image-generation models or no model', () => {
    expect(attachOptions({ kind: 'image', inputModalities: ['text', 'image'] })).toEqual([])
    expect(attachOptions(undefined)).toEqual([])
  })
})

describe('compatibility', () => {
  const textOnly = { inputModalities: ['text' as const] }

  it('checks attachment kinds against input modalities', () => {
    expect(canModelRead({ inputModalities: ['image'] }, { kind: 'image' })).toBe(true)
    expect(canModelRead({ inputModalities: ['image'] }, { kind: 'file' })).toBe(false)
  })

  it('lists distinct unreadable kinds in a stable order', () => {
    expect(unreadableKinds(textOnly, [{ kind: 'file' }, { kind: 'image' }, { kind: 'image' }])).toEqual(['image', 'file'])
    expect(unreadableKinds({ inputModalities: ['text', 'image'] }, [{ kind: 'image' }])).toEqual([])
  })

  it('builds a one-line warning', () => {
    expect(compatibilityWarning('GPT-3.5', ['image'])).toBe("GPT-3.5 can't see images — they'll be skipped.")
    expect(compatibilityWarning('Llama', ['image', 'file'])).toBe("Llama can't see images or read PDFs — they'll be skipped.")
    expect(compatibilityWarning('Llama', [])).toBeNull()
  })
})

describe('text files', () => {
  it('maps extensions to fence languages', () => {
    expect(languageForFile('main.TS')).toBe('typescript')
    expect(languageForFile('notes.txt')).toBe('')
    expect(languageForFile('Makefile')).toBe('')
  })

  it('fences with more backticks than the content uses', () => {
    expect(fenceTextFile('a.md', 'x\n```js\ny\n```\n')).toBe('File: a.md\n````markdown\nx\n```js\ny\n```\n````')
    expect(fenceTextFile('data.csv', 'a,b\r\n1,2')).toBe('File: data.csv\n```csv\na,b\n1,2\n```')
  })

  it('appends files after the typed text', () => {
    expect(composeMessageText('  Summarize  ', [{ name: 'n.txt', text: 'hello' }])).toBe('Summarize\n\nFile: n.txt\n```\nhello\n```')
    expect(composeMessageText('', [{ name: 'n.txt', text: 'hello' }])).toBe('File: n.txt\n```\nhello\n```')
  })

  it('detects binary content', () => {
    expect(looksBinary('PK\u0003\u0004\u0000\u0000')).toBe(true)
    expect(looksBinary('plain text')).toBe(false)
  })
})
