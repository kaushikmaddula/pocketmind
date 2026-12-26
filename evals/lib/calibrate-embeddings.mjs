/**
 * Live calibration of bge-m3 cosine similarities (via OpenRouter's baai/bge-m3, the same model Workers AI serves),
 * used to pick the retrieval thresholds in brain/src/harness/memory/retrieve.ts. `node evals/lib/calibrate-embeddings.mjs`
 */
import { openRouterKey } from './key.mjs'

const memories = [
  'Lives in Hyderabad, India',
  'Building PocketMind, a personal AI app: Expo iOS client + Cloudflare Worker "Brain"',
  'Prefers short answers with the recommendation first',
  'Uses an iPhone and dictates messages with Wispr Flow',
  'Monthly AI budget is about $60',
  'Has a shop billing app for a phone store, deployed on Cloudflare',
  'Vegetarian; does not eat eggs',
  'Always give prices in rupees',
  'Wants to launch Reel Vault on the App Store',
  'Sister is getting married in December 2026',
]
const queries = [
  'what laptop should I buy under 1 lakh',
  'my durable object keeps resetting state, why?',
  'suggest a dinner recipe for tonight',
  'how much does claude opus cost per month for my usage',
  'hi',
  'plan a gift for my sister',
  'write the app store description for my reels app',
]

const key = openRouterKey()
const r = await fetch('https://openrouter.ai/api/v1/embeddings', {
  method: 'POST',
  headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'baai/bge-m3', input: [...memories, ...queries] }),
})
const d = await r.json()
if (!d.data) throw new Error(JSON.stringify(d).slice(0, 300))
const vecs = d.data.map((x) => {
  const v = x.embedding
  const n = Math.hypot(...v)
  return v.map((y) => y / n)
})
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)
for (let q = 0; q < queries.length; q++) {
  const qv = vecs[memories.length + q]
  const scored = memories.map((m, i) => [dot(qv, vecs[i]).toFixed(3), m]).sort((a, b) => b[0] - a[0])
  console.log(`\nQ: ${queries[q]}`)
  for (const [s, m] of scored.slice(0, 4)) console.log(`  ${s}  ${m}`)
  console.log(`  … lowest ${scored.at(-1)[0]}`)
}
console.log('\ndims', vecs[0].length, 'cost', d.usage?.cost)
