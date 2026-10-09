// CONTRACT STUB — owned by the Memory agent. Keep this exported signature exactly.

/**
 * Call (without awaiting) after an assistant message finishes successfully.
 * Generates a title if the conversation is still untitled, and runs auto-memory extraction
 * when enabled globally and for this conversation. Never throws.
 */
export async function onTurnComplete(_conversationId: string, _assistantMessageId: string): Promise<void> {
  throw new Error('not implemented')
}
