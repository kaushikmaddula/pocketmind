import { describe, expect, it } from 'vitest'
import { chunkPages, chunkText, clip, cosine, blobToVec, vecToBlob, keywordScore, parseDataUrl, selectRelevant, timestamp, toBase64, fromBase64, tokenize, int } from '../../src/tools/util/text'
import { rrf } from '../../src/tools/util/rank'

describe('clip', () => {
  it('leaves short text alone and says how much it cut', () => {
    expect(clip('hello', 10)).toBe('hello')
    const long = 'word '.repeat(1000)
    const c = clip(long, 200)
    expect(c.length).toBeLessThanOrEqual(200)
    expect(c).toMatch(/truncated \d+ chars/)
  })
})

describe('tokenize + keywordScore', () => {
  it('drops stopwords, keeps numbers and Indic text', () => {
    expect(tokenize('What is the price of iPhone 17 in India?')).toEqual(['price', 'iphone', '17', 'india'])
    expect(tokenize('हैदराबाद मौसम')).toEqual(['हैदराबाद', 'मौसम'])
  })
  it('scores relevant text higher and matches word forms', () => {
    const q = tokenize('refund policy prices')
    expect(keywordScore(q, 'Our refund policy allows returns within 30 days.')).toBeGreaterThan(keywordScore(q, 'We sell shoes and bags.'))
    expect(keywordScore(tokenize('pricing'), 'The prices went up')).toBeGreaterThan(0)
  })
})

describe('chunkText', () => {
  const doc = Array.from({ length: 40 }, (_, i) => `## Section ${i}\n\nParagraph ${i} ${'lorem ipsum dolor sit amet '.repeat(8)}`).join('\n\n')
  it('makes chunks near the target size without losing text', () => {
    const chunks = chunkText(doc, 600)
    expect(chunks.length).toBeGreaterThan(5)
    for (const c of chunks) expect(c.length).toBeLessThan(900)
    const words = (s: string) => s.replace(/\s+/g, ' ').trim()
    expect(words(chunks.join('\n\n'))).toBe(words(doc))
  })
  it('never ends a chunk on a dangling heading', () => {
    for (const c of chunkText(doc, 300)) expect(c.trim().split('\n').at(-1)).not.toMatch(/^#+ /)
  })
  it('splits a giant paragraph by sentences', () => {
    const p = 'This is a sentence. '.repeat(300)
    const chunks = chunkText(p, 500)
    expect(chunks.length).toBeGreaterThan(8)
    expect(chunks.every((c) => c.length <= 520)).toBe(true)
  })
  it('chunkPages remembers pages', () => {
    const c = chunkPages(['page one text', 'page two text'])
    expect(c.map((x) => x.page)).toEqual([1, 2])
  })
})

describe('selectRelevant', () => {
  it('keeps the intro plus the passages that answer the question, in order', () => {
    const parts = [
      'Intro: this is the Acme phone review.',
      ...Array.from({ length: 30 }, (_, i) => `Filler paragraph ${i} about design and colours ${'blah '.repeat(60)}`),
      'Battery life: the battery lasts 31 hours of video playback in our test.',
      ...Array.from({ length: 30 }, (_, i) => `More filler ${i} ${'blah '.repeat(60)}`),
    ]
    const text = parts.join('\n\n')
    const out = selectRelevant(text, 'how long does the battery last', 1500)
    expect(out.length).toBeLessThanOrEqual(1600)
    expect(out.startsWith('Intro')).toBe(true)
    expect(out).toContain('31 hours')
    expect(out).toContain('…')
  })
})

describe('vectors and encoding', () => {
  it('cosine, blob roundtrip, rrf', () => {
    const v = new Float32Array([1, 2, 3])
    expect(cosine(v, v)).toBeCloseTo(1)
    expect(Array.from(blobToVec(vecToBlob(v)))).toEqual([1, 2, 3])
    const fused = rrf([['a', 'b'], ['b', 'c']])
    expect([...fused.entries()].sort((x, y) => y[1] - x[1])[0]?.[0]).toBe('b')
  })
  it('base64 + data URLs', () => {
    const bytes = new Uint8Array(70_000).map((_, i) => i % 256)
    expect(fromBase64(toBase64(bytes))).toEqual(bytes)
    const p = parseDataUrl(`data:image/png;base64,${toBase64(new Uint8Array([1, 2, 3]))}`)
    expect(p?.mime).toBe('image/png')
    expect(Array.from(p?.bytes ?? [])).toEqual([1, 2, 3])
    expect(new TextDecoder().decode(parseDataUrl('data:text/plain,hi%20there')?.bytes)).toBe('hi there')
  })
  it('timestamps and int args', () => {
    expect(timestamp(195)).toBe('3:15')
    expect(timestamp(3725)).toBe('1:02:05')
    expect(int('7', 5, 1, 10)).toBe(7)
    expect(int(99, 5, 1, 10)).toBe(10)
    expect(int(undefined, 5, 1, 10)).toBe(5)
  })
})
