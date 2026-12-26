/** Short random ids for client-side records (drafts, queued sends, clientRequestId). */
export function newId(prefix = ''): string {
  const rand = Math.random().toString(36).slice(2, 10)
  const time = Date.now().toString(36)
  return `${prefix}${time}${rand}`
}
