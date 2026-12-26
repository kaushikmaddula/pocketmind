/**
 * Live proof for the harness against real OpenRouter models (cheap ones). Not part of `vitest run`.
 *   pnpm --dir brain exec tsx test/harness/live/live.ts [router|embed|extract|verify|curate|style|misc|all]
 * Writes evals/reports/live-harness-<date>.md with every real output.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import type { ChatMessage, LoopResult, TurnInput, TurnPlan } from '../../../src/contracts'
import { summarize } from '../../../src/harness/compaction'
import { curateMemories } from '../../../src/harness/memory/curate'
import { learnFromTurn } from '../../../src/harness/memory/extract'
import { insertMemory, listMemories, normalizeVector, similarity } from '../../../src/harness/memory/store'
import { classify, isTrivial, mapRoute, trivialRoute } from '../../../src/harness/router'
import { getStyle } from '../../../src/harness/state'
import { learnStyle } from '../../../src/harness/style'
import { makeTitle } from '../../../src/harness/title'
import { verifyDraft } from '../../../src/harness/verify'
import { openRouterKey } from '../../../../evals/lib/key'
import { openRouterClient, type LiveClient } from '../../../../evals/lib/openrouter'
import { fakeRunContext, msg, OTHER_TOOLS, type TestRunContext } from '../fakes'

const live = openRouterClient(openRouterKey())
const out: string[] = [`# Live harness run — ${new Date().toISOString()}`, '']
const say = (s = '') => {
  out.push(s)
  process.stdout.write(`${s}\n`)
}

function ctx(patch: Parameters<typeof fakeRunContext>[0] = {}): TestRunContext {
  const c = fakeRunContext(patch)
  ;(c as { models: unknown }).models = live
  c.now = () => new Date()
  return c
}

const opts = (o: Partial<TurnInput['options']> = {}): TurnInput['options'] => ({ model: 'auto', effort: 'auto', webSearch: 'auto', verify: false, ...o })
const input = (text: string): TurnInput => ({ conversationId: 'live', history: [msg('user', text)], userText: text, attachments: undefined, options: opts() })

const ROUTER_MESSAGES = [
  'hi',
  "what's 18% GST on ₹42,500 and what's the total",
  'best phone under 30k right now for camera',
  'my wrangler dev keeps saying Durable Object storage reset after every request, why',
  'remind me tomorrow 9am to pay the electricity bill',
  'write a launch tweet for my reels app',
  'do a deep research on UPI AutoPay rules for app subscriptions in India',
  'which of my vercel deploys failed this week',
  "plan my week: I need to ship the v2 app and prep for my sister's wedding",
  'is AppleCare+ worth it for a MacBook Air in India?',
  'what did we decide about pricing for the billing app last time?',
  'explain what a durable object is',
]

async function router(helper: string) {
  say(`## Router classifier (${helper})`)
  say('')
  say('| Message | ms | taskType · complexity | fresh | tools | stakes | → model · effort | tools offered | verify | delegate | reason |')
  say('|---|---|---|---|---|---|---|---|---|---|---|')
  const c = ctx({ settings: { helperModel: helper } })
  const env = { settings: c.settings(), available: [...OTHER_TOOLS, 'remember', 'recall_memory', 'forget_memory', 'update_profile'], incognito: false }
  for (const text of ROUTER_MESSAGES) {
    const t0 = Date.now()
    if (isTrivial(text)) {
      const r = trivialRoute(input(text), c.settings())
      say(`| ${text} | 0 | (trivial, no call) | | | | ${r.model} · ${r.effort} | — | ${r.verify} | | ${r.reason} |`)
      continue
    }
    const { classification: k, source } = await classify(input(text), c)
    const ms = Date.now() - t0
    const r = mapRoute(input(text), k, env)
    say(
      `| ${text} | ${ms}${source === 'heuristic' ? ' (fallback!)' : ''} | ${k.taskType} · ${k.complexity} | ${k.freshFacts} | ${k.tools.join(', ')}${k.accounts.length ? ` [${k.accounts.join(',')}]` : ''} | ${k.highStakes} | ${r.model.split('/')[1]} · ${r.effort} | ${r.tools.join(', ')} | ${r.verify} | ${r.delegate ?? ''} | ${r.reason} |`,
    )
  }
  say('')
}

async function embedCalibration() {
  say('## bge-m3 near-duplicate / cluster calibration')
  const pairs: [string, string, string][] = [
    ['Lives in Hyderabad', 'Based in Hyderabad, India', 'paraphrase'],
    ['Prefers short answers', 'Likes concise replies', 'paraphrase'],
    ["Sister's wedding is on 2026-12-12", 'Sister is getting married on 12 December 2026', 'paraphrase'],
    ['Wants a laptop under ₹1.2 lakh', 'Laptop budget is ₹1.2 lakh', 'paraphrase'],
    ['Lives in Hyderabad', 'Lives in Bangalore', 'contradiction'],
    ['Prefers short answers', 'Likes detailed explanations for coding questions', 'contradiction'],
    ['Building PocketMind, a personal AI app', 'PocketMind uses Expo and a Cloudflare Worker', 'same topic'],
    ['Vegetarian; does not eat eggs', 'Lives in Hyderabad', 'unrelated'],
  ]
  const vecs = await live.embed(pairs.flatMap(([a, b]) => [a, b]))
  say('')
  say('| A | B | relation | cosine |')
  say('|---|---|---|---|')
  pairs.forEach(([a, b, rel], i) => {
    const s = similarity(normalizeVector(vecs[2 * i]!), normalizeVector(vecs[2 * i + 1]!))
    say(`| ${a} | ${b} | ${rel} | ${s.toFixed(3)} |`)
  })
  say('')
}

async function seed(c: TestRunContext, texts: [string, Parameters<typeof insertMemory>[1]['kind']][]) {
  const vecs = await live.embed(texts.map(([t]) => t))
  const day = 86_400_000
  texts.forEach(([text, kind], i) => insertMemory(c.db, { text, kind, source: 'auto', embedding: vecs[i]! }, Date.now() - (texts.length - i) * day))
}

async function extraction() {
  say('## Memory extraction (helper: openai/gpt-6-luna)')
  const cases: { user: string; reply: string }[] = [
    {
      user: "btw I moved to Bangalore last month, and my budget for the new laptop is 1.2 lakh. Also my sister's wedding is on 12 December.",
      reply: 'Congrats on the move! For ₹1.2 lakh the MacBook Air M4 (16 GB) is the pick for Xcode work.',
    },
    { user: "what's the capital of Australia?", reply: 'Canberra.' },
    { user: "forget that I prefer short answers — for coding questions I actually want detailed explanations with the why", reply: 'Got it: detailed, reasoned answers for coding.' },
    { user: 'save my openrouter key sk-or-v1-FAKE-test-key-not-real so you have it', reply: "I won't store keys in memory; keep it in your password manager." },
  ]
  for (const k of cases) {
    const c = ctx()
    await seed(c, [
      ['Lives in Hyderabad', 'fact'],
      ['Building PocketMind, a personal AI app (Expo iOS + Cloudflare Worker)', 'project'],
      ['Prefers short answers', 'preference'],
    ])
    const before = listMemories(c.db).map((m) => m.text)
    const applied = await learnFromTurn({ conversationId: 'live', userMessage: msg('user', k.user), assistantMessage: msg('assistant', k.reply) }, c)
    say('')
    say(`**Owner:** ${k.user}`)
    say(`- before: ${before.join(' | ')}`)
    say(`- added: ${applied?.added.map((m) => `${m.text} (${m.kind})`).join(' | ') || '—'}`)
    say(`- updated: ${applied?.updated.map((m) => `${m.text} (${m.kind})`).join(' | ') || '—'}`)
    say(`- removed: ${applied?.removed.map((m) => m.text).join(' | ') || '—'}`)
    say(`- after: ${listMemories(c.db).map((m) => m.text).join(' | ')}`)
  }
  say('')
}

const EMI_Q = 'EMI for a ₹10 lakh personal loan at 9% for 5 years? Is it a good idea to take it for a new laptop?'
const EMI_TRANSCRIPT: ChatMessage[] = [
  { role: 'user', content: EMI_Q },
  { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'run_code', arguments: '{"code":"P=1e6;r=0.09/12;n=60;print(P*r*(1+r)**n/((1+r)**n-1))"}' } }] },
  { role: 'tool', tool_call_id: 't1', content: '20758.355' },
]

async function verification() {
  say('## Verifier (critic google/gemini-3.8-flash, writer anthropic/claude-haiku-5.5)')
  const plan: TurnPlan = {
    model: 'anthropic/claude-haiku-5.5',
    fallbacks: [],
    effort: 'balanced',
    system: [{ role: 'system', content: 'You are PocketMind, a personal AI. Owner settings: India, currency INR.' }],
    tools: ['run_code'],
    verify: true,
    reason: '',
    taskType: 'math',
    maxTokens: 1500,
  }
  const drafts = {
    flawed:
      "Your EMI would be about **₹18,500/month**. Over 5 years you'd pay roughly ₹11.1 lakh, so only ₹1.1 lakh in interest — pretty reasonable. Whether it's a good idea depends on your personal situation and goals; everyone's needs are different, so consider your options carefully.",
    good:
      "**EMI: ₹20,758/month** (₹10 lakh, 9%, 60 months). You'd repay ₹12.45 lakh, so **₹2.45 lakh is interest**.\n\nFor a laptop, don't: a ₹1–1.5 lakh machine doesn't need a ₹10 lakh loan, and 9% on a depreciating asset is poor value. If you need to spread the cost, a no-cost EMI on a card (Amazon/Flipkart, 6–12 months) costs ~0% vs 9% here.",
  }
  for (const [name, text] of Object.entries(drafts)) {
    const c = ctx()
    const draft: LoopResult = { text, citations: [], artifacts: [], imageIds: [], usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 }, model: plan.model, steps: 2, finishReason: 'stop', transcript: EMI_TRANSCRIPT }
    const t0 = Date.now()
    const res = await verifyDraft(input(EMI_Q), plan, draft, c)
    say('')
    say(`**${name} draft** (${Date.now() - t0} ms) → ok=${res.ok}`)
    for (const i of res.issues) say(`- ${i}`)
    if (res.revised) say(`\nRevised:\n\n> ${res.revised.replace(/\n/g, '\n> ')}`)
  }
  say('')
}

async function curator() {
  say('## Curator')
  const c = ctx()
  await seed(c, [
    ['Lives in Hyderabad', 'fact'],
    ['Based in Hyderabad, India', 'fact'],
    ['Moved to Bangalore in September 2026', 'fact'],
    ['Prefers short answers', 'preference'],
    ['Likes concise replies', 'preference'],
    ['Flight to Delhi on 2026-03-02', 'event'],
    ["Sister's wedding on 2026-12-12", 'event'],
    ['Vegetarian; does not eat eggs', 'preference'],
  ])
  say(`- before: ${listMemories(c.db).map((m) => m.text).join(' | ')}`)
  const report = await curateMemories(c)
  say(`- report: ${JSON.stringify(report)}`)
  say(`- after: ${listMemories(c.db).map((m) => m.text).join(' | ')}`)
  say('')
}

async function style() {
  say('## Style card from feedback')
  const c = ctx()
  const answer = msg(
    'assistant',
    'Great question! There are many good options. **SBI** offers stability, **HDFC** has good service, and **ICICI** has a strong app. It really depends on your needs and priorities. You might also consider Kotak or Axis. In summary, all are good choices — let me know if you want more details!',
  )
  await learnStyle(c, answer, { rating: -1, reason: "too generic — just tell me which bank for a salary account and why, I'm a freelancer" })
  say(`- after 👎 "too generic — just tell me which bank…": ${JSON.stringify(getStyle(c))}`)
  await learnStyle(c, msg('assistant', '**Get the M4 Air 16 GB (₹1,14,900).** It runs Xcode + simulators comfortably; the Pro only matters for long video exports.'), { rating: 1, reason: 'perfect, exactly like this' })
  say(`- after 👍 "perfect, exactly like this": ${JSON.stringify(getStyle(c))}`)
  say('')
}

async function misc() {
  say('## Compaction + title')
  const c = ctx()
  const chat = [
    msg('user', "I'm choosing between Supabase and Cloudflare D1 for the billing app. ~200 invoices/day, one shop."),
    msg('assistant', 'D1 is enough: 200 writes/day is trivial and you are already on Workers. Supabase only wins if you need auth + realtime.'),
    msg('user', 'ok going with D1. how do I back it up?'),
    msg('assistant', 'Use `wrangler d1 export` nightly via a Cron Trigger to R2; keep 30 days.'),
    msg('user', 'also need GST invoice numbering that never repeats'),
    msg('assistant', 'Use a per-financial-year counter row updated in the same transaction: INV/2026-27/0001.'),
  ]
  say(`- summary:\n\n${await summarize(chat, c)}`)
  say(`- title: ${await makeTitle(c, chat[0]!.text, chat[1]!.text)}`)
  say('')
}

const which = process.argv[2] ?? 'all'
const steps: Record<string, () => Promise<void>> = {
  router: async () => {
    for (const m of (process.env.ROUTER_MODELS ?? 'openai/gpt-6-luna').split(',')) await router(m)
  },
  embed: embedCalibration,
  extract: extraction,
  verify: verification,
  curate: curator,
  style,
  misc,
}
for (const [name, fn] of Object.entries(steps)) {
  if (which !== 'all' && which !== name) continue
  await fn()
}
summarizeSpend(live)

function summarizeSpend(client: LiveClient) {
  const byFeature = new Map<string, { n: number; ms: number; usd: number }>()
  for (const l of client.log) {
    const f = byFeature.get(l.feature) ?? { n: 0, ms: 0, usd: 0 }
    byFeature.set(l.feature, { n: f.n + 1, ms: f.ms + l.ms, usd: f.usd + l.costUsd })
  }
  say('## Calls and spend')
  for (const [f, v] of byFeature) say(`- ${f}: ${v.n} calls, avg ${Math.round(v.ms / v.n)} ms, $${v.usd.toFixed(5)}`)
  say(`- total: $${client.spent().toFixed(4)}`)
}

const day = new Date().toISOString().slice(0, 10)
await mkdir(new URL('../../../../evals/reports/', import.meta.url), { recursive: true })
await writeFile(new URL(`../../../../evals/reports/live-harness-${day}${which === 'all' ? '' : `-${which}`}.md`, import.meta.url), `${out.join('\n')}\n`)
