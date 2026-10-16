import type { Id } from '../../../shared/protocol'

/** New random id (URL-safe, sortable by time). */
export function newId(): Id {
  return `${Date.now().toString(36)}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
}
