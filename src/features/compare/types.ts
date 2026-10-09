import type { ModelInfo, Usage } from '@/lib/types'

export interface Slot {
  id: string
  model: ModelInfo
}

export type ResultStatus = 'streaming' | 'done' | 'error' | 'stopped'

export interface RunProgress {
  content: string
  reasoning: string
  /** ms from request start to the first streamed token (text or reasoning) */
  ttftMs?: number
}

export interface RunOutcome extends RunProgress {
  status: Exclude<ResultStatus, 'streaming'>
  /** ms from request start until the reply finished */
  totalMs?: number
  usage?: Usage
  error?: string
  /** ProviderErrorCode, or MISSING_KEY_CODE */
  errorCode?: string
}

export interface SlotResult extends RunProgress {
  /** guards against late updates from a superseded run */
  runId: string
  modelKey: string
  status: ResultStatus
  totalMs?: number
  usage?: Usage
  error?: string
  errorCode?: string
}
