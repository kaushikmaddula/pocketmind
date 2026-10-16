/**
 * Live end-to-end proof of the harness through a running Brain (local `wrangler dev` by default):
 * profile, memories (Workers AI bge-m3), routing, memory recall + learning, titles, verification, feedback → style
 * card, the about-me interview and the curator — all over the real HTTP API with real models.
 *
 *   (cd brain && npx wrangler dev --port 8788)        # with brain/.dev.vars from evals/lib/dev-vars.mjs
 *   pnpm --dir brain exec tsx ../evals/e2e.ts         # BRAIN_URL / BRAIN_TOKEN override the local defaults
 *
 * Writes evals/reports/e2e-<date>.md. Uses a throwaway local Durable Object; never point it at production data
 * without meaning to (it writes a profile and memories).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { BrainEvent, Memory, Message, Profile, StyleCard } from '../shared/protocol'

const URL_ = (process.env.BRAIN_URL ?? 'http://127.0.0.1:8788').replace(/\/$/, '')
const TOKEN = process.env.BRAIN_TOKEN ?? (await readFile(new URL('../brain/.dev.vars.token', import.meta.url), 'utf8')).trim()
const out: string[] = [`# Harness end-to-end — ${new Date().toISOString()} — ${URL_.includes('127.0.0.1') ? 'local wrangler dev' : URL_}`, '']
const say = (s = '') => {
  out.push(s)
  process.stdout.write(`${s}\n`)
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${URL_}${path}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`)
  return JSON.parse(text) as T
}

interface Turn {
  events: BrainEvent[]
  text: string
  done?: Message
  ms: number
}

async function chat(text: string, extra: Record<string, unknown> = {}): Promise<Turn> {
  const t0 = Date.now()
  const res = await fetch(`${URL_}/v1/chat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, ...extra }),
  })
  if (!res.ok || !res.body) throw new Error(`chat → ${res.status}: ${await res.text()}`)
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  const events: BrainEvent[] = []
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data: '))
        .map((l) => l.slice(6))
        .join('')
      if (data) events.push(JSON.parse(data) as BrainEvent)
    }
  }
  let answer = ''
  for (const e of events) {
    if (e.type === 'text') answer += e.delta
    if (e.type === 'replace') answer = e.text
  }
  const done = events.find((e): e is Extract<BrainEvent, { type: 'done' }> => e.type === 'done')?.message
  return { events, text: answer.trim(), ...(done ? { done } : {}), ms: Date.now() - t0 }
}

function describeTurn(label: string, t: Turn) {
  say(`### ${label}`)
  const route = t.events.find((e): e is Extract<BrainEvent, { type: 'route' }> => e.type === 'route')
  if (route) say(`- route: \`${route.model}\` · ${route.effort} · ${route.reason}`)
  const steps = new Map<string, Extract<BrainEvent, { type: 'step' }>['step']>()
  for (const e of t.events) if (e.type === 'step') steps.set(e.step.id, e.step)
  for (const s of steps.values()) say(`- step ${s.kind}${s.name ? ` (${s.name})` : ''}: ${s.title} — ${s.status}${s.detail ? `: ${s.detail.replace(/\n/g, ' ').slice(0, 300)}` : ''}`)
  for (const e of t.events) {
    if (e.type === 'title') say(`- title: ${e.title}`)
    if (e.type === 'memory') say(`- memory: ${e.note} (+${e.added} ~${e.updated} -${e.removed})`)
    if (e.type === 'error') say(`- error: ${e.code} ${e.message}`)
  }
  if (t.done?.usage) say(`- cost $${t.done.usage.costUsd.toFixed(4)} · ${(t.ms / 1000).toFixed(1)} s · model ${t.done.model ?? '?'}`)
  say('')
  say(`> ${t.text.replace(/\n/g, '\n> ')}`)
  say('')
}

const health = await call<Record<string, unknown>>('GET', '/v1/health')
say(`Health: ${JSON.stringify(health)}`)
say('')

// 1. profile + memories (embedded with Workers AI bge-m3)
const fixtureProfile = await readFile(new URL('fixtures/profile.md', import.meta.url), 'utf8')
await call('DELETE', '/v1/memories')
const profile = await call<Profile>('PUT', '/v1/profile', { markdown: fixtureProfile })
say(`## Profile\n- saved ${profile.markdown.length} chars`)
const fixtureMemories = JSON.parse(await readFile(new URL('fixtures/memories.json', import.meta.url), 'utf8')) as { text: string; kind: Memory['kind'] }[]
for (const m of fixtureMemories) await call('POST', '/v1/memories', m)
const search = await call<{ memories: (Memory & { score: number })[] }>('GET', `/v1/memories?q=${encodeURIComponent('which laptop for iOS development')}`)
say(`- ${fixtureMemories.length} memories saved; semantic search "which laptop for iOS development" → ${search.memories.slice(0, 3).map((m) => `${m.text} (${m.score})`).join(' | ')}`)
say('')

say('## Turns')
const t1 = await chat('Which laptop should I buy?')
describeTurn('Personal shopping question (profile + memory recall)', t1)

const t2 = await chat('btw I moved to Pune last week, and my laptop budget is now ₹2 lakh', { conversationId: t1.done?.conversationId })
describeTurn('Follow-up that teaches the Brain (memory learning)', t2)

const t3 = await chat('EMI for a ₹12 lakh car loan at 8.75% for 5 years, and is it a good idea for me right now?')
describeTurn('High-stakes money maths (verification)', t3)

const t4 = await chat('thanks!', { conversationId: t3.done?.conversationId })
describeTurn('Small talk (router skipped)', t4)

// 2. feedback → style card
if (t3.done) {
  await call('POST', `/v1/messages/${t3.done.id}/feedback`, { rating: -1, reason: 'too long — give me the number and a one-line verdict first' })
  await new Promise((r) => setTimeout(r, 6000))
  const card = await call<StyleCard>('GET', '/v1/style')
  say(`## Style card after 👎 "too long — give me the number and a one-line verdict first"\n- rules: ${card.rules.join(' | ') || '(none)'}`)
  say('')
}

// 3. interview
const interview = await call<{ conversationId: string; created: boolean; question?: string }>('POST', '/v1/profile/interview')
say(`## Interview\n- started: ${JSON.stringify(interview)}`)
const i1 = await chat("Right now it's mostly PocketMind v2 — I want it on TestFlight by end of October — and Reel Vault after that. I work late, usually 11am to 2am.", {
  conversationId: interview.conversationId,
})
describeTurn('Interview answer', i1)
const after = await call<Profile>('GET', '/v1/profile')
const changed = after.markdown.split('\n').filter((l) => !fixtureProfile.includes(l) && l.trim())
say(`- profile lines added/changed by the interviewer: ${changed.join(' | ') || '(none)'}`)
say('')

// 4. curator (seeded with a paraphrase and a contradiction) + final memory list
await call('POST', '/v1/memories', { text: 'Has filter coffee every morning', kind: 'preference' })
await call('POST', '/v1/memories', { text: 'Lives in Hyderabad', kind: 'fact' })
const curate = await call<Record<string, number>>('POST', '/v1/memories/curate')
say(`## Curator (after adding "Has filter coffee every morning" and "Lives in Hyderabad")\n- ${JSON.stringify(curate)}`)
const final = await call<{ memories: Memory[] }>('GET', '/v1/memories')
say(`- memories now (${final.memories.length}): ${final.memories.map((m) => `${m.text} [${m.kind}${m.useCount ? `, used ${m.useCount}×` : ''}]`).join(' | ')}`)

const day = new Date().toISOString().slice(0, 10)
await mkdir(new URL('reports/', import.meta.url), { recursive: true })
await writeFile(new URL(`reports/e2e-${day}.md`, import.meta.url), `${out.join('\n')}\n`)
process.stdout.write(`\nwrote evals/reports/e2e-${day}.md\n`)
