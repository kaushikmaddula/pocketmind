import type { Message } from '@/lib/types'

export interface ViewerImage {
  blob: Blob
  mimeType: string
  name: string
}

/** Stable callbacks shared by every message row (kept in one object so memoized rows don't re-render). */
export interface MessageActions {
  regenerate(): void
  /** resumes an interrupted reply in place */
  continueReply(messageId: string): void
  editAndResend(messageId: string, text: string): void
  remember(message: Message): Promise<void>
  openImage(image: ViewerImage): void
}

const EXT_BY_MIME: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

export function imageFileName(id: string, mimeType: string): string {
  return `pocketmind-${id.slice(0, 8)}.${EXT_BY_MIME[mimeType] ?? 'png'}`
}
