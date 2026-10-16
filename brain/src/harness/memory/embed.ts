/** Embedding calls that degrade instead of failing: memory keeps working (by keywords) if Workers AI is down. */
import type { ModelClient } from '../../contracts'
import { warn } from '../helper'
import { normalizeVector } from './store'

/** bge-m3 handles ~8k tokens, but memory texts and queries are short; long queries are cut to keep calls fast. */
const MAX_EMBED_CHARS = 2000

export async function embedSafe(models: ModelClient, texts: string[]): Promise<(Float32Array | undefined)[]> {
  if (!texts.length) return []
  try {
    const vecs = await models.embed(texts.map((t) => t.slice(0, MAX_EMBED_CHARS)))
    return texts.map((_, i) => (vecs[i]?.length ? normalizeVector(vecs[i]!) : undefined))
  } catch (err) {
    warn('embed', err)
    return texts.map(() => undefined)
  }
}

export async function embedOne(models: ModelClient, text: string): Promise<Float32Array | undefined> {
  return (await embedSafe(models, [text]))[0]
}
