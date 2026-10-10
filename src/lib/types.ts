export type ProviderId = 'openrouter' | 'openai' | 'xai'

export const PROVIDERS: Record<ProviderId, { name: string; keyPrefix: string; keyUrl: string }> = {
  openrouter: { name: 'OpenRouter', keyPrefix: 'sk-or-', keyUrl: 'https://openrouter.ai/keys' },
  openai: { name: 'OpenAI', keyPrefix: 'sk-', keyUrl: 'https://platform.openai.com/api-keys' },
  xai: { name: 'xAI (Grok)', keyPrefix: 'xai-', keyUrl: 'https://console.x.ai' },
}

export const PROVIDER_IDS: ProviderId[] = ['openrouter', 'openai', 'xai']

export type Modality = 'text' | 'image' | 'file' | 'audio' | 'video'

export type ReasoningEffort = 'default' | 'low' | 'medium' | 'high'

export interface ModelPricing {
  /** USD per 1M input tokens */
  inputPerMTok?: number
  /** USD per 1M output tokens */
  outputPerMTok?: number
  /** USD per generated image */
  perImage?: number
  /** USD per 1M cached input tokens read */
  cacheReadPerMTok?: number
  /** USD per 1M input tokens written to the cache */
  cacheWritePerMTok?: number
}

export interface ModelInfo {
  /** Unique across providers: `${provider}:${id}` */
  key: string
  provider: ProviderId
  /** Provider-native model id, sent in requests */
  id: string
  name: string
  description?: string
  contextLength?: number
  inputModalities: Modality[]
  outputModalities: Modality[]
  pricing?: ModelPricing
  supportsReasoning: boolean
  supportsTools: boolean
  /** provider-native web search is available for this model */
  supportsWebSearch?: boolean
  /** accepted reasoning effort levels when only a subset is supported */
  reasoningEfforts?: Exclude<ReasoningEffort, 'default'>[]
  /** 'image' = image-generation-only endpoint (e.g. OpenAI/xAI images API) */
  kind: 'chat' | 'image'
  free?: boolean
  /** unix seconds */
  createdAt?: number
}

export interface Attachment {
  id: string
  kind: 'image' | 'file' | 'audio'
  name: string
  mimeType: string
  size: number
  blob: Blob
}

export interface GeneratedImage {
  id: string
  mimeType: string
  blob: Blob
}

export interface Usage {
  inputTokens?: number
  /** input tokens served from the provider's prompt cache */
  cachedInputTokens?: number
  /** input tokens written to the provider's prompt cache */
  cacheWriteTokens?: number
  outputTokens?: number
  reasoningTokens?: number
  costUsd?: number
}

export interface Citation {
  url: string
  title?: string
}

export type MessageRole = 'user' | 'assistant'
export type MessageStatus = 'streaming' | 'done' | 'error' | 'stopped'

export interface Message {
  id: string
  conversationId: string
  role: MessageRole
  content: string
  reasoning?: string
  attachments?: Attachment[]
  images?: GeneratedImage[]
  /** ModelInfo.key — set on assistant messages */
  modelKey?: string
  status: MessageStatus
  error?: string
  /** ProviderError code when status === 'error' */
  errorCode?: string
  usage?: Usage
  /** true when a memory was added/updated from this turn */
  memoryUpdated?: boolean
  /** web sources used for this answer */
  citations?: Citation[]
  /** the stream was cut off (app backgrounded / network drop) and can be continued */
  interrupted?: boolean
  createdAt: number
}

export interface Conversation {
  id: string
  title: string
  /** last-used model key */
  modelKey: string
  systemPrompt?: string
  reasoningEffort?: ReasoningEffort
  /** false = incognito: memory is neither read nor written */
  memoryEnabled: boolean
  /** provider-native web search on for this chat */
  webSearch?: boolean
  /** Assistant this chat was started with */
  assistantId?: string
  /** rolling summary of older turns, used instead of them once the chat outgrows the model's context budget */
  summary?: ConversationSummary
  pinned?: boolean
  createdAt: number
  updatedAt: number
}

export interface ConversationSummary {
  text: string
  /** every message up to and including this id is covered by `text` */
  upToMessageId: string
  createdAt: number
}

/** OpenRouter provider routing: lowest latency, OpenRouter's default balance, or lowest price */
export type RoutingPreference = 'fastest' | 'balanced' | 'cheapest'

export interface Assistant {
  id: string
  name: string
  /** single emoji shown as the avatar */
  emoji: string
  /** becomes the conversation's system prompt */
  instructions: string
  /** preferred model; falls back to the default model when unavailable */
  modelKey?: string
  memoryEnabled: boolean
  webSearch?: boolean
  builtIn?: boolean
  createdAt: number
  updatedAt: number
}

export interface SavedPrompt {
  id: string
  title: string
  text: string
  createdAt: number
  updatedAt: number
}

export interface Memory {
  id: string
  text: string
  source: 'auto' | 'manual'
  conversationId?: string
  createdAt: number
  updatedAt: number
}

export interface ApiKeys {
  openrouter?: string
  openai?: string
  xai?: string
}

export type Theme = 'system' | 'dark' | 'light'

export interface Settings {
  keys: ApiKeys
  defaultModelKey?: string
  /** model used for titles + memory extraction */
  helperModelKey?: string
  favoriteModelKeys: string[]
  /** most recent first, max 8 */
  recentModelKeys: string[]
  theme: Theme
  memoryEnabled: boolean
  autoMemory: boolean
  onboarded: boolean
  lock?: LockSettings
  /** undefined = 'fastest' */
  routing?: RoutingPreference
  /** summarize old turns when a chat outgrows the context budget; undefined = on */
  autoCompact?: boolean
  /** encrypted cloud backup; never included in backups or sync snapshots */
  sync?: SyncSettings
}

export interface SyncSettings {
  enabled: boolean
  /** recovery code, canonical form: 26 Crockford base32 chars, no dashes */
  code: string
  /** random per install; tells this device's uploads apart from other installs' */
  deviceId: string
  /** ms epoch when cloud backup was turned on (or restored) with this code */
  since: number
}

export interface LockSettings {
  /** base64 PBKDF2-SHA256 hash of the PIN */
  pinHash: string
  /** base64 salt */
  salt: string
  iterations: number
  /** 4–6; lets the PIN pad auto-submit */
  pinLength?: number
  /** lock after the app has been hidden/idle this long; 0 = immediately */
  autoLockMinutes: number
}


/** Title given to a conversation on creation; onTurnComplete replaces it with a generated title. */
export const NEW_CHAT_TITLE = 'New chat'

export const DEFAULT_SETTINGS: Settings = {
  keys: {},
  favoriteModelKeys: [],
  recentModelKeys: [],
  theme: 'system',
  memoryEnabled: true,
  autoMemory: true,
  onboarded: false,
}
