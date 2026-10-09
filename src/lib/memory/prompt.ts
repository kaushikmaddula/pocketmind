import { getSettings } from '@/lib/settings'
import type { Memory } from '@/lib/types'
import { listMemories } from './store'

/** ~2k tokens */
export const MEMORY_PROMPT_MAX_CHARS = 6000

const HEADER =
  "## What you know about the user\nThese facts come from earlier conversations. Use them naturally when relevant. Don't recite them or mention having memory unless asked."

/** Memories must already be ordered newest first; stops before exceeding maxChars. */
export function formatMemoryPrompt(memories: readonly Pick<Memory, 'text'>[], maxChars = MEMORY_PROMPT_MAX_CHARS): string | null {
  let out = HEADER
  let count = 0
  for (const m of memories) {
    const line = `\n- ${m.text}`
    if (out.length + line.length > maxChars) break
    out += line
    count++
  }
  return count ? out : null
}

export async function buildMemoryPrompt(): Promise<string | null> {
  const settings = await getSettings()
  if (!settings.memoryEnabled) return null
  return formatMemoryPrompt(await listMemories())
}
