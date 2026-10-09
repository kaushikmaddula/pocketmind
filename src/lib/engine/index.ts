// Chat engine: everything between "send" and the provider request (prompt, context budget, compaction, retries).
export {
  buildContext,
  contextMeter,
  planCompaction,
  shouldPrecompact,
  splitAtSummary,
  type BuiltContext,
  type CompactionPlan,
  type ContextInput,
  type ContextMeter,
} from './context'
export { applySummary, buildCompactionPrompt, cleanSummary, compactionInFlight, startCompaction, waitForCompaction } from './compaction'
export { idleTimeoutFor, isComplexPrompt, isReasoningOnly, resolveEffort, thinksOnlyWhenAsked, type EffortLevel } from './effort'
export {
  ATTACHMENT_TURNS,
  CONTINUE_PROMPT,
  continuationTail,
  earlierAttachmentNote,
  lastUserMessage,
  OMITTED_ATTACHMENT_TEXT,
  toRequestMessages,
} from './history'
export { cachedMemoryPrompt, peekMemoryPrompt, resetMemoryCache, startMemoryCache } from './memoryCache'
export { retryDelay, sleep, withRetry } from './retry'
export {
  buildSystemMessages,
  dateLine,
  DEFAULT_SYSTEM_PROMPT,
  stableSystemPrompt,
  SUMMARY_HEADING,
  timeLine,
  volatileSystemPrompt,
  WEB_SEARCH_POLICY,
  type Clock,
} from './systemPrompt'
export { timing } from './timing'
export { contextBudget, estimateMessageTokens, estimateTextTokens, fullContextBudget, outputCapFor, type ContextBudget } from './tokens'
export { holdWakeLock } from './wakeLock'
export { warmAtStartup, warmProvider } from './warm'
