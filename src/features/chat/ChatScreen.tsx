// PLACEHOLDER — owned by the Chat agent. Keep this exported signature exactly.

export interface ChatScreenProps {
  /** undefined = new chat (route "/"); the conversation row is created on first send */
  conversationId?: string
}

export function ChatScreen(_props: ChatScreenProps) {
  return <div className="p-6">Chat</div>
}
