/** Smallest live check: one tiny JSON call per model given on the command line. `node evals/lib/ping.mjs <model>…` */
import { openRouterKey } from './key.mjs'

const key = openRouterKey()
for (const m of process.argv.slice(2)) {
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: m,
      messages: [{ role: 'user', content: 'Reply with JSON {"ok":true} only' }],
      max_tokens: 50,
      response_format: { type: 'json_object' },
    }),
  })
  const d = await r.json()
  console.log(m, '->', d.model, JSON.stringify(d.choices?.[0]?.message?.content), 'cost', d.usage?.cost, d.error?.message ?? '')
}
