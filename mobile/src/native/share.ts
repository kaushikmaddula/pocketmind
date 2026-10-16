/**
 * Payloads from the share extension. "Ask PocketMind" opens the app at /share/<id>; the screen reads the payload,
 * uploads files (`uri` is a file:// URL in the App Group), starts the chat, then calls removeSharedPayload(id).
 * "Save to Library" and "Make a task" post straight to the Brain from the extension, so they only land here when
 * the Brain wasn't connected yet (intent 'library' | 'task').
 */
import { native, type RawSharedPayload } from './bridge'
import type { SharedPayload } from './types'

function normalize(raw: RawSharedPayload): SharedPayload {
  const intent = raw.intent === 'library' || raw.intent === 'task' ? raw.intent : 'ask'
  return {
    id: raw.id,
    createdAt: raw.createdAt,
    intent,
    note: raw.note ?? undefined,
    text: raw.text ?? undefined,
    urls: raw.urls ?? [],
    files: raw.files ?? [],
  }
}

export function getSharedPayload(id: string): SharedPayload | null {
  const raw = native?.getSharedPayload(id)
  return raw ? normalize(raw) : null
}

/** Oldest first. Use on launch/foreground to pick up shares the owner didn't finish (e.g. the app didn't open). */
export function listSharedPayloads(): SharedPayload[] {
  return (native?.listSharedPayloads() ?? []).map(normalize)
}

export function removeSharedPayload(id: string): void {
  native?.removeSharedPayload(id)
}

/** A first chat message built from a payload: note/question, then text and links. Files go as attachments. */
export function promptFromSharedPayload(payload: SharedPayload): string {
  const parts = [payload.note, payload.text, payload.urls.join('\n')].filter((part): part is string => !!part && part.trim().length > 0)
  return parts.join('\n\n')
}
