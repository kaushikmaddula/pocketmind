// CONTRACT STUB — owned by the Voice agent. Keep this exported signature exactly.

export interface MicButtonProps {
  /** final transcript; the composer appends it to the draft */
  onText(text: string): void
  disabled?: boolean
}

/** Composer mic button: tap to record, tap to stop; shows recording + transcribing states. Renders nothing if unsupported. */
export function MicButton(_props: MicButtonProps) {
  return null
}
