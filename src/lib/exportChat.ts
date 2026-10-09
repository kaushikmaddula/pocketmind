// CONTRACT STUB — owned by the Insights agent. Keep these exported signatures exactly.

/** Markdown transcript: title, then "**You:**" / "**{Model name}:**" sections; attachments/images noted by name. */
export async function conversationToMarkdown(_conversationId: string): Promise<string> {
  throw new Error('not implemented')
}

/** Share sheet (navigator.share with a .md file, else text) falling back to a download. Resolves false if cancelled. */
export async function shareConversation(_conversationId: string): Promise<boolean> {
  throw new Error('not implemented')
}
