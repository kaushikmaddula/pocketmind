// CONTRACT STUB — owned by the Assistants agent. Keep this exported signature exactly.

export interface PromptMenuProps {
  /** composer text after the leading "/" */
  query: string
  /** replaces the composer text */
  onPick(text: string): void
  onClose(): void
}

/** Popover list of saved prompts shown above the composer while the draft starts with "/". Renders nothing when empty. */
export function PromptMenu(_props: PromptMenuProps) {
  return null
}
