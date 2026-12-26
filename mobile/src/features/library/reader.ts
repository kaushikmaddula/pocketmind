/** Render untrusted imports as selectable text, never as a web view or executable Markdown. */
export function paragraphs(text: string) {
  return text.split(/\r?\n(?:[ \t]*\r?\n)+/).map(part => part.trim()).filter(Boolean)
}

export function matchingParagraphs(parts: string[], query: string) {
  const needle = query.trim().normalize('NFC').toLowerCase()
  return needle ? parts.filter(part => part.normalize('NFC').toLowerCase().includes(needle)) : parts
}
