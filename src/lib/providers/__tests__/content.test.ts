import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '@/lib/types'
import { clearEncodingCache, userContentParts } from '../content'
import { model } from './helpers'

const m = model({ provider: 'openai', id: 'gpt-5-mini', inputModalities: ['text', 'image', 'file'] })

/** A fresh Blob per call (like a Dexie read) whose reads are counted. */
function attachment(id: string, reads: { n: number }, bytes = [1, 2, 3], kind: Attachment['kind'] = 'image', mimeType = 'image/png'): Attachment {
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType })
  Object.defineProperty(blob, 'arrayBuffer', {
    value: vi.fn(async () => {
      reads.n++
      return new Uint8Array(bytes).buffer
    }),
  })
  return { id, kind, name: `${id}.bin`, mimeType, size: bytes.length, blob }
}

beforeEach(() => {
  clearEncodingCache()
})

describe('attachment encoding cache', () => {
  it('encodes each attachment once across turns, keyed by id', async () => {
    const reads = { n: 0 }
    const first = await userContentParts({ role: 'user', content: 'see', attachments: [attachment('img1', reads)] }, m)
    const again = await userContentParts({ role: 'user', content: 'see', attachments: [attachment('img1', reads)] }, m)
    expect(reads.n).toBe(1)
    expect(again).toEqual(first)
    expect(first[1]).toMatchObject({ type: 'image', dataUrl: 'data:image/png;base64,AQID' })
    await userContentParts({ role: 'user', content: '', attachments: [attachment('img2', reads)] }, m)
    expect(reads.n).toBe(2)
  })

  it('shares one encode between concurrent requests and caches PDFs and inlined text files', async () => {
    const reads = { n: 0 }
    const msg = () => ({
      role: 'user' as const,
      content: '',
      attachments: [attachment('pdf', reads, [37, 80, 68, 70], 'file', 'application/pdf'), attachment('notes', reads, [104, 105], 'file', 'text/plain')],
    })
    const [a, b] = await Promise.all([userContentParts(msg(), m), userContentParts(msg(), m)])
    expect(a).toEqual(b)
    expect(reads.n).toBe(2)
    await userContentParts(msg(), m)
    expect(reads.n).toBe(2)
    expect(a[1]).toEqual({ type: 'text', text: 'File: notes.bin\n```\nhi\n```' })
  })

  it('evicts the least recently used entries beyond its cap', async () => {
    const reads = { n: 0 }
    for (let i = 0; i < 30; i++) await userContentParts({ role: 'user', content: '', attachments: [attachment(`a${i}`, reads)] }, m)
    expect(reads.n).toBe(30)
    await userContentParts({ role: 'user', content: '', attachments: [attachment('a29', reads)] }, m)
    expect(reads.n).toBe(30)
    await userContentParts({ role: 'user', content: '', attachments: [attachment('a0', reads)] }, m)
    expect(reads.n).toBe(31)
  })

  it('does not cache failures', async () => {
    const blob = new Blob(['x'])
    let fail = true
    Object.defineProperty(blob, 'arrayBuffer', {
      value: async () => {
        if (fail) throw new Error('read failed')
        return new Uint8Array([1]).buffer
      },
    })
    const att: Attachment = { id: 'flaky', kind: 'image', name: 'f.png', mimeType: 'image/png', size: 1, blob }
    await expect(userContentParts({ role: 'user', content: '', attachments: [att] }, m)).rejects.toThrow('read failed')
    fail = false
    expect((await userContentParts({ role: 'user', content: '', attachments: [att] }, m))[0]).toMatchObject({ dataUrl: 'data:image/png;base64,AQ==' })
  })
})
