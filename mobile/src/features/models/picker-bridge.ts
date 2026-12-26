import { FLASH_LABEL, FLASH_MODEL } from './flash'

/** "anthropic/claude-sonnet-4.6" → "Claude Sonnet 4.6" when the catalog isn't loaded yet */
export function shortModelName(id: string | undefined, names?: Map<string, string>): string {
  if (id === FLASH_MODEL) return FLASH_LABEL
  if (!id || id === 'auto') return 'Auto'
  if (id === 'council') return 'Council'
  const known = names?.get(id)
  if (known) return known
  const tail = id.split('/').pop() ?? id
  return tail
    .split('-')
    .map((w) => (/^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}
