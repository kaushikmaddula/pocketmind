/**
 * Seed data for the demo Brain. Realistic enough that every screen has something to show,
 * and fully synthetic (no real people's data).
 */
import type {
  Approval,
  Assistant,
  Briefing,
  BrainSettings,
  Connector,
  Conversation,
  LibraryItem,
  Memory,
  Message,
  ModelInfo,
  Profile,
  Project,
  Schedule,
  StyleCard,
  Task,
  Usage,
  UsageSummary,
} from '@shared/protocol'
import { FLASH_LABEL, FLASH_MODEL } from '@/features/models/flash'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

// Illustrative rates for the demo only. Real costs come from the Brain ledger.
const demoPricing = { input: 0.1, output: 0.2 }

export const MODELS: ModelInfo[] = [
  {
    id: FLASH_MODEL,
    name: FLASH_LABEL,
    provider: 'DeepSeek',
    contextLength: 0,
    inputModalities: ['text'],
    outputModalities: ['text'],
    pricing: demoPricing,
    supportsTools: true,
    supportsReasoning: true,
  },
]

export function demoUsage(inputTokens: number, outputTokens: number, reasoningTokens?: number): Usage {
  const costUsd = (inputTokens * demoPricing.input + outputTokens * demoPricing.output) / 1_000_000
  return { inputTokens, outputTokens, reasoningTokens, costUsd }
}

export function seedSettings(): BrainSettings {
  return {
    timezone: 'Asia/Kolkata',
    ownerName: 'Kaushik',
    locale: 'en-IN',
    currency: 'INR',
    memoryEnabled: true,
    autoLearn: true,
    defaultEffort: 'auto',
    webSearchDefault: 'auto',
    routing: {
      chat: FLASH_MODEL,
      quick: FLASH_MODEL,
      coding: FLASH_MODEL,
      research: FLASH_MODEL,
      writing: FLASH_MODEL,
      analysis: FLASH_MODEL,
      vision: FLASH_MODEL,
      image: FLASH_MODEL,
      math: FLASH_MODEL,
      planning: FLASH_MODEL,
    },
    helperModel: FLASH_MODEL,
    criticModel: FLASH_MODEL,
    budget: { dailyUsd: 5, monthlyUsd: 60, perTaskUsd: 1 },
    briefing: { enabled: true, time: '07:30', sections: ['calendar', 'email', 'projects', 'weather', 'news'] },
    autoApproveTools: ['github_create_issue'],
  }
}

export function seedMemories(now: number): Memory[] {
  const m = (id: string, text: string, kind: Memory['kind'], ageDays: number, extra: Partial<Memory> = {}): Memory => ({
    id,
    text,
    kind,
    createdAt: now - ageDays * DAY,
    updatedAt: now - ageDays * DAY,
    useCount: Math.round(10 / (ageDays + 1)),
    ...extra,
  })
  return [
    m('mem1', 'Lives in Hyderabad, India. Uses ₹ and metric units.', 'fact', 40, { pinned: true }),
    m('mem2', 'Prefers short, direct answers with the conclusion first.', 'preference', 30, { pinned: true }),
    m('mem3', 'Building PocketMind, a personal AI app (Expo + Cloudflare).', 'project', 2),
    m('mem4', 'Runs a phone shop billing app called Easy2Buy for a family business.', 'project', 12),
    m('mem5', 'Wants to ship the native iPhone app before the end of the year.', 'goal', 5),
    m('mem6', 'Always show prices in Indian rupees, with GST noted when relevant.', 'instruction', 20),
    m('mem7', 'Brother Ravi helps test apps on Android.', 'person', 25),
    m('mem8', 'Bought an iPhone 17 Pro in September.', 'event', 28),
    m('mem9', 'Likes TypeScript, dislikes heavy frameworks.', 'preference', 15),
  ]
}

export function seedProfile(now: number): Profile {
  return {
    markdown: [
      '# About me',
      '',
      "I'm Kaushik, a solo builder in Hyderabad. I make small, useful apps — mostly with TypeScript, Expo and Cloudflare.",
      '',
      '## Work',
      '- Building **PocketMind**, my personal AI app.',
      '- Maintaining a billing app for a family phone shop.',
      '',
      '## How I like answers',
      '- Conclusion first, then the why.',
      '- Short. Skip disclaimers.',
      '- Prices in ₹; dates as 16 Oct 2026.',
    ].join('\n'),
    updatedAt: now - 3 * DAY,
    interviewDone: false,
  }
}

export function seedStyle(now: number): StyleCard {
  return {
    rules: [
      'Lead with the answer in one sentence.',
      'Use bullet points for lists of 3+ items.',
      'No "As an AI…" disclaimers.',
      'Show money in ₹ with Indian digit grouping (₹1,25,000).',
    ],
    examples: [
      { good: 'Yes — the M4 MacBook Air is enough for Expo builds.', bad: 'Great question! There are many factors to consider…', note: 'Answer first' },
      { good: '₹1,24,900 (incl. GST)', bad: '$1499', note: 'Local currency' },
    ],
    updatedAt: now - 1 * DAY,
  }
}

export function seedAssistants(now: number): Assistant[] {
  return [
    {
      id: 'asst-researcher',
      name: 'Researcher',
      emoji: '🔎',
      description: 'Finds sources and writes a cited summary',
      instructions: 'Search widely, read the best 5–8 sources, and write a short cited summary. Flag disagreements.',
      model: FLASH_MODEL,
      effort: 'deep',
      tools: ['web_search', 'web_fetch', 'spawn_agents'],
      memory: true,
      builtIn: true,
      createdAt: now - 60 * DAY,
      updatedAt: now - 60 * DAY,
    },
    {
      id: 'asst-coder',
      name: 'Coder',
      emoji: '🧑‍💻',
      description: 'Writes and runs code, explains it briefly',
      instructions: 'Write production TypeScript. Run code to check it. Keep explanations short.',
      model: FLASH_MODEL,
      effort: 'balanced',
      tools: ['run_code', 'github_search', 'web_fetch'],
      memory: true,
      builtIn: true,
      createdAt: now - 60 * DAY,
      updatedAt: now - 60 * DAY,
    },
    {
      id: 'asst-shopper',
      name: 'Shopper',
      emoji: '🛍️',
      description: 'Compares prices in India and tracks drops',
      instructions: 'Compare prices across Indian stores (Amazon.in, Flipkart, Croma). Always in ₹ with GST.',
      model: FLASH_MODEL,
      tools: ['web_search', 'web_fetch', 'create_schedule'],
      memory: true,
      createdAt: now - 10 * DAY,
      updatedAt: now - 2 * DAY,
    },
  ]
}

export function seedProjects(now: number): Project[] {
  return [
    { id: 'proj-pm', name: 'PocketMind', emoji: '🧠', instructions: 'Expo SDK 58 + Cloudflare Workers. Keep it simple.', createdAt: now - 30 * DAY, updatedAt: now - 1 * HOUR },
    { id: 'proj-shop', name: 'Shop billing', emoji: '🧾', instructions: 'Billing app for the phone shop. GST invoices.', createdAt: now - 50 * DAY, updatedAt: now - 3 * DAY },
  ]
}

export function seedLibrary(now: number): LibraryItem[] {
  return [
    {
      id: 'lib1',
      title: 'Expo SDK 58 release notes',
      kind: 'url',
      source: 'https://expo.dev/changelog',
      projectId: 'proj-pm',
      status: 'ready',
      summary: 'New Router APIs, React Native 0.88, iOS 26 liquid glass support.',
      chunkCount: 24,
      size: 48_200,
      createdAt: now - 2 * DAY,
    },
    {
      id: 'lib2',
      title: 'GST invoice rules (2026).pdf',
      kind: 'pdf',
      projectId: 'proj-shop',
      status: 'ready',
      summary: 'Mandatory fields on a tax invoice, HSN codes, and e-invoicing thresholds.',
      chunkCount: 41,
      size: 1_240_000,
      createdAt: now - 8 * DAY,
    },
    {
      id: 'lib3',
      title: 'Durable Objects in 10 minutes',
      kind: 'youtube',
      source: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      status: 'processing',
      chunkCount: 0,
      size: 0,
      createdAt: now - 5 * MIN,
    },
    { id: 'lib4', title: 'App ideas', kind: 'note', status: 'ready', summary: 'Offline duo games, a dinner-matching app, a reel saver.', chunkCount: 2, size: 1_800, createdAt: now - 20 * DAY },
  ]
}

export function seedConnectors(): Connector[] {
  return [
    { id: 'github', name: 'GitHub', description: 'Repos, issues, pull requests and Actions', auth: 'token', status: 'connected', account: 'kaushikmaddula', tools: ['github_search', 'github_create_issue', 'github_list_prs'], connectedAt: Date.now() - 5 * DAY },
    { id: 'vercel', name: 'Vercel', description: 'Deployments and project status', auth: 'token', status: 'not_connected', tools: ['vercel_deployments', 'vercel_redeploy'] },
    { id: 'google', name: 'Google', description: 'Gmail, Calendar and Drive', auth: 'oauth', status: 'not_connected', tools: ['gmail_search', 'gmail_send', 'calendar_list', 'calendar_create', 'drive_search'] },
    { id: 'notion', name: 'Notion', description: 'Search and create pages', auth: 'token', status: 'not_connected', tools: ['notion_search', 'notion_create_page'] },
    { id: 'telegram', name: 'Telegram', description: 'Two-way chat with your Brain through a bot', auth: 'token', status: 'error', error: 'Bot token was revoked', tools: ['telegram_send'] },
    { id: 'cloudflare', name: 'Cloudflare', description: 'Workers, Pages and DNS status', auth: 'token', status: 'not_connected', tools: [] },
    { id: 'browser', name: 'Browser', description: 'A headless browser for reading and filling pages', auth: 'none', status: 'connected', tools: ['browser_open', 'browser_click', 'browser_fill'] },
    { id: 'custom_mcp', name: 'Custom MCP server', description: 'Any MCP server by URL', auth: 'token', status: 'not_connected', tools: [] },
  ]
}

export function seedSchedules(now: number): Schedule[] {
  return [
    { id: 'sch1', title: 'Morning briefing', kind: 'briefing', cron: '30 7 * * *', prompt: 'Calendar, important email, deploy status, weather.', enabled: true, notify: true, lastRunAt: now - 6 * HOUR, nextRunAt: now + 18 * HOUR, lastResult: 'Sent briefing: 3 events, 2 important emails.', createdAt: now - 20 * DAY },
    { id: 'sch2', title: 'iPhone 17 Pro price watch', kind: 'watch', cron: '0 */6 * * *', prompt: 'Check the iPhone 17 Pro 256 GB price on Amazon.in and Flipkart.', condition: 'price below ₹1,10,000', enabled: true, notify: true, lastRunAt: now - 2 * HOUR, nextRunAt: now + 4 * HOUR, lastResult: 'Lowest ₹1,19,900 (Flipkart). Not below target.', createdAt: now - 7 * DAY },
    { id: 'sch3', title: 'Weekly review', kind: 'review', cron: '0 18 * * 0', prompt: 'What got done, what is stuck, AI spend this week.', enabled: false, notify: true, createdAt: now - 14 * DAY },
  ]
}

export function seedApprovals(now: number): Approval[] {
  return [
    {
      id: 'apr1',
      tool: 'gmail_send',
      title: 'Send email to Ravi',
      preview: 'Send this email to **ravi@example.com**:\n\n> Hi Ravi, the new build is ready — can you test it on your Android phone tonight?',
      risk: 'act',
      editable: { to: 'ravi@example.com', subject: 'New build ready to test', body: 'Hi Ravi,\n\nThe new build is ready — can you test it on your Android phone tonight?\n\nThanks,\nKaushik' },
      status: 'pending',
      createdAt: now - 20 * MIN,
    },
    { id: 'apr2', tool: 'vercel_redeploy', title: 'Redeploy pocketmind (preview)', preview: 'Redeploy the latest preview of **pocketmind** on Vercel.', risk: 'act', status: 'done', result: 'Redeployed in 41s', createdAt: now - 2 * DAY, decidedAt: now - 2 * DAY },
  ]
}

export function seedTasks(now: number): Task[] {
  return [
    {
      id: 'task-done',
      kind: 'research',
      title: 'Best budget mesh Wi-Fi in India',
      status: 'done',
      prompt: 'Find the best mesh Wi-Fi system under ₹15,000 for a 3-floor house.',
      result:
        '## Pick: TP-Link Deco X50 (3-pack) — ₹13,999\n\n- Covers ~6,500 sq ft; Wi-Fi 6.\n- Best reviews for multi-floor homes.\n\n**Runner-up:** Mercusys Halo H80X — ₹9,499, slower backhaul.',
      citations: [
        { url: 'https://www.amazon.in/', title: 'Amazon.in — Deco X50' },
        { url: 'https://www.rtings.com/', title: 'RTINGS mesh router reviews' },
      ],
      steps: [
        { id: 's1', kind: 'plan', title: 'Planned 3 searches', status: 'done', startedAt: now - 3 * HOUR, endedAt: now - 3 * HOUR + 2000 },
        { id: 's2', kind: 'agent', title: 'Researcher: prices in India', status: 'done', name: 'researcher', startedAt: now - 3 * HOUR + 2000, endedAt: now - 3 * HOUR + 40000 },
        { id: 's3', kind: 'check', title: 'Checked prices and claims', status: 'done', startedAt: now - 3 * HOUR + 40000, endedAt: now - 3 * HOUR + 52000 },
      ],
      costUsd: demoUsage(9000, 2000).costUsd,
      createdAt: now - 3 * HOUR,
      updatedAt: now - 3 * HOUR + 52000,
      finishedAt: now - 3 * HOUR + 52000,
    },
    {
      id: 'task-err',
      kind: 'agent',
      title: 'Summarise unread GitHub notifications',
      status: 'error',
      prompt: 'Summarise my unread GitHub notifications.',
      steps: [{ id: 'e1', kind: 'tool', title: 'Listing notifications', name: 'github_notifications', status: 'error', startedAt: now - DAY, endedAt: now - DAY + 3000 }],
      costUsd: demoUsage(1000, 200).costUsd,
      error: 'GitHub token lacks the notifications scope.',
      createdAt: now - DAY,
      updatedAt: now - DAY + 3000,
      finishedAt: now - DAY + 3000,
    },
  ]
}

export function seedBriefing(now: number): Briefing {
  const date = new Date(now).toISOString().slice(0, 10)
  return {
    id: 'brief1',
    date,
    createdAt: now - 4 * HOUR,
    markdown: [
      '## Good morning, Kaushik',
      '',
      '**Today:** 2 meetings · 1 deploy failed · 28°C, clear',
      '',
      '### Calendar',
      '- 11:00 — Call with the shop supplier',
      '- 16:30 — Gym',
      '',
      '### Needs you',
      '- Vercel: `pocketmind` preview failed (type error in `Composer.tsx`).',
      '- Email from your bank about a card renewal.',
      '',
      '### Watching',
      '- iPhone 17 Pro 256 GB: lowest ₹1,19,900 (target ₹1,10,000).',
    ].join('\n'),
  }
}

export function seedUsage(now: number, settings: BrainSettings, days = 30): UsageSummary {
  const count = Math.min(365, Math.max(1, Math.trunc(days) || 30))
  // Work in local calendar days so switching chart periods never changes today's examples.
  const local = new Date(now)
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: settings.timezone, year: 'numeric', month: 'numeric', day: 'numeric',
    }).formatToParts(now)
    const part = (key: string) => Number(parts.find((p) => p.type === key)?.value)
    local.setUTCFullYear(part('year'), part('month') - 1, part('day'))
  } catch {
    // Match the chart's UTC fallback when the demo timezone is invalid.
  }
  const features = [
    { feature: 'chat', calls: 8, input: 4000, output: 1000 },
    { feature: 'research', calls: 2, input: 9000, output: 2000 },
    { feature: 'memory', calls: 4, input: 1000, output: 200 },
    { feature: 'schedule', calls: 1, input: 2000, output: 400 },
  ]
  const byDay: UsageSummary['byDay'] = []
  const byFeature = features.map(({ feature }) => ({ feature, calls: 0, usd: 0 }))
  let monthUsd = 0
  const monthDays = local.getUTCDate()
  for (let i = Math.max(count, monthDays) - 1; i >= 0; i--) {
    const date = new Date(local.getTime() - i * DAY)
    const row = { day: date.toISOString().slice(0, 10), usd: 0, tokens: 0 }
    for (const [index, { calls, input, output }] of features.entries()) {
      const n = calls + (date.getUTCDate() * (index + 3)) % (calls + 2)
      const { costUsd } = demoUsage(input * n, output * n)
      row.usd += costUsd
      row.tokens += (input + output) * n
      if (i < count) {
        byFeature[index]!.calls += n
        byFeature[index]!.usd += costUsd
      }
    }
    if (i < monthDays) monthUsd += row.usd
    if (i < count) byDay.push(row)
  }
  const calls = byFeature.reduce((sum, f) => sum + f.calls, 0)
  const usd = byDay.reduce((sum, d) => sum + d.usd, 0)
  const tokens = byDay.reduce((sum, d) => sum + d.tokens, 0)
  return {
    todayUsd: byDay[byDay.length - 1]!.usd,
    monthUsd,
    byDay,
    byModel: [{ model: FLASH_MODEL, usd, calls, tokens }],
    byFeature,
    budget: settings.budget,
  }
}

/** A few past chats with rich content, so the list, Markdown, steps and sources all have something to show. */
export function seedConversations(now: number): { conversations: Conversation[]; messages: Message[] } {
  const conversations: Conversation[] = []
  const messages: Message[] = []
  const add = (c: Omit<Conversation, 'createdAt' | 'updatedAt' | 'messageCount' | 'preview'>, ageMs: number, turns: [string, Partial<Message> & { text: string }][]) => {
    const created = now - ageMs
    let t = created
    let parent: string | undefined
    for (const [i, [user, reply]] of turns.entries()) {
      const uid = `${c.id}-u${i}`
      const aid = `${c.id}-a${i}`
      messages.push({ id: uid, conversationId: c.id, role: 'user', text: user, status: 'complete', createdAt: t, parentId: parent })
      t += 4000
      messages.push({ ...reply, model: FLASH_MODEL, id: aid, conversationId: c.id, role: 'assistant', status: 'complete', createdAt: t, parentId: uid })
      parent = aid
      t += 60_000
    }
    const last = turns[turns.length - 1]!
    conversations.push({ ...c, model: FLASH_MODEL, createdAt: created, updatedAt: t, messageCount: turns.length * 2, preview: last[1].text.slice(0, 120), headMessageId: parent })
  }

  add({ id: 'c-mesh', title: 'Mesh Wi-Fi for a 3-floor house', pinned: true }, 2 * HOUR, [
    [
      'What mesh Wi-Fi should I buy for a 3 floor house? Budget ₹15k',
      {
        text: '**TP-Link Deco X50 (3-pack), about ₹13,999** is the best fit.\n\n| Option | Price | Wi-Fi | Coverage |\n|---|---|---|---|\n| Deco X50 ×3 | ₹13,999 | 6 | ~6,500 sq ft |\n| Mercusys Halo H80X ×3 | ₹9,499 | 6 | ~6,000 sq ft |\n| Deco M4 ×3 | ₹7,999 | 5 | ~5,500 sq ft |\n\nPut one unit per floor, near the stairs, and connect the main one to the fibre router with a cable.',
        citations: [
          { url: 'https://www.amazon.in/', title: 'Amazon.in — TP-Link Deco X50', snippet: '3-pack ₹13,999' },
          { url: 'https://www.flipkart.com/', title: 'Flipkart — Mercusys Halo H80X' },
          { url: 'https://www.rtings.com/router', title: 'RTINGS — best mesh Wi-Fi 2026' },
        ],
        steps: [
          { id: 'cm1', kind: 'route', title: 'Research · balanced', status: 'done', model: FLASH_MODEL, startedAt: now - 2 * HOUR, endedAt: now - 2 * HOUR + 600 },
          { id: 'cm2', kind: 'tool', title: 'Searched the web for "mesh wifi india 15000"', name: 'web_search', status: 'done', startedAt: now - 2 * HOUR + 700, endedAt: now - 2 * HOUR + 3100 },
          { id: 'cm3', kind: 'tool', title: 'Read amazon.in', name: 'web_fetch', status: 'done', startedAt: now - 2 * HOUR + 3200, endedAt: now - 2 * HOUR + 5200 },
          { id: 'cm4', kind: 'check', title: 'Checked the prices', status: 'done', startedAt: now - 2 * HOUR + 5300, endedAt: now - 2 * HOUR + 7600 },
        ],
        usage: demoUsage(4200, 380),
      },
    ],
  ])

  add({ id: 'c-debounce', title: 'Debounce hook in TypeScript', projectId: 'proj-pm' }, 5 * HOUR, [
    [
      'Write a tiny useDebounced hook for React Native',
      {
        text: "Here's a small, typed version:\n\n```ts\nimport { useEffect, useState } from 'react'\n\n/** Returns `value` once it has stopped changing for `ms`. */\nexport function useDebounced<T>(value: T, ms = 250): T {\n  const [debounced, setDebounced] = useState(value)\n  useEffect(() => {\n    const t = setTimeout(() => setDebounced(value), ms)\n    return () => clearTimeout(t)\n  }, [value, ms])\n  return debounced\n}\n```\n\nUse it for search boxes so you only query after the user pauses typing.",
        usage: demoUsage(900, 210),
      },
    ],
  ])

  add({ id: 'c-emi', title: 'Car loan EMI maths' }, 26 * HOUR, [
    [
      'EMI for ₹8 lakh at 9% for 5 years?',
      {
        text: 'Your EMI is about **₹16,607 a month**.\n\n$$EMI = P \\cdot \\frac{r(1+r)^n}{(1+r)^n - 1}$$\n\nwith $P = 8{,}00{,}000$, $r = 0.09/12 = 0.0075$ and $n = 60$.\n\n- Total paid: ₹9,96,420\n- Total interest: ₹1,96,420',
        reasoning: 'Monthly rate 0.0075, 60 months. (1.0075)^60 ≈ 1.5657. EMI = 800000 × 0.0075 × 1.5657 / 0.5657 ≈ 16,607.',
        usage: demoUsage(300, 610, 420),
        feedback: { rating: 1 },
      },
    ],
  ])

  add({ id: 'c-trip', title: 'Weekend trip from Hyderabad' }, 4 * DAY, [
    [
      'Plan a 2-day weekend trip from Hyderabad by car',
      {
        text: '### Option 1: Srisailam (≈215 km, 4.5 h)\n- **Day 1:** Leave 6 am, Mallikarjuna temple, Pathala Ganga ropeway.\n- **Day 2:** Srisailam dam viewpoint, drive back via Nallamala forest.\n\n### Option 2: Bidar (≈145 km, 3 h)\n- Fort, Gurudwara Nanak Jhira Sahib, Bidriware workshops.\n\n> Tip: the forest road to Srisailam closes from 9 pm to 6 am.',
        memoryNote: 'Remembered: likes road trips from Hyderabad',
      },
    ],
  ])

  add({ id: 'c-gst', title: 'GST on refurbished phones', projectId: 'proj-shop' }, 12 * DAY, [
    ['What GST applies when I sell a refurbished phone?', { text: 'Refurbished phones are taxed at **18% GST** (HSN 8517), the same as new phones, unless you use the margin scheme for second-hand goods (Rule 32(5)), where GST is charged only on your margin.' }],
  ])

  add({ id: 'c-old', title: 'Explain Durable Objects simply' }, 40 * DAY, [
    ['Explain Cloudflare Durable Objects like I am 12', { text: 'Think of a Durable Object as **one tiny computer with its own notebook**, living somewhere in Cloudflare. Everyone who talks to it talks to the same one, so they all see the same notebook.' }],
  ])

  return { conversations, messages }
}
