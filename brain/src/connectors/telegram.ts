/**
 * Telegram bot: the Brain can message the owner (telegram_send), and the owner can chat with the Brain from Telegram.
 * Pairing: after the bot token is saved, the owner opens t.me/<bot>?start=<code>; only that chat is accepted after.
 * The webhook is authenticated with Telegram's secret_token header (no bearer token possible there).
 */
import type { Message } from '../../../shared/protocol'
import type { Env, Route, RouteContext, RunContext, Tool } from '../contracts'
import { appendMessage, createConversation, getConversation, listMessages, runAgentLoop } from '../core/api'
import { harnessHooks } from '../agents/lib/harness'
import { errorMessage } from '../agents/lib/ctx'
import { json } from '../agents/lib/http'
import { randomToken, safeEqual } from './crypto'
import { apiJson, argStr, safeTool } from './lib'
import { getMeta, getRow, getSecret, isConnected, updateMeta } from './store'

const P = 'Telegram'
export const WEBHOOK_PATH = '/v1/connectors/telegram/webhook'

export interface TelegramSecret {
  token: string
  webhookSecret: string
}

export interface TelegramMeta extends Record<string, unknown> {
  bot?: string
  chatId?: number
  pairCode?: string
  webhook?: 'set' | 'not_set'
  webhookError?: string
  conversationId?: string
  lastUpdateId?: number
}

export async function tg<T>(token: string, method: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const r = await apiJson<{ ok: boolean; result: T; description?: string }>(P, `https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: body ?? {} }, signal)
  if (!r.ok) throw new Error(r.description ?? `${method} failed`)
  return r.result
}

/** Telegram's limit is 4096 chars per message; split on paragraph/line boundaries. */
export function splitMessage(text: string, max = 4000): string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max)
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n', max)
    if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max)
    if (cut <= 0) cut = max
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

export async function sendToOwner(env: Env, db: RunContext['db'], text: string, signal?: AbortSignal): Promise<number> {
  const s = await getSecret<TelegramSecret>(env, db, 'telegram')
  const chatId = getMeta<TelegramMeta>(db, 'telegram')?.chatId
  if (!chatId) throw new Error('Telegram is not paired yet: open the bot link shown in Settings → Connectors and press Start.')
  let sent = 0
  for (const part of splitMessage(text)) {
    // Markdown parsing fails on unbalanced model output; plain text always arrives
    await tg(s.token, 'sendMessage', { chat_id: chatId, text: part, disable_web_page_preview: true }, signal)
    sent++
  }
  return sent
}

export async function connectTelegram(env: Env, token: string, chatId: string | undefined, signal?: AbortSignal) {
  const me = await tg<{ username: string; first_name: string }>(token, 'getMe', undefined, signal)
  const webhookSecret = randomToken(24)
  const meta: TelegramMeta = { bot: me.username, webhook: 'not_set' }
  if (chatId && /^-?\d+$/.test(chatId)) meta.chatId = Number(chatId)
  else meta.pairCode = randomToken(9).replace(/[^A-Za-z0-9]/g, '').slice(0, 10)
  if (env.PUBLIC_URL) {
    try {
      await tg(token, 'setWebhook', { url: `${env.PUBLIC_URL.replace(/\/$/, '')}${WEBHOOK_PATH}`, secret_token: webhookSecret, allowed_updates: ['message'], drop_pending_updates: true }, signal)
      meta.webhook = 'set'
    } catch (err) {
      meta.webhookError = errorMessage(err)
    }
  }
  const account = meta.chatId ? `@${me.username}` : `@${me.username} — open t.me/${me.username}?start=${meta.pairCode} to pair`
  return { secret: { token, webhookSecret } satisfies TelegramSecret, account, meta }
}

export function pairingLink(meta: TelegramMeta | undefined): string | undefined {
  return meta?.bot && meta.pairCode ? `https://t.me/${meta.bot}?start=${meta.pairCode}` : undefined
}

export function telegramTools(): Tool[] {
  return [
    safeTool({
      name: 'telegram_send',
      description: 'Send a Telegram message to the owner (only the owner\'s own chat; nobody else). Use for alerts or long results they asked to get on Telegram.',
      parameters: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } },
      // only ever reaches the owner's own paired chat, so it runs without an approval prompt
      risk: 'read',
      title: () => 'Messaging you on Telegram',
      available: (ctx) => isConnected(ctx.db, 'telegram') && !!getMeta<TelegramMeta>(ctx.db, 'telegram')?.chatId,
      async run(args, ctx) {
        const n = await sendToOwner(ctx.env, ctx.db, argStr(args, 'text'), ctx.signal)
        return { content: `Sent to the owner on Telegram (${n} message${n > 1 ? 's' : ''}).`, display: 'Sent on Telegram' }
      },
    }),
  ]
}

// ───────────── webhook → chat turn ─────────────

interface Update {
  update_id: number
  message?: { message_id: number; chat: { id: number; type: string }; from?: { id: number; first_name?: string }; text?: string; caption?: string }
}

/** Runs one normal Brain turn for a Telegram message and returns the answer text. */
export async function telegramTurn(rc: RouteContext, text: string): Promise<string> {
  const meta = getMeta<TelegramMeta>(rc.db, 'telegram') ?? {}
  let conv = meta.conversationId ? getConversation(rc.db, meta.conversationId) : undefined
  if (!conv) {
    conv = createConversation(rc.db, { title: 'Telegram' })
    updateMeta(rc.db, 'telegram', { conversationId: conv.id }, rc.now().getTime())
  }
  const ctx = rc.createRun({ conversationId: conv.id })
  const user = appendMessage(rc.db, { conversationId: conv.id, role: 'user', text, status: 'complete' })
  const history = listMessages(rc.db, conv.id, { limit: 30 })
  const harness = await harnessHooks()
  ctx.webOff = ctx.settings().webSearchDefault === 'off'
  const input = {
    conversationId: conv.id,
    history,
    userText: text,
    attachments: [],
    options: { model: 'auto', effort: 'auto' as const, webSearch: ctx.webOff ? 'off' as const : 'on' as const, verify: false },
    instructions: 'The owner is chatting from Telegram: answer in plain text (no tables), short paragraphs.',
  }
  const plan = await harness.planTurn(input, ctx)
  const names = new Set(plan.tools)
  const tools = ctx.tools().filter((t) => names.has(t.name))
  let answer: string
  let assistant: Message
  if (plan.delegate) {
    const { agents } = await import('../agents')
    const r = await agents.hooks.runDelegated(input, plan, ctx)
    answer = r.text
    assistant = appendMessage(rc.db, { conversationId: conv.id, role: 'assistant', text: answer, citations: r.citations, model: r.model, usage: r.usage, status: 'complete', parentId: user.id })
    await harness.afterTurn({ conversationId: conv.id, userMessage: user, assistantMessage: assistant, plan, transcript: r.transcript }, ctx).catch(() => {})
  } else {
    const r = await runAgentLoop(ctx, {
      model: plan.model,
      fallbacks: plan.fallbacks,
      messages: [...plan.system, ...history.map((m) => (m.role === 'user' ? { role: 'user' as const, content: m.text } : { role: 'assistant' as const, content: m.text }))],
      tools,
      reasoning: plan.reasoning,
      maxTokens: plan.maxTokens,
      temperature: plan.temperature,
      plugins: plan.plugins,
      onlineQuery: text,
      webOff: ctx.webOff,
      feature: 'telegram',
      streamToOwner: true,
    })
    answer = r.text
    assistant = appendMessage(rc.db, { conversationId: conv.id, role: 'assistant', text: answer, citations: r.citations, model: r.model, usage: r.usage, status: 'complete', parentId: user.id })
    await harness.afterTurn({ conversationId: conv.id, userMessage: user, assistantMessage: assistant, plan, transcript: r.transcript }, ctx).catch(() => {})
  }
  ctx.emit({ type: 'done', message: assistant })
  const sources = assistant.citations?.slice(0, 5).map((c, i) => `[${i + 1}] ${c.url}`).join('\n')
  return sources ? `${answer}\n\n${sources}` : answer
}

async function handleWebhook(req: Request, rc: RouteContext): Promise<Response> {
  const row = getRow(rc.db, 'telegram')
  if (!row || row.status !== 'connected') return new Response('not connected', { status: 404 })
  const secret = await getSecret<TelegramSecret>(rc.env, rc.db, 'telegram')
  const given = req.headers.get('x-telegram-bot-api-secret-token') ?? ''
  if (!safeEqual(given, secret.webhookSecret)) return new Response('forbidden', { status: 403 })

  const update = (await req.json().catch(() => ({}))) as Update
  const meta = (row.meta ?? {}) as TelegramMeta
  const msg = update.message
  // Telegram retries until it gets a 200, so acknowledge everything and dedupe by update_id
  if (!msg || (meta.lastUpdateId && update.update_id <= meta.lastUpdateId)) return json({ ok: true })
  updateMeta(rc.db, 'telegram', { lastUpdateId: update.update_id }, rc.now().getTime())
  const text = (msg.text ?? msg.caption ?? '').trim()

  if (!meta.chatId) {
    const code = /^\/start\s+(\S+)/.exec(text)?.[1]
    if (code && meta.pairCode && safeEqual(code, meta.pairCode)) {
      updateMeta(rc.db, 'telegram', { chatId: msg.chat.id, pairCode: undefined }, rc.now().getTime())
      rc.db.run(`UPDATE connectors SET account = ? WHERE id = 'telegram'`, `@${meta.bot ?? 'bot'} (paired)`)
      rc.waitUntil(tg(secret.token, 'sendMessage', { chat_id: msg.chat.id, text: 'Paired with your PocketMind Brain. Message me anytime.' }).catch(() => {}))
    }
    return json({ ok: true })
  }
  if (msg.chat.id !== meta.chatId) return json({ ok: true }) // strangers get silence
  if (!text) return json({ ok: true })
  if (text === '/start') {
    rc.waitUntil(tg(secret.token, 'sendMessage', { chat_id: msg.chat.id, text: 'Ready. Ask me anything.' }).catch(() => {}))
    return json({ ok: true })
  }

  rc.waitUntil(
    (async () => {
      const typing = setInterval(() => void tg(secret.token, 'sendChatAction', { chat_id: msg.chat.id, action: 'typing' }).catch(() => {}), 4500)
      try {
        await tg(secret.token, 'sendChatAction', { chat_id: msg.chat.id, action: 'typing' }).catch(() => {})
        const answer = await telegramTurn(rc, text)
        for (const part of splitMessage(answer || '(no answer)')) {
          await tg(secret.token, 'sendMessage', { chat_id: msg.chat.id, text: part, disable_web_page_preview: true, reply_to_message_id: msg.message_id })
        }
      } catch (err) {
        await tg(secret.token, 'sendMessage', { chat_id: msg.chat.id, text: `Sorry, that failed: ${errorMessage(err)}` }).catch(() => {})
      } finally {
        clearInterval(typing)
      }
    })(),
  )
  return json({ ok: true })
}

export const telegramRoutes: Route[] = [
  {
    method: 'POST',
    path: WEBHOOK_PATH,
    auth: false,
    handler: async (req, _p, ctx) => {
      try {
        return await handleWebhook(req, ctx)
      } catch (err) {
        console.error('telegram webhook', errorMessage(err))
        return json({ ok: true })
      }
    },
  },
]
