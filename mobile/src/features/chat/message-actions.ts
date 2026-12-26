import type { Message } from '@shared/protocol'

/** What a message row can ask the chat screen to do. */
export interface MessageActions {
  canSaveMemory: boolean
  canLearn: boolean
  canBranch: boolean
  reuse(text: string): void
  copy(text: string): void
  share(text: string): void
  regenerate(message: Message): void
  editAndResend(message: Message, text: string): void
  branch(message: Message): void
  feedback(message: Message, rating: 1 | -1): void
  selectText(message: Message): void
  remember(text: string): void
  retry(): void
  discardQueued(): void
}
