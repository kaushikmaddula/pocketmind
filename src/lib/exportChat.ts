import { db, messagesFor } from './db'
import type { Citation, Conversation, Message } from './types'

function modelLabel(modelKey: string | undefined, names: Map<string, string>): string {
  if (!modelKey) return 'Assistant'
  const name = names.get(modelKey)
  if (name) return name
  const i = modelKey.indexOf(':')
  return i === -1 ? modelKey : modelKey.slice(i + 1)
}

const escapeLinkText = (s: string) => s.replace(/([\\[\]])/g, '\\$1').replace(/\s+/g, ' ').trim()
const escapeLinkUrl = (s: string) => s.replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)

function citationLines(citations: Citation[] | undefined): string[] {
  const links = (citations ?? []).filter((c) => /^https?:\/\//i.test(c.url))
  if (!links.length) return []
  return ['Sources:', ...links.map((c, i) => `${i + 1}. [${escapeLinkText(c.title || c.url) || c.url}](${escapeLinkUrl(c.url)})`)]
}

function messageBlock(m: Message, names: Map<string, string>): string | undefined {
  const parts: string[] = []
  const content = m.content.trim()
  if (content) parts.push(content)
  for (const a of m.attachments ?? []) parts.push(`[attachment: ${a.name}]`)
  for (let i = 0; i < (m.images?.length ?? 0); i++) parts.push('[image]')
  if (m.role === 'assistant') {
    const sources = citationLines(m.citations)
    if (sources.length) parts.push(sources.join('\n'))
  }
  if (!parts.length) return undefined
  const speaker = m.role === 'user' ? 'You' : modelLabel(m.modelKey, names)
  return `**${speaker}:**\n\n${parts.join('\n\n')}`
}

/** Pure formatter behind `conversationToMarkdown`. Reasoning is never included. */
export function formatTranscript(conversation: Pick<Conversation, 'title' | 'createdAt'>, messages: Message[], modelNames = new Map<string, string>()): string {
  const date = new Date(conversation.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
  const blocks = messages.map((m) => messageBlock(m, modelNames)).filter((b): b is string => !!b)
  const title = conversation.title.trim().replace(/\s+/g, ' ') || 'Chat'
  return [`# ${title}`, `_${date}_`, ...blocks].join('\n\n') + '\n'
}

async function loadTranscript(conversationId: string): Promise<{ title: string; markdown: string }> {
  const conversation = await db.conversations.get(conversationId)
  if (!conversation) throw new Error('Chat not found')
  const messages = await messagesFor(conversationId)
  const keys = [...new Set(messages.map((m) => m.modelKey).filter((k): k is string => !!k))]
  const models = await db.models.bulkGet(keys)
  const names = new Map(models.filter((m) => !!m).map((m) => [m.key, m.name]))
  return { title: conversation.title.trim() || 'Chat', markdown: formatTranscript(conversation, messages, names) }
}

/** Markdown transcript: title, then "**You:**" / "**{Model name}:**" sections; attachments/images noted by name. */
export async function conversationToMarkdown(conversationId: string): Promise<string> {
  return (await loadTranscript(conversationId)).markdown
}

/** "Trip to Goa.md" — strips characters that file systems or share targets reject. */
export function transcriptFileName(title: string): string {
  const base = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim()
  return `${base || 'Chat'}.md`
}

const isAbort = (e: unknown) => typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError'

function download(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  a.rel = 'noopener'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** Share sheet (navigator.share with a .md file, else text) falling back to a download. Resolves false if cancelled. */
export async function shareConversation(conversationId: string): Promise<boolean> {
  const { title, markdown } = await loadTranscript(conversationId)
  const file = new File([markdown], transcriptFileName(title), { type: 'text/markdown' })
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] })
      return true
    }
    if (typeof navigator.share === 'function') {
      await navigator.share({ title, text: markdown })
      return true
    }
  } catch (e) {
    if (isAbort(e)) return false
    // e.g. NotAllowedError when the tap's user activation expired — download instead
  }
  download(file)
  return true
}
