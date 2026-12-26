/**
 * Hybrid relevance: keyword (BM25-ish) + meaning (bge-m3 cosine), fused so either signal alone can surface a passage.
 * Embeddings are optional — if Workers AI fails, keyword ranking still works.
 */
import type { ModelClient } from '../../contracts'
import { cosine, idfFor, keywordScore, tokenize } from './text'

/** Reciprocal-rank fusion of several best-first id lists. */
export function rrf(lists: string[][], k = 60): Map<string, number> {
  const scores = new Map<string, number>()
  for (const list of lists) list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)))
  return scores
}

/** Scores each text for the query; returns one number per text (higher = better). */
export async function hybridScores(models: Pick<ModelClient, 'embed'> | undefined, query: string, texts: string[], opts: { semantic?: boolean; maxEmbed?: number } = {}): Promise<number[]> {
  const terms = tokenize(query)
  const idf = idfFor(terms, texts)
  const kw = texts.map((t) => keywordScore(terms, t, idf))
  const kwMax = Math.max(0, ...kw) || 1
  if (opts.semantic === false || !models || texts.length === 0 || texts.length > (opts.maxEmbed ?? 300)) return kw
  try {
    const vecs = await models.embed([query, ...texts.map((t) => t.slice(0, 2000))])
    const q = vecs[0]
    if (!q || vecs.length !== texts.length + 1) return kw
    return texts.map((_, i) => {
      const sem = cosine(q, vecs[i + 1] as Float32Array)
      // bge-m3 cosine for unrelated text sits around 0.3–0.45; stretch the useful band
      const semNorm = Math.max(0, (sem - 0.3) / 0.5)
      return 0.6 * semNorm + 0.4 * ((kw[i] as number) / kwMax)
    })
  } catch {
    return kw
  }
}
