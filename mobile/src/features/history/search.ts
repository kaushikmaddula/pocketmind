import type { Conversation, SearchHit } from '@shared/protocol'

/** Keep the best remote match even if the conversation hasn't been paged into the drawer. */
export function searchChats(chats: readonly Conversation[], query: string, results: readonly SearchHit[]) {
  const q = query.trim().toLocaleLowerCase()
  const snippets = new Map<string, SearchHit>()
  const known = new Map(chats.map(chat => [chat.id, chat]))
  for (const hit of results) {
    const previous = snippets.get(hit.conversationId)
    if (!previous || hit.score > previous.score) snippets.set(hit.conversationId, hit)
  }
  const data = chats.filter(cv => cv.title.toLocaleLowerCase().includes(q) || snippets.has(cv.id))
  for (const [id, hit] of snippets) {
    if (!known.has(id)) data.push({ id, title: hit.title, updatedAt: hit.createdAt, createdAt: hit.createdAt })
  }
  return { data, snippets }
}
