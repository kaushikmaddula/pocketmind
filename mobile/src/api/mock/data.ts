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
  UsageSummary,
} from '@shared/protocol'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function model(
  id: string,
  name: string,
  provider: string,
  input: number,
  output: number,
  opts: Partial<ModelInfo> = {},
): ModelInfo {
  return {
    id,
    name,
    provider,
    contextLength: 200_000,
    inputModalities: ['text', 'image'],
    outputModalities: ['text'],
    pricing: { input, output },
    supportsTools: true,
    supportsReasoning: false,
    ...opts,
  }
}

export const MODELS: ModelInfo[] = [
  model('openai/gpt-5.2', 'GPT-5.2', 'OpenAI', 1.25, 10, { supportsReasoning: true, contextLength: 400_000 }),
  model('openai/gpt-5.2-mini', 'GPT-5.2 mini', 'OpenAI', 0.25, 2, { supportsReasoning: true, contextLength: 400_000 }),
  model('anthropic/claude-sonnet-4.6', 'Claude Sonnet 4.6', 'Anthropic', 3, 15, { supportsReasoning: true, contextLength: 1_000_000 }),
  model('anthropic/claude-haiku-4.5', 'Claude Haiku 4.5', 'Anthropic', 1, 5),
  model('google/gemini-3-pro', 'Gemini 3 Pro', 'Google', 2, 12, { supportsReasoning: true, contextLength: 1_000_000, inputModalities: ['text', 'image', 'audio', 'file'] }),
  model('google/gemini-3-flash', 'Gemini 3 Flash', 'Google', 0.3, 2.5, { contextLength: 1_000_000, inputModalities: ['text', 'image', 'audio', 'file'] }),
  model('x-ai/grok-4.1', 'Grok 4.1', 'xAI', 3, 15, { supportsReasoning: true, contextLength: 256_000 }),
  model('x-ai/grok-4.1-fast', 'Grok 4.1 Fast', 'xAI', 0.2, 0.5, { contextLength: 2_000_000 }),
  model('deepseek/deepseek-v3.2', 'DeepSeek V3.2', 'DeepSeek', 0.27, 1.1, { inputModalities: ['text'], contextLength: 128_000 }),
  model('deepseek/deepseek-r2', 'DeepSeek R2', 'DeepSeek', 0.55, 2.2, { inputModalities: ['text'], supportsReasoning: true, contextLength: 128_000 }),
  model('qwen/qwen3-max', 'Qwen3 Max', 'Qwen', 1.2, 6, { inputModalities: ['text'], contextLength: 256_000 }),
  model('mistralai/mistral-medium-3.2', 'Mistral Medium 3.2', 'Mistral', 0.4, 2, { contextLength: 128_000 }),
  model('meta-llama/llama-4-maverick', 'Llama 4 Maverick', 'Meta', 0.15, 0.6, { contextLength: 1_000_000 }),
  model('perplexity/sonar-pro', 'Sonar Pro', 'Perplexity', 3, 15, { inputModalities: ['text'], supportsTools: false, contextLength: 200_000 }),
  model('google/gemini-3-pro-image', 'Nano Banana Pro', 'Google', 2, 12, { outputModalities: ['image', 'text'], supportsTools: false }),
  model('openai/gpt-image-1.5', 'GPT Image 1.5', 'OpenAI', 5, 40, { outputModalities: ['image'], supportsTools: false, inputModalities: ['text', 'image'] }),
]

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
      chat: 'anthropic/claude-sonnet-4.6',
      quick: 'google/gemini-3-flash',
      coding: 'anthropic/claude-sonnet-4.6',
      research: 'openai/gpt-5.2',
      writing: 'anthropic/claude-sonnet-4.6',
      analysis: 'openai/gpt-5.2',
      vision: 'google/gemini-3-pro',
      image: 'google/gemini-3-pro-image',
      math: 'openai/gpt-5.2',
      planning: 'openai/gpt-5.2',
    },
    helperModel: 'google/gemini-3-flash',
    criticModel: 'openai/gpt-5.2-mini',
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
      model: 'openai/gpt-5.2',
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
      model: 'anthropic/claude-sonnet-4.6',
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
      model: 'auto',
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
      costUsd: 0.084,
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
      costUsd: 0.002,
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

export function seedUsage(now: number, settings: BrainSettings): UsageSummary {
  const byDay: UsageSummary['byDay'] = []
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now - i * DAY)
    const usd = Math.round((0.05 + Math.abs(Math.sin(i * 1.7)) * 0.9) * 100) / 100
    byDay.push({ day: d.toISOString().slice(0, 10), usd, tokens: Math.round(usd * 120_000) })
  }
  const monthUsd = Math.round(byDay.reduce((a, d) => a + d.usd, 0) * 100) / 100
  return {
    todayUsd: byDay[byDay.length - 1]!.usd,
    monthUsd,
    byDay,
    byModel: [
      { model: 'anthropic/claude-sonnet-4.6', usd: monthUsd * 0.46, tokens: 1_900_000, calls: 212 },
      { model: 'openai/gpt-5.2', usd: monthUsd * 0.31, tokens: 1_200_000, calls: 96 },
      { model: 'google/gemini-3-flash', usd: monthUsd * 0.09, tokens: 2_600_000, calls: 640 },
      { model: 'openai/gpt-5.2-mini', usd: monthUsd * 0.08, tokens: 900_000, calls: 188 },
      { model: 'google/gemini-3-pro-image', usd: monthUsd * 0.06, tokens: 40_000, calls: 9 },
    ],
    byFeature: [
      { feature: 'chat', usd: monthUsd * 0.55, calls: 330 },
      { feature: 'research', usd: monthUsd * 0.22, calls: 14 },
      { feature: 'critic', usd: monthUsd * 0.08, calls: 120 },
      { feature: 'router', usd: monthUsd * 0.04, calls: 640 },
      { feature: 'memory', usd: monthUsd * 0.04, calls: 300 },
      { feature: 'schedule', usd: monthUsd * 0.07, calls: 60 },
    ],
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
      messages.push({ model: 'anthropic/claude-sonnet-4.6', ...reply, id: aid, conversationId: c.id, role: 'assistant', status: 'complete', createdAt: t, parentId: uid })
      parent = aid
      t += 60_000
    }
    const last = turns[turns.length - 1]!
    conversations.push({ ...c, createdAt: created, updatedAt: t, messageCount: turns.length * 2, preview: last[1].text.slice(0, 120), headMessageId: parent })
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
          { id: 'cm1', kind: 'route', title: 'Research · balanced', status: 'done', model: 'openai/gpt-5.2', startedAt: now - 2 * HOUR, endedAt: now - 2 * HOUR + 600 },
          { id: 'cm2', kind: 'tool', title: 'Searched the web for "mesh wifi india 15000"', name: 'web_search', status: 'done', startedAt: now - 2 * HOUR + 700, endedAt: now - 2 * HOUR + 3100 },
          { id: 'cm3', kind: 'tool', title: 'Read amazon.in', name: 'web_fetch', status: 'done', startedAt: now - 2 * HOUR + 3200, endedAt: now - 2 * HOUR + 5200 },
          { id: 'cm4', kind: 'check', title: 'Checked the prices', status: 'done', startedAt: now - 2 * HOUR + 5300, endedAt: now - 2 * HOUR + 7600 },
        ],
        usage: { inputTokens: 4200, outputTokens: 380, costUsd: 0.0112 },
        model: 'openai/gpt-5.2',
      },
    ],
  ])

  add({ id: 'c-debounce', title: 'Debounce hook in TypeScript', projectId: 'proj-pm' }, 5 * HOUR, [
    [
      'Write a tiny useDebounced hook for React Native',
      {
        text: "Here's a small, typed version:\n\n```ts\nimport { useEffect, useState } from 'react'\n\n/** Returns `value` once it has stopped changing for `ms`. */\nexport function useDebounced<T>(value: T, ms = 250): T {\n  const [debounced, setDebounced] = useState(value)\n  useEffect(() => {\n    const t = setTimeout(() => setDebounced(value), ms)\n    return () => clearTimeout(t)\n  }, [value, ms])\n  return debounced\n}\n```\n\nUse it for search boxes so you only query after the user pauses typing.",
        usage: { inputTokens: 900, outputTokens: 210, costUsd: 0.0059 },
      },
    ],
  ])

  add({ id: 'c-emi', title: 'Car loan EMI maths' }, 26 * HOUR, [
    [
      'EMI for ₹8 lakh at 9% for 5 years?',
      {
        text: 'Your EMI is about **₹16,607 a month**.\n\n$$EMI = P \\cdot \\frac{r(1+r)^n}{(1+r)^n - 1}$$\n\nwith $P = 8{,}00{,}000$, $r = 0.09/12 = 0.0075$ and $n = 60$.\n\n- Total paid: ₹9,96,420\n- Total interest: ₹1,96,420',
        reasoning: 'Monthly rate 0.0075, 60 months. (1.0075)^60 ≈ 1.5657. EMI = 800000 × 0.0075 × 1.5657 / 0.5657 ≈ 16,607.',
        usage: { inputTokens: 300, outputTokens: 190, reasoningTokens: 420, costUsd: 0.0071 },
        model: 'openai/gpt-5.2',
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
