/**
 * Turns a chat request into a realistic event script for the demo Brain: routing, tool calls, nested
 * subagents, verification, sources, artifacts, images, approvals and device actions — picked by keywords
 * so each screen can be exercised on purpose ("remind me…", "research…", "draw…", "email…").
 */
import type { Artifact, Attachment, BrainEvent, ChatRequest, DeviceAction, Effort, Message, Step } from '@shared/protocol'
import type { ScriptStep } from './run-log'

export interface ScenarioContext {
  request: ChatRequest
  runId: string
  conversationId: string
  userMessageId: string
  assistantMessageId: string
  isNewConversation: boolean
  taskId?: string
  now(): number
  id(prefix: string): string
  /** current assistant message as the server has built it so far */
  finalMessage(): Message
}

const has = (text: string, ...words: string[]) => words.some((w) => text.includes(w))

/** Splits text into small chunks the way a model streams tokens. */
export function chunkText(text: string): string[] {
  const out: string[] = []
  const re = /\S+\s*|\s+/g
  let match: RegExpExecArray | null
  let buf = ''
  let words = 0
  while ((match = re.exec(text))) {
    buf += match[0]
    words++
    if (words >= 1 + (out.length % 3)) {
      out.push(buf)
      buf = ''
      words = 0
    }
  }
  if (buf) out.push(buf)
  return out
}

function textScript(text: string, type: 'text' | 'reasoning' = 'text'): ScriptStep[] {
  return chunkText(text).flatMap((delta): ScriptStep[] => [{ event: { type, delta } as BrainEvent }, { wait: 28 }])
}

/** A step that starts running, waits, then finishes. */
function stepScript(ctx: ScenarioContext, base: Omit<Step, 'startedAt' | 'status'>, ms: number, done: Partial<Step> = {}): ScriptStep[] {
  let startedAt = 0
  return [
    {
      call: () => {
        startedAt = ctx.now()
        return { type: 'step', step: { ...base, status: 'running', startedAt } }
      },
    },
    { wait: ms },
    { call: () => ({ type: 'step', step: { ...base, status: 'done', startedAt, endedAt: ctx.now(), ...done } }) },
  ]
}

function titleFrom(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim().replace(/[?.!]+$/, '')
  const words = clean.split(' ').slice(0, 6).join(' ')
  return words.charAt(0).toUpperCase() + words.slice(1) || 'New chat'
}

function tomorrowAt(ctx: ScenarioContext, h: number, m = 0): number {
  const d = new Date(ctx.now() + 24 * 3600_000)
  d.setHours(h, m, 0, 0)
  return d.getTime()
}

function deviceAction(ctx: ScenarioContext, text: string): DeviceAction | null {
  const base = { id: ctx.id('da-'), conversationId: ctx.conversationId, status: 'pending' as const, createdAt: ctx.now() }
  const after = (marker: RegExp, fallback: string) => {
    const m = text.match(marker)
    return (m?.[1] ?? fallback).trim().replace(/[.?!]+$/, '')
  }
  if (has(text, 'alarm', 'wake me')) return { ...base, kind: 'alarm', title: 'Set an alarm for 6:30', params: { time: '06:30', label: 'Gym' } }
  if (has(text, 'remind')) {
    const what = after(/remind me (?:to )?(.+?)(?: tomorrow| at |$)/i, 'Call the supplier')
    return { ...base, kind: 'reminder', title: `Reminder: ${what}`, params: { title: what.charAt(0).toUpperCase() + what.slice(1), notes: 'Added by PocketMind', dueAt: tomorrowAt(ctx, 9) } }
  }
  if (has(text, 'calendar', 'meeting', 'schedule a call')) {
    return { ...base, kind: 'calendar_event', title: 'Add “Supplier call” tomorrow 11:00', params: { title: 'Supplier call', startAt: tomorrowAt(ctx, 11), endAt: tomorrowAt(ctx, 11, 30), location: 'Phone', notes: 'Discuss the Diwali stock order.' } }
  }
  if (has(text, 'whatsapp')) return { ...base, kind: 'whatsapp', title: 'Draft a WhatsApp message to Ravi', params: { phone: '+919800000001', text: 'Hey Ravi, the new build is ready. Can you test it tonight?' } }
  if (has(text, 'text ', 'sms')) return { ...base, kind: 'sms', title: 'Draft a text to Ravi', params: { phone: '+919800000001', text: 'Running 10 minutes late!' } }
  if (has(text, 'call ')) return { ...base, kind: 'call', title: 'Call the shop', params: { phone: '+914000000000' } }
  if (has(text, 'shortcut')) return { ...base, kind: 'run_shortcut', title: 'Run the “Log Water” shortcut', params: { name: 'Log Water', input: '250 ml' } }
  if (has(text, 'open ')) return { ...base, kind: 'open_url', title: 'Open expo.dev', params: { url: 'https://expo.dev' } }
  if (has(text, 'copy')) return { ...base, kind: 'copy', title: 'Copy the invoice note', params: { text: 'GSTIN 36ABCDE1234F1Z5 · Easy2Buy Mobiles' } }
  if (has(text, 'share')) return { ...base, kind: 'share', title: 'Share the PocketMind link', params: { text: 'Try PocketMind', url: 'https://pocketmind-omega.vercel.app' } }
  if (has(text, 'compose', 'mail it', 'draft an email on my phone')) {
    return { ...base, kind: 'email_compose', title: 'Compose an email to Ravi', params: { to: 'ravi@example.com', subject: 'Build ready', body: 'Hi Ravi,\n\nThe build is ready to test.\n\nKaushik' } }
  }
  return null
}

function artifactFor(ctx: ScenarioContext, text: string): Artifact | null {
  const base = { id: ctx.id('art-'), createdAt: ctx.now(), version: 1 }
  if (has(text, 'chart', 'graph', 'plot')) {
    return {
      ...base,
      kind: 'chart',
      title: 'AI spend this week',
      content: JSON.stringify({
        type: 'bar',
        data: { labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], datasets: [{ label: 'USD', data: [0.42, 0.18, 0.77, 0.35, 0.91, 0.12, 0.3] }] },
      }),
    }
  }
  if (has(text, 'diagram', 'mermaid', 'flow')) {
    return { ...base, kind: 'mermaid', title: 'How a chat turn works', content: 'flowchart TD\n  A[You ask] --> B{Router}\n  B -->|quick| C[Fast model]\n  B -->|deep| D[Planner]\n  D --> E[Researchers]\n  E --> F[Writer]\n  F --> G[Critic]\n  C --> H[Answer]\n  G --> H' }
  }
  if (has(text, 'csv', 'spreadsheet')) {
    return { ...base, kind: 'csv', title: 'Phone stock.csv', content: 'Model,Storage,Stock,Price (₹)\niPhone 17,128 GB,4,79900\niPhone 17 Pro,256 GB,2,134900\nGalaxy S26,256 GB,6,84999\nPixel 10,128 GB,3,69999' }
  }
  if (has(text, 'json')) return { ...base, kind: 'json', title: 'settings.json', content: JSON.stringify({ theme: 'dark', effort: 'auto', budget: { dailyUsd: 5 } }, null, 2) }
  if (has(text, 'html', 'web page', 'website', 'calculator', 'app ')) {
    return {
      ...base,
      kind: 'html',
      title: 'Tip calculator',
      content:
        '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:-apple-system,system-ui;margin:0;padding:24px;background:#212121;color:#ececec}h1{font-size:22px}input{font-size:18px;padding:10px;border-radius:12px;border:0;width:100%;box-sizing:border-box;margin:6px 0 14px;background:#2f2f2f;color:#ececec}.out{font-size:32px;font-weight:600}</style></head><body><h1>Tip calculator</h1><label>Bill (₹)</label><input id="b" type="number" value="1200"><label>Tip %</label><input id="t" type="number" value="10"><div class="out" id="o"></div><script>function u(){var b=+document.getElementById("b").value,t=+document.getElementById("t").value;document.getElementById("o").textContent="₹"+(b*(1+t/100)).toFixed(0)}document.querySelectorAll("input").forEach(function(i){i.oninput=u});u()</script></body></html>',
    }
  }
  return null
}

function answerFor(text: string, kind: string): string {
  switch (kind) {
    case 'code':
      return "Here's a typed helper that retries a promise with exponential backoff:\n\n```ts\nexport async function retry<T>(fn: () => Promise<T>, attempts = 3, baseMs = 300): Promise<T> {\n  let lastError: unknown\n  for (let i = 0; i < attempts; i++) {\n    try {\n      return await fn()\n    } catch (err) {\n      lastError = err\n      await new Promise((r) => setTimeout(r, baseMs * 2 ** i))\n    }\n  }\n  throw lastError\n}\n```\n\nI ran it against a function that fails twice — it succeeded on the third try after ~900 ms."
    case 'table':
      return '**Short answer:** the iPhone 17 Pro is the better buy if you keep phones 4+ years.\n\n| | iPhone 17 | iPhone 17 Pro |\n|---|---|---|\n| Price (256 GB) | ₹89,900 | ₹1,34,900 |\n| Display | 6.3″ 120 Hz | 6.3″ 120 Hz ProMotion |\n| Camera | 48 MP dual | 48 MP triple, 5× tele |\n| Battery | ~30 h video | ~33 h video |\n\nThe ₹45,000 difference mostly buys the telephoto camera.'
    case 'math':
      return 'The roots are $x = 2$ and $x = 3$.\n\n$$x^2 - 5x + 6 = (x - 2)(x - 3) = 0$$\n\nCheck: $2 + 3 = 5$ and $2 \\times 3 = 6$. ✓'
    case 'research':
      return '## Summary\n\nFor a solo developer in India, **Cloudflare Workers + Durable Objects** is the cheapest way to run an always-on personal AI backend: about **$5/month** on the paid plan, with SQLite storage included.\n\n### Why\n- Durable Objects give one strongly-consistent "brain" with its own database.\n- Alarms let schedules run without a separate cron service.\n- Workers AI and Vectorize cover embeddings for memory search.\n\n### Watch out for\n- CPU time limits on long tool loops — split work into steps.\n- Outbound request limits per invocation.\n\n### Sources agree on\nPricing and SQLite limits. They **disagree** on cold-start times (5–50 ms).'
    case 'search':
      return 'The lowest price right now is **₹1,19,900 on Flipkart** for the iPhone 17 Pro 256 GB, with a ₹4,000 bank offer that brings it to ₹1,15,900.\n\n- Amazon.in: ₹1,22,900\n- Croma: ₹1,24,900 (in stock in Hyderabad)\n\nPrices checked a minute ago.'
    case 'image':
      return "Here's the image — a cozy wooden cabin in a snowy forest at dusk."
    case 'approval':
      return "I've drafted the email to Ravi. **Review and approve it** below — nothing is sent until you do."
    case 'device':
      return "I've prepared that on your phone. Confirm it in the sheet and I'll take care of the rest."
    case 'artifact':
      return "I've made it as an artifact — tap to open it full screen."
    case 'council':
      return '**Council verdict:** all three models agree that the M4 MacBook Air is enough for Expo development.\n\n- *Agreement:* 16 GB RAM is the minimum; get 24 GB if you run an iOS simulator and Docker together.\n- *Disagreement:* one model preferred the 15″ for screen space.\n\nMerged answer: **MacBook Air M4 13″, 24 GB / 512 GB (₹1,34,900).**'
    default: {
      const topic = text.trim().replace(/[?.!]+$/, '')
      return `Here's a quick take on “${topic.length > 60 ? `${topic.slice(0, 57)}…` : topic}”:\n\n- **Start small:** pick the one thing that matters most and do it first.\n- **Make it visible:** write it down where you'll see it tomorrow.\n- **Check back:** in a week, keep what worked and drop the rest.\n\nWant me to turn this into a checklist or set a reminder?`
    }
  }
}

function classify(text: string, req: ChatRequest): string {
  if (req.options?.council?.length) return 'council'
  if (has(text, 'error', 'fail please')) return 'error'
  if (has(text, 'email', 'send mail', 'send an email')) return has(text, 'compose') ? 'device' : 'approval'
  if (has(text, 'remind', 'alarm', 'wake me', 'calendar', 'meeting', 'whatsapp', 'sms', 'text ravi', 'call ', 'shortcut', 'open ', 'copy', 'share')) return 'device'
  if (has(text, 'draw', 'image of', 'picture', 'generate an image', 'photo of')) return 'image'
  if (has(text, 'chart', 'graph', 'diagram', 'mermaid', 'csv', 'html', 'web page', 'website', 'calculator', 'json', 'spreadsheet')) return 'artifact'
  if (has(text, 'research', 'deep dive', 'investigate')) return 'research'
  if (has(text, 'code', 'function', 'script', 'typescript', 'bug')) return 'code'
  if (has(text, 'compare', ' vs ', 'table')) return 'table'
  if (has(text, 'solve', 'equation', 'math', 'integral', 'emi')) return 'math'
  if (has(text, 'price', 'latest', 'news', 'search', 'today', 'weather')) return 'search'
  return 'chat'
}

const ROUTES: Record<string, { model: string; effort: Exclude<Effort, 'auto'>; reason: string; label: string }> = {
  chat: { model: 'anthropic/claude-sonnet-4.6', effort: 'quick', reason: 'Simple question', label: 'Chat' },
  code: { model: 'anthropic/claude-sonnet-4.6', effort: 'balanced', reason: 'Coding with a test run', label: 'Coding' },
  table: { model: 'openai/gpt-5.2', effort: 'balanced', reason: 'Comparison', label: 'Analysis' },
  math: { model: 'openai/gpt-5.2', effort: 'balanced', reason: 'Maths with reasoning', label: 'Maths' },
  research: { model: 'openai/gpt-5.2', effort: 'deep', reason: 'Multi-source research', label: 'Research' },
  search: { model: 'google/gemini-3-flash', effort: 'balanced', reason: 'Needs fresh information', label: 'Search' },
  image: { model: 'google/gemini-3-pro-image', effort: 'quick', reason: 'Image generation', label: 'Image' },
  approval: { model: 'anthropic/claude-sonnet-4.6', effort: 'balanced', reason: 'Acts on your Gmail', label: 'Action' },
  device: { model: 'anthropic/claude-haiku-4.5', effort: 'quick', reason: 'Phone action', label: 'Action' },
  artifact: { model: 'anthropic/claude-sonnet-4.6', effort: 'balanced', reason: 'Builds an artifact', label: 'Build' },
  council: { model: 'council', effort: 'deep', reason: 'Council of models', label: 'Council' },
  error: { model: 'google/gemini-3-flash', effort: 'quick', reason: 'Simple question', label: 'Chat' },
}

export function chatScript(ctx: ScenarioContext): ScriptStep[] {
  const { request } = ctx
  const text = request.text.toLowerCase()
  const kind = classify(text, request)
  const picked = ROUTES[kind] ?? ROUTES.chat!
  const forcedModel = request.options?.model && request.options.model !== 'auto' ? request.options.model : undefined
  const forcedEffort = request.options?.effort && request.options.effort !== 'auto' ? request.options.effort : undefined
  const route = { ...picked, model: forcedModel ?? picked.model, effort: forcedEffort ?? picked.effort }
  const s: ScriptStep[] = []

  s.push({
    event: { type: 'run', runId: ctx.runId, conversationId: ctx.conversationId, userMessageId: ctx.userMessageId, assistantMessageId: ctx.assistantMessageId, taskId: ctx.taskId },
  })
  s.push({ wait: 250 })
  s.push({ event: { type: 'route', model: route.model, effort: route.effort, reason: route.reason } })
  s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'route', title: `${route.label} · ${route.effort}`, model: route.model, detail: route.reason }, 300))

  if (!request.options?.incognito && kind !== 'error') {
    s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'memory', title: 'Recalled 3 memories', name: 'recall_memory' }, 250))
  }

  const webOn = request.options?.webSearch === 'on'
  let citations = false

  switch (kind) {
    case 'error':
      s.push({ wait: 600 })
      s.push({ event: { type: 'error', code: 'provider_error', message: 'The model provider returned an error (demo). Try again.', retryable: true } })
      return s
    case 'research': {
      s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'plan', title: 'Planned 3 research angles', detail: '1. Pricing\n2. Limits\n3. Real-world reports' }, 700))
      const roles = ['Pricing and plans', 'Limits and quotas', 'Developer reports']
      for (const role of roles) {
        const agentId = ctx.id('ag-')
        let started = 0
        s.push({
          call: () => {
            started = ctx.now()
            return { type: 'step', step: { id: agentId, kind: 'agent', title: `Researcher: ${role}`, name: 'researcher', model: 'google/gemini-3-flash', status: 'running', startedAt: started } }
          },
        })
        s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'tool', title: `Searched “cloudflare durable objects ${role.split(' ')[0]!.toLowerCase()}”`, name: 'web_search', parentId: agentId }, 600))
        s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'tool', title: 'Read developers.cloudflare.com', name: 'web_fetch', parentId: agentId }, 500))
        s.push({
          call: () => ({ type: 'step', step: { id: agentId, kind: 'agent', title: `Researcher: ${role}`, name: 'researcher', model: 'google/gemini-3-flash', status: 'done', startedAt: started, endedAt: ctx.now(), costUsd: 0.004 } }),
        })
      }
      s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'agent', title: 'Writer: drafting the report', name: 'writer', model: route.model }, 500))
      citations = true
      break
    }
    case 'search':
    case 'table':
      s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'tool', title: `Searched the web for “${request.text.slice(0, 40)}”`, name: 'web_search', detail: '8 results' }, 900))
      s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'tool', title: 'Read flipkart.com and amazon.in', name: 'web_fetch' }, 700))
      citations = true
      break
    case 'code':
      s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'tool', title: 'Ran the code (3 tests passed)', name: 'run_code', detail: '```\n✓ succeeds on 3rd try (912 ms)\n```' }, 1100))
      break
    case 'image':
      s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'tool', title: 'Generating the image', name: 'generate_image', model: route.model }, 1800))
      break
    case 'approval':
      s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'tool', title: 'Drafted the email', name: 'gmail_draft' }, 600))
      s.push({ call: () => ({ type: 'step', step: { id: ctx.id('st-'), kind: 'approval', title: 'Waiting for you to approve “Send email to Ravi”', status: 'waiting', startedAt: ctx.now() } }) })
      break
    case 'artifact':
      s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'tool', title: 'Created an artifact', name: 'create_artifact' }, 800))
      break
    case 'council': {
      const models = request.options?.council ?? []
      for (const m of models) s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'agent', title: `Asked ${m.split('/').pop()}`, name: 'council', model: m }, 500))
      s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'check', title: 'Judge merged the answers', name: 'judge' }, 600))
      break
    }
    default:
      if (webOn) {
        s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'tool', title: 'Searched the web', name: 'web_search' }, 700))
        citations = true
      }
  }

  const thinks = route.effort === 'deep' || kind === 'math' || has(text, 'why', 'think', 'prove')
  if (thinks) {
    s.push(
      ...textScript(
        'Let me work through this. First I will restate what is being asked, then check the key numbers, and finally make sure the answer leads with the conclusion the way Kaushik likes.',
        'reasoning',
      ),
    )
    s.push({ wait: 300 })
  }

  s.push(...textScript(answerFor(request.text, kind)))

  if (kind === 'image') {
    const imgId = ctx.id('img-')
    const image: Attachment = { id: imgId, kind: 'image', name: 'cabin.jpg', mime: 'image/jpeg', size: 182_000, url: `https://picsum.photos/seed/${imgId}/768/768`, width: 768, height: 768 }
    s.push({ event: { type: 'image', image } })
  }
  if (kind === 'artifact') {
    const art = artifactFor(ctx, text)
    if (art) s.push({ event: { type: 'artifact', artifact: art } })
  }
  if (kind === 'approval') {
    s.push({
      call: () => ({
        type: 'approval',
        approval: {
          id: ctx.id('apr-'),
          conversationId: ctx.conversationId,
          tool: 'gmail_send',
          title: 'Send email to Ravi',
          preview: 'Send this email to **ravi@example.com**:\n\n> Hi Ravi, the new build is ready — can you test it on your Android phone tonight?',
          risk: 'act',
          editable: { to: 'ravi@example.com', subject: 'New build ready to test', body: 'Hi Ravi,\n\nThe new build is ready — can you test it on your Android phone tonight?\n\nThanks,\nKaushik' },
          status: 'pending',
          createdAt: ctx.now(),
        },
      }),
    })
  }
  if (kind === 'device') {
    const action = deviceAction(ctx, text)
    if (action) s.push({ event: { type: 'device_action', action } })
  }
  if (citations) {
    s.push({
      event: {
        type: 'citations',
        citations:
          kind === 'research'
            ? [
                { url: 'https://developers.cloudflare.com/durable-objects/platform/pricing/', title: 'Durable Objects pricing', snippet: 'SQLite-backed objects are billed by requests and duration.' },
                { url: 'https://developers.cloudflare.com/durable-objects/platform/limits/', title: 'Durable Objects limits' },
                { url: 'https://blog.cloudflare.com/sqlite-in-durable-objects/', title: 'Zero-latency SQLite storage in every Durable Object' },
                { url: 'https://news.ycombinator.com/', title: 'Hacker News discussion' },
              ]
            : [
                { url: 'https://www.flipkart.com/', title: 'Flipkart — iPhone 17 Pro 256 GB', snippet: '₹1,19,900 · Bank offer ₹4,000' },
                { url: 'https://www.amazon.in/', title: 'Amazon.in — iPhone 17 Pro', snippet: '₹1,22,900' },
                { url: 'https://www.croma.com/', title: 'Croma — iPhone 17 Pro' },
              ],
      },
    })
  }

  if (route.effort !== 'quick' || kind === 'research') {
    s.push(...stepScript(ctx, { id: ctx.id('st-'), kind: 'check', title: kind === 'research' ? 'Critic checked 6 claims against sources' : 'Checked the answer', name: 'critic', model: 'openai/gpt-5.2-mini' }, 500))
  }

  const learns = !request.options?.incognito && has(text, 'i like', 'i love', 'i prefer', 'my name', 'i live', 'i am ', "i'm ")
  if (learns) {
    s.push({ event: { type: 'memory', note: 'Remembered something new about you', added: 1, updated: 0, removed: 0 } })
  }
  if (ctx.isNewConversation) s.push({ event: { type: 'title', conversationId: ctx.conversationId, title: titleFrom(request.text) } })

  const inTok = 800 + request.text.length * 2
  const outTok = 240 + Math.round(Math.random() * 200)
  s.push({ event: { type: 'usage', usage: { inputTokens: inTok, outputTokens: outTok, reasoningTokens: thinks ? 380 : undefined, costUsd: Math.round((inTok * 3 + outTok * 15) / 10_000) / 100 } } })
  s.push({ wait: 120 })
  s.push({ call: () => ({ type: 'done', message: { ...ctx.finalMessage(), status: 'complete' } }) })
  return s
}

/** The "about me" interview: one question per turn; the 5th answer finishes it. */
export const INTERVIEW_QUESTIONS = [
  "Let's make your answers personal. **What do you do for work** — and what are you building right now?",
  'Got it. **Where do you live**, and which units and currency should I use?',
  'Who are the **people** I should know about (family, team, friends you mention often)?',
  'How do you like answers — **short or detailed**, formal or casual? Anything that annoys you?',
  'Last one: what are your **goals for the next few months**?',
]

export function interviewScript(ctx: Omit<ScenarioContext, 'request' | 'isNewConversation'>, turn: number): ScriptStep[] {
  const done = turn >= INTERVIEW_QUESTIONS.length
  const text = done ? "Thanks — I've updated your profile. You can edit it any time in **Profile**." : INTERVIEW_QUESTIONS[turn]!
  return [
    { event: { type: 'run', runId: ctx.runId, conversationId: ctx.conversationId, userMessageId: ctx.userMessageId, assistantMessageId: ctx.assistantMessageId } },
    { wait: 300 },
    ...textScript(text),
    ...(done ? ([{ event: { type: 'memory', note: 'Profile updated from the interview', added: 4, updated: 1, removed: 0 } }] as ScriptStep[]) : []),
    { call: () => ({ type: 'done', message: { ...ctx.finalMessage(), status: 'complete' } }) },
  ]
}

/** Script for a background research/agent task. */
export function taskScript(ctx: ScenarioContext): ScriptStep[] {
  return chatScript({ ...ctx, request: { ...ctx.request, text: `research ${ctx.request.text}` } })
}
