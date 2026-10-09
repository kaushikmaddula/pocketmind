import { describe, expect, it } from 'vitest'
import { contextBudget, estimateAttachmentTokens, estimateMessageTokens, estimateTextTokens, fullContextBudget, IMAGE_TOKENS, outputCapFor } from '../tokens'

describe('token estimates', () => {
  it('counts text at ~3.5 characters per token', () => {
    expect(estimateTextTokens('')).toBe(0)
    expect(estimateTextTokens('a'.repeat(35))).toBe(10)
    expect(estimateTextTokens('a'.repeat(36))).toBe(11)
  })

  it('counts images flat and PDFs by size', () => {
    expect(estimateAttachmentTokens({ kind: 'image', mimeType: 'image/jpeg', size: 3_000_000 })).toBe(IMAGE_TOKENS)
    expect(estimateAttachmentTokens({ kind: 'file', mimeType: 'application/pdf', size: 400_000 })).toBe(10_000)
    expect(estimateAttachmentTokens({ kind: 'file', mimeType: 'application/pdf', size: 1_000 })).toBe(500)
    expect(estimateAttachmentTokens({ kind: 'file', mimeType: 'application/pdf', size: 50_000_000 })).toBe(50_000)
  })

  it('adds per-message overhead and attachments', () => {
    const image = { kind: 'image' as const, mimeType: 'image/png', size: 10 }
    expect(estimateMessageTokens({ content: 'a'.repeat(35) })).toBe(14)
    expect(estimateMessageTokens({ content: 'a'.repeat(35), attachments: [image, image] })).toBe(14 + 2 * IMAGE_TOKENS)
  })
})

describe('context budget', () => {
  it('is min(context, 64k) minus reserved output minus 10 %', () => {
    expect(contextBudget({ contextLength: 128_000 })).toEqual({ window: 64_000, reservedOutput: 4096, budget: 64_000 - 4096 - 6400 })
    expect(contextBudget({ contextLength: 1_000_000 }, 16_384)).toEqual({ window: 64_000, reservedOutput: 16_384, budget: 64_000 - 16_384 - 6400 })
    expect(contextBudget({ contextLength: 32_768 }, 8192).budget).toBe(Math.floor(32_768 - 8192 - 3276.8))
  })

  it('assumes 32k when the context is unknown', () => {
    expect(contextBudget({}).window).toBe(32_000)
    expect(contextBudget({}).budget).toBe(32_000 - 4096 - 3200)
  })

  it('never reserves more than half of a tiny window', () => {
    expect(contextBudget({ contextLength: 4096 })).toEqual({ window: 4096, reservedOutput: 2048, budget: Math.floor(4096 - 2048 - 409.6) })
  })

  it('uses the whole window when compaction is off', () => {
    expect(fullContextBudget({ contextLength: 200_000 }).budget).toBe(200_000 - 4096 - 20_000)
  })
})

describe('output cap', () => {
  it('leaves large-context and image models to the provider default', () => {
    expect(outputCapFor({ contextLength: 128_000, kind: 'chat' })).toBeUndefined()
    expect(outputCapFor({ contextLength: undefined, kind: 'chat' })).toBeUndefined()
    expect(outputCapFor({ contextLength: 8000, kind: 'image' })).toBeUndefined()
  })

  it('caps small-context models at about a quarter of the window', () => {
    expect(outputCapFor({ contextLength: 32_768, kind: 'chat' })).toBe(8192)
    expect(outputCapFor({ contextLength: 65_536, kind: 'chat' })).toBe(16_384)
    expect(outputCapFor({ contextLength: 8192, kind: 'chat' })).toBe(2048)
    expect(outputCapFor({ contextLength: 2048, kind: 'chat' })).toBe(1024)
  })
})
