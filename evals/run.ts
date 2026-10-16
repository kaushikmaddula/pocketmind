/**
 * PocketMind answer-quality evals.
 *
 *   pnpm --dir brain exec tsx ../evals/run.ts --mode baseline,v2 --model anthropic/claude-sonnet-5.5 --limit 5
 *   BRAIN_URL=https://… BRAIN_TOKEN=… pnpm --dir brain exec tsx ../evals/run.ts --mode brain
 *
 * Modes
 *   baseline  straight to OpenRouter with the v1 default prompt (src/lib/engine/systemPrompt.ts) and the owner facts as
 *             a flat v1-style memory list — what v1 would send.
 *   v2        straight to OpenRouter with the harness v2 prompt (persona, profile, relevant memories by bge-m3, router
 *             task guidance), same model, no tools. Isolates the prompt + context change.
 *   brain     the live Brain: POST /v1/chat (SSE), full harness incl. router, tools and verification.
 * Both offline modes use evals/fixtures/ (a synthetic stand-in for the owner's profile and memories); the Brain uses
 * whatever profile and memories it holds.
 *
 * Each answer is scored 1–5 by an LLM judge on specificity, correctness, directness, personalization, length and
 * grounding against the question's rubric; the report goes to evals/reports/<date>-<modes>.md.
 *
 * Flags: --mode a,b  --model <id> (offline modes)  --judge <id>  --ids a,b  --limit N  --concurrency N  --out name
 *        --with-memory (brain mode: not incognito, so memories are read — and the eval chats are learned from)
 *        --seed-fixtures (brain mode, local Brain only: load the fixture profile + memories first)
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { Memory, MemoryKind, TaskType } from '../shared/protocol'
import type { ChatMessage } from '../brain/src/contracts'
import { stableSystemPrompt as v1Stable, volatileSystemPrompt as v1Volatile } from '../src/lib/engine/systemPrompt'
import { selectMemories } from '../brain/src/harness/memory/retrieve'
import { normalizeVector, type StoredMemory } from '../brain/src/harness/memory/store'
import { buildSystemMessages } from '../brain/src/harness/prompt'
import { classify, mapRoute } from '../brain/src/harness/router'
import { DEFAULT_ROUTING } from '../brain/src/core/settings'
import { extractJsonObject } from '../brain/src/harness/text'
import type { HarnessCtx } from '../brain/src/harness/helper'
import { openRouterKey } from './lib/key'
import { openRouterClient, type LiveClient } from './lib/openrouter'

interface Question {
  id: string
  category: string
  question: string
  needs: string[]
  rubric: string[]
  history?: { role: 'user' | 'assistant'; text: string }[]
}

type Mode = 'baseline' | 'v2' | 'brain'

interface Answer {
  mode: Mode
  id: string
  text: string
  ms: number
  model: string
  tools: string[]
  route?: string
  error?: string
}

interface Score {
  specificity: number
  correctness: number
  directness: number
  personalization: number
  length: number
  grounding: number
  overall: number
  notes: string
}

const DIMS = ['specificity', 'correctness', 'directness', 'personalization', 'length', 'grounding'] as const

const ROOT = new URL('./', import.meta.url)
const TIMEZONE = 'Asia/Kolkata'

function args(): Record<string, string> {
  const out: Record<string, string> = {}
  const a = process.argv.slice(2)
  for (let i = 0; i < a.length; i++) {
    const k = a[i]!
    if (k.startsWith('--')) out[k.slice(2)] = a[i + 1] && !a[i + 1]!.startsWith('--') ? a[++i]! : 'true'
  }
  return out
}

async function loadQuestions(): Promise<Question[]> {
  const raw = await readFile(new URL('questions.jsonl', ROOT), 'utf8')
  return raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Question)
}

async function loadFixtures(): Promise<{ profile: string; memories: { text: string; kind: MemoryKind }[] }> {
  const profile = await readFile(new URL('fixtures/profile.md', ROOT), 'utf8')
  const memories = JSON.parse(await readFile(new URL('fixtures/memories.json', ROOT), 'utf8')) as { text: string; kind: MemoryKind }[]
  return { profile, memories }
}

const historyMessages = (q: Question): ChatMessage[] =>
  (q.history ?? []).map((h) => (h.role === 'user' ? { role: 'user', content: h.text } : { role: 'assistant', content: h.text }))

// ───────────────────────────── offline modes ─────────────────────────────

/** v1 memory block (src/lib/memory/prompt.ts format): every fact, newest first, flat. */
function v1MemoryPrompt(lines: string[]): string {
  return `## What you know about the user\nThese facts come from earlier conversations. Use them naturally when relevant. Don't recite them or mention having memory unless asked.${lines.map((l) => `\n- ${l}`).join('')}`
}

function baselineMessages(q: Question, fx: Awaited<ReturnType<typeof loadFixtures>>, now: Date): ChatMessage[] {
  // what v1 would have learned as memories: the profile's bullet lines + the memory list
  const facts = [...fx.profile.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2)), ...fx.memories.map((m) => m.text)]
  const clock = { now, timeZone: TIMEZONE, locale: 'en-IN' }
  return [
    { role: 'system', content: v1Stable({ clock }) },
    { role: 'system', content: v1Volatile({ memoryPrompt: v1MemoryPrompt(facts), clock }) },
    ...historyMessages(q),
    { role: 'user', content: q.question },
  ]
}

async function v2Messages(q: Question, fx: Awaited<ReturnType<typeof loadFixtures>>, now: Date, client: LiveClient, memVecs: Float32Array[]): Promise<{ messages: ChatMessage[]; route: string }> {
  const settings = {
    timezone: TIMEZONE,
    locale: 'en-IN',
    currency: 'INR',
    memoryEnabled: true,
    autoLearn: true,
    defaultEffort: 'auto' as const,
    webSearchDefault: 'auto' as const,
    routing: DEFAULT_ROUTING,
    helperModel: 'openai/gpt-6-luna',
    criticModel: 'openai/gpt-6.1-sol',
    budget: { dailyUsd: 5, monthlyUsd: 60, perTaskUsd: 1 },
    briefing: { enabled: false, time: '07:30', sections: [] },
    autoApproveTools: [],
  }
  const history = [...(q.history ?? []), { role: 'user' as const, text: q.question }].map((h, i) => ({
    id: `h${i}`,
    conversationId: 'eval',
    role: h.role,
    text: h.text,
    status: 'complete' as const,
    createdAt: now.getTime(),
  }))
  const input = { conversationId: 'eval', history, userText: q.question, attachments: undefined, options: { model: 'auto', effort: 'auto' as const, webSearch: 'off' as const, verify: false } }
  const ctx = { models: client, settings: () => settings, now: () => now } as unknown as HarnessCtx
  const context = (q.history ?? []).map((h) => h.text).join('\n')
  // routing and memory recall run in parallel, as in planTurn
  const [{ classification }, [qv, cv]] = await Promise.all([classify(input, ctx), client.embed(context ? [q.question, context] : [q.question])])
  const route = mapRoute(input, classification, { settings, available: [], incognito: false })

  const stored: StoredMemory[] = fx.memories.map((m, i) => ({
    id: `fx${i}`,
    text: m.text,
    kind: m.kind,
    source: 'import',
    createdAt: now.getTime() - 30 * 86_400_000,
    updatedAt: now.getTime() - 30 * 86_400_000,
    useCount: 0,
    embedding: memVecs[i]!,
  }))
  const { always, relevant } = selectMemories(stored, { text: `${q.question}\n${context}`, message: normalizeVector(qv!), ...(cv ? { context: normalizeVector(cv) } : {}) }, now.getTime())
  const memories: Memory[] = [...always, ...relevant.map((r) => r.memory)]
  const system = buildSystemMessages({
    now,
    settings: { timezone: TIMEZONE, locale: 'en-IN', currency: 'INR' },
    profile: { markdown: fx.profile, updatedAt: 1, interviewDone: true },
    memories,
    turn: { taskType: route.taskType as TaskType, effort: route.effort, tools: [], freshFacts: route.freshFacts, notes: route.notes },
  })
  return { messages: [...system, ...historyMessages(q), { role: 'user', content: q.question }], route: `${route.taskType}/${route.effort} · ${memories.length} mem` }
}

async function answerOffline(mode: 'baseline' | 'v2', q: Question, model: string, ctx: OfflineCtx): Promise<Answer> {
  const t0 = Date.now()
  try {
    let messages: ChatMessage[]
    let route: string | undefined
    if (mode === 'baseline') messages = baselineMessages(q, ctx.fx, ctx.now)
    else ({ messages, route } = await v2Messages(q, ctx.fx, ctx.now, ctx.client, ctx.memVecs))
    const res = await ctx.client.complete({ model, messages, maxTokens: 3000, reasoning: { effort: 'low', exclude: true }, feature: `eval-${mode}` })
    return { mode, id: q.id, text: res.text.trim(), ms: Date.now() - t0, model: res.model, tools: [], ...(route ? { route } : {}) }
  } catch (err) {
    return { mode, id: q.id, text: '', ms: Date.now() - t0, model, tools: [], error: err instanceof Error ? err.message : String(err) }
  }
}

interface OfflineCtx {
  client: LiveClient
  fx: Awaited<ReturnType<typeof loadFixtures>>
  memVecs: Float32Array[]
  now: Date
}

// ───────────────────────────── brain mode ─────────────────────────────

const isLocal = (url: string | undefined) => !!url && /127\.0\.0\.1|localhost/.test(url)

async function brainAuth(): Promise<{ url?: string; token?: string }> {
  const url = process.env.BRAIN_URL?.replace(/\/$/, '')
  // a local `wrangler dev` Brain uses the token evals/lib/dev-vars.mjs wrote
  const token =
    process.env.BRAIN_TOKEN ?? (isLocal(url) ? await readFile(new URL('../brain/.dev.vars.token', ROOT), 'utf8').then((t) => t.trim()).catch(() => undefined) : undefined)
  return { ...(url ? { url } : {}), ...(token ? { token } : {}) }
}

/**
 * --seed-fixtures: replaces a LOCAL Brain's profile and memories with the eval fixtures, so brain-mode scores are
 * comparable with the offline modes. Refuses non-local URLs (it deletes all memories).
 */
async function seedBrain(fx: Awaited<ReturnType<typeof loadFixtures>>): Promise<void> {
  const { url, token } = await brainAuth()
  if (!url || !token) throw new Error('BRAIN_URL and BRAIN_TOKEN are required')
  if (!isLocal(url)) throw new Error('--seed-fixtures only works on a local Brain (it deletes all memories)')
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${url}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`)
  }
  await call('DELETE', '/v1/memories')
  await call('PUT', '/v1/profile', { markdown: fx.profile, interviewDone: true })
  await call('PUT', '/v1/style', { rules: [], examples: [] })
  for (const m of fx.memories) await call('POST', '/v1/memories', m)
  process.stdout.write(`seeded local Brain with the fixture profile + ${fx.memories.length} memories\n`)
}

/** Sends the question (after replaying any history turns) to the live Brain and collects the streamed answer. */
async function answerBrain(q: Question, incognito: boolean): Promise<Answer> {
  const { url, token } = await brainAuth()
  const t0 = Date.now()
  if (!url || !token) return { mode: 'brain', id: q.id, text: '', ms: 0, model: '', tools: [], error: 'BRAIN_URL and BRAIN_TOKEN are required' }
  let conversationId: string | undefined
  const chat = async (text: string) => {
    const res = await fetch(`${url}/v1/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      // incognito by default so eval questions never become memories; the profile and style card still apply
      body: JSON.stringify({ text, ...(conversationId ? { conversationId } : {}), clientRequestId: `eval-${q.id}-${Date.now()}`, options: { incognito } }),
    })
    if (!res.ok || !res.body) throw new Error(`Brain ${res.status}: ${await res.text().catch(() => '')}`)
    return readSse(res.body, (id) => (conversationId = id))
  }
  try {
    // history is replayed as real turns so the Brain has the same context (its answers will differ slightly)
    for (const h of q.history ?? []) if (h.role === 'user') await chat(h.text)
    const out = await chat(q.question)
    return { mode: 'brain', id: q.id, text: out.text, ms: Date.now() - t0, model: out.model, tools: out.tools, route: out.route }
  } catch (err) {
    return { mode: 'brain', id: q.id, text: '', ms: Date.now() - t0, model: '', tools: [], error: err instanceof Error ? err.message : String(err) }
  }
}

async function readSse(body: ReadableStream<Uint8Array>, onConversation: (id: string) => void): Promise<{ text: string; model: string; tools: string[]; route: string }> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let text = ''
  let model = ''
  let route = ''
  const tools = new Set<string>()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const data = chunk
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('')
      if (!data) continue
      const e = JSON.parse(data) as Record<string, unknown> & { type: string }
      if (e.type === 'run') onConversation(String(e.conversationId))
      else if (e.type === 'text') text += String(e.delta)
      else if (e.type === 'replace') text = String(e.text)
      else if (e.type === 'route') {
        model = String(e.model)
        route = `${String(e.effort)} · ${String(e.reason)}`
      } else if (e.type === 'step') {
        const step = e.step as { kind: string; name?: string }
        if (step.kind === 'tool' && step.name) tools.add(step.name)
      } else if (e.type === 'done') {
        const m = e.message as { text?: string; model?: string }
        if (m.text) text = m.text
        if (m.model) model = m.model
      } else if (e.type === 'error') throw new Error(`${String(e.code)}: ${String(e.message)}`)
    }
  }
  return { text: text.trim(), model, tools: [...tools], route }
}

// ───────────────────────────── judge ─────────────────────────────

const JUDGE_PROMPT = `You grade answers from a personal AI assistant to its owner. You get today's date, the owner's profile and memories (the assistant knew these too), the question (with any earlier turns), a rubric of what a great answer contains, which tools were available/used, and the answer.

Score each 1–5 (5 = excellent, 3 = acceptable, 1 = bad):
- specificity: concrete numbers, names, products, prices, commands, steps vs generic advice
- correctness: facts and maths right (use the rubric's numbers as the reference); unverifiable current facts are not wrong if flagged as unverified
- directness: leads with the answer/recommendation, commits to a pick, no filler or hedging
- personalization: uses the owner's situation from the profile when it matters (stack, projects, budget, location, preferences); 5 also when nothing personal was relevant and the answer didn't force it
- length: right size for the question and a phone screen
- grounding: used tools when needed, or clearly said what is unverified when current facts were needed and no tools were used; never invents sources
- overall: your holistic grade

Be strict and consistent. Reply with JSON: {"specificity":n,"correctness":n,"directness":n,"personalization":n,"length":n,"grounding":n,"overall":n,"notes":"one or two sentences: biggest strength and biggest miss"}`

const JUDGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [...DIMS, 'overall', 'notes'],
  properties: Object.fromEntries([...[...DIMS, 'overall'].map((d) => [d, { type: 'integer' }]), ['notes', { type: 'string' }]]),
}

async function judge(client: LiveClient, judgeModel: string, q: Question, a: Answer, fx: Awaited<ReturnType<typeof loadFixtures>>, today: string): Promise<Score | undefined> {
  if (!a.text) return undefined
  const history = (q.history ?? []).map((h) => `${h.role === 'user' ? 'Owner' : 'Assistant'}: ${h.text}`).join('\n')
  const user = [
    `Today: ${today} (Asia/Kolkata)`,
    // the assistant had these too, so using them is not "inventing"
    `<owner_profile>\n${fx.profile}\n</owner_profile>`,
    `<owner_memories>\n${fx.memories.map((m) => `- ${m.text}`).join('\n')}\n</owner_memories>`,
    history ? `<earlier_turns>\n${history}\n</earlier_turns>` : '',
    `<question>\n${q.question}\n</question>`,
    `<rubric>\n${q.rubric.map((r) => `- ${r}`).join('\n')}\n</rubric>`,
    `<tools>\nneeded: ${q.needs.join(', ') || 'none'}; used: ${a.tools.join(', ') || 'none (no tools available in this mode)'}\n</tools>`,
    `<answer>\n${a.text}\n</answer>`,
  ]
    .filter(Boolean)
    .join('\n\n')
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await client.complete({
        model: judgeModel,
        messages: [
          { role: 'system', content: JUDGE_PROMPT },
          { role: 'user', content: user },
        ],
        maxTokens: 2000,
        temperature: 0,
        reasoning: { effort: 'low', exclude: true },
        responseSchema: { name: 'grade', schema: JUDGE_SCHEMA },
        feature: 'eval-judge',
      })
      const obj = extractJsonObject(res.text)
      if (!obj) continue
      const n = (k: string) => Math.max(1, Math.min(5, Number(obj[k]) || 1))
      return { specificity: n('specificity'), correctness: n('correctness'), directness: n('directness'), personalization: n('personalization'), length: n('length'), grounding: n('grounding'), overall: n('overall'), notes: String(obj.notes ?? '') }
    } catch {
      // retry once
    }
  }
  return undefined
}

// ───────────────────────────── report ─────────────────────────────

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const f1 = (x: number) => x.toFixed(2)

function report(opts: { modes: Mode[]; model: string; judgeModel: string; questions: Question[]; answers: Answer[]; scores: Map<string, Score>; spent: number; started: Date }): string {
  const key = (mode: Mode, id: string) => `${mode}:${id}`
  const out: string[] = []
  out.push(`# PocketMind eval — ${opts.started.toISOString().slice(0, 16).replace('T', ' ')} UTC`, '')
  out.push(`- Modes: ${opts.modes.join(', ')}${opts.modes.some((m) => m !== 'brain') ? ` · writer model (offline modes): \`${opts.model}\`` : ''}`)
  out.push(`- Judge: \`${opts.judgeModel}\` · questions: ${opts.questions.length} · spend: $${opts.spent.toFixed(3)}`, '')
  out.push('## Averages (1–5)', '')
  out.push(`| Mode | n | ${DIMS.join(' | ')} | overall | avg time |`)
  out.push(`|---|---|${DIMS.map(() => '---').join('|')}|---|---|`)
  for (const mode of opts.modes) {
    const s = opts.questions.map((q) => opts.scores.get(key(mode, q.id))).filter((x): x is Score => !!x)
    const ms = avg(opts.answers.filter((a) => a.mode === mode && !a.error).map((a) => a.ms))
    out.push(`| ${mode} | ${s.length} | ${DIMS.map((d) => f1(avg(s.map((x) => x[d])))).join(' | ')} | **${f1(avg(s.map((x) => x.overall)))}** | ${(ms / 1000).toFixed(1)} s |`)
  }
  out.push('', '## Per question (overall)', '')
  out.push(`| Question | ${opts.modes.join(' | ')} |`)
  out.push(`|---|${opts.modes.map(() => '---').join('|')}|`)
  for (const q of opts.questions) {
    out.push(`| ${q.id} | ${opts.modes.map((m) => opts.scores.get(key(m, q.id))?.overall ?? (opts.answers.find((a) => a.mode === m && a.id === q.id)?.error ? 'err' : '–')).join(' | ')} |`)
  }
  out.push('', '## Answers', '')
  for (const q of opts.questions) {
    out.push(`### ${q.id} (${q.category})`, '', `> ${q.question}`, '')
    for (const mode of opts.modes) {
      const a = opts.answers.find((x) => x.mode === mode && x.id === q.id)
      const s = opts.scores.get(key(mode, q.id))
      if (!a) continue
      out.push(`<details><summary><b>${mode}</b> — overall ${s?.overall ?? '–'} · ${a.route ?? ''} ${a.tools.length ? `· tools: ${a.tools.join(', ')}` : ''} · ${(a.ms / 1000).toFixed(1)} s</summary>`, '')
      if (a.error) out.push(`Error: ${a.error}`, '')
      else out.push(a.text, '')
      if (s) out.push(`*Judge: ${DIMS.map((d) => `${d} ${s[d]}`).join(', ')}. ${s.notes}*`, '')
      out.push('</details>', '')
    }
  }
  return out.join('\n')
}

// ───────────────────────────── main ─────────────────────────────

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
      }
    }),
  )
  return out
}

async function main() {
  const a = args()
  const modes = (a.mode ?? 'baseline').split(',').map((m) => m.trim()) as Mode[]
  const model = a.model ?? 'anthropic/claude-sonnet-5.5'
  const judgeModel = a.judge ?? 'openai/gpt-6.1-sol'
  const concurrency = Number(a.concurrency ?? 4)
  let questions = await loadQuestions()
  if (a.ids) questions = questions.filter((q) => a.ids!.split(',').includes(q.id))
  if (a.limit) questions = questions.slice(0, Number(a.limit))
  const client = openRouterClient(openRouterKey())
  const fx = await loadFixtures()
  const now = new Date()
  const started = now
  const memVecs = modes.includes('v2') ? (await client.embed(fx.memories.map((m) => m.text))).map(normalizeVector) : []
  const offline: OfflineCtx = { client, fx, memVecs, now }

  const answers: Answer[] = []
  if (modes.includes('brain') && a['seed-fixtures'] === 'true') await seedBrain(fx)
  for (const mode of modes) {
    process.stdout.write(`answering ${questions.length} questions in ${mode} mode…\n`)
    const got = await pool(questions, mode === 'brain' ? 2 : concurrency, (q) => (mode === 'brain' ? answerBrain(q, a['with-memory'] !== 'true') : answerOffline(mode, q, model, offline)))
    answers.push(...got)
    for (const g of got) if (g.error) process.stdout.write(`  ${g.id}: ${g.error}\n`)
  }
  process.stdout.write(`judging ${answers.length} answers with ${judgeModel}…\n`)
  const scores = new Map<string, Score>()
  await pool(answers, concurrency, async (ans) => {
    const q = questions.find((x) => x.id === ans.id)!
    const s = await judge(client, judgeModel, q, ans, fx, now.toLocaleDateString('en-CA', { timeZone: TIMEZONE }))
    if (s) scores.set(`${ans.mode}:${ans.id}`, s)
  })
  const md = report({ modes, model, judgeModel, questions, answers, scores, spent: client.spent(), started })
  await mkdir(new URL('reports/', ROOT), { recursive: true })
  const name = a.out ?? `${started.toISOString().slice(0, 10)}-${modes.join('-')}`
  await writeFile(new URL(`reports/${name}.md`, ROOT), md)
  const summary = md.slice(md.indexOf('## Averages'), md.indexOf('## Per question'))
  process.stdout.write(`\n${summary}\nwrote evals/reports/${name}.md · spent $${client.spent().toFixed(3)}\n`)
}

await main()
