import { withCost } from '@/lib/cost'
import { ProviderError, streamChat, type ChatRequestMessage } from '@/lib/providers'
import type { ModelInfo } from '@/lib/types'
import { MISSING_KEY_CODE } from '@/features/chat/errorCopy'
import type { RunOutcome, RunProgress } from './types'

export interface RunOptions {
  model: ModelInfo
  apiKey: string | undefined
  prompt: string
  /** memory prompt; null/undefined = none */
  systemPrompt?: string | null
  signal: AbortSignal
  /** called on every delta; callers throttle rendering */
  onProgress(progress: RunProgress): void
  now?: () => number
}

const defaultNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export function compareMessages(prompt: string, systemPrompt?: string | null): ChatRequestMessage[] {
  const system = systemPrompt?.trim()
  return system ? [{ role: 'system', content: system }, { role: 'user', content: prompt }] : [{ role: 'user', content: prompt }]
}

/** Streams one model's answer with timings. Never throws: failures come back as status 'error' / 'stopped'. */
export async function runModel({ model, apiKey, prompt, systemPrompt, signal, onProgress, now = defaultNow }: RunOptions): Promise<RunOutcome> {
  let content = ''
  let reasoning = ''
  let ttftMs: number | undefined
  if (!apiKey?.trim()) {
    return { status: 'error', content, reasoning, errorCode: MISSING_KEY_CODE, error: 'No API key for this provider.' }
  }
  if (signal.aborted) return { status: 'stopped', content, reasoning }

  const start = now()
  const progress = () => {
    ttftMs ??= Math.max(0, now() - start)
    onProgress({ content, reasoning, ttftMs })
  }

  try {
    const result = await streamChat(
      { model, apiKey: apiKey.trim(), messages: compareMessages(prompt, systemPrompt), signal },
      {
        onText(delta) {
          if (!delta || signal.aborted) return
          content += delta
          progress()
        },
        onReasoning(delta) {
          if (!delta || signal.aborted) return
          reasoning += delta
          progress()
        },
      },
    )
    const totalMs = Math.max(0, now() - start)
    const usage = result.usage ? withCost(model, result.usage, result.usage.costUsd) : model.free ? { costUsd: 0 } : undefined
    return { status: 'done', content, reasoning, ttftMs, totalMs, ...(usage ? { usage } : {}) }
  } catch (err) {
    const totalMs = Math.max(0, now() - start)
    if (signal.aborted || (err instanceof ProviderError && err.code === 'aborted')) {
      return { status: 'stopped', content, reasoning, ttftMs, totalMs }
    }
    return {
      status: 'error',
      content,
      reasoning,
      ttftMs,
      totalMs,
      errorCode: err instanceof ProviderError ? err.code : 'unknown',
      error: err instanceof Error ? err.message : String(err),
    }
  }
}
