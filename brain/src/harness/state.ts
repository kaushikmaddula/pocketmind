/** Harness key/value state: profile, style card, interview pointer. Stored in core's Kv under the 'harness' namespace. */
import type { Id, Profile, StyleCard } from '../../../shared/protocol'
import type { Kv } from '../contracts'

export const KV_NAMESPACE = 'harness'

const PROFILE = 'profile'
const STYLE = 'style'
const INTERVIEW = 'interview'

export interface InterviewState {
  conversationId: Id
  startedAt: number
  /** questions asked so far (assistant turns in the interview chat) */
  turns: number
}

type KvSource = { kv(namespace: string): Kv }

const store = (ctx: KvSource) => ctx.kv(KV_NAMESPACE)

export function getProfile(ctx: KvSource): Profile {
  return store(ctx).get<Profile>(PROFILE) ?? { markdown: '', updatedAt: 0, interviewDone: false }
}

export function putProfile(ctx: KvSource, profile: Profile): Profile {
  store(ctx).put(PROFILE, profile)
  return profile
}

export function getStyle(ctx: KvSource): StyleCard {
  return store(ctx).get<StyleCard>(STYLE) ?? { rules: [], examples: [], updatedAt: 0 }
}

export function putStyle(ctx: KvSource, card: StyleCard): StyleCard {
  store(ctx).put(STYLE, card)
  return card
}

export function getInterview(ctx: KvSource): InterviewState | undefined {
  return store(ctx).get<InterviewState>(INTERVIEW)
}

export function putInterview(ctx: KvSource, state: InterviewState): void {
  store(ctx).put(INTERVIEW, state)
}

export function isInterviewConversation(ctx: KvSource, conversationId: Id | undefined): boolean {
  return !!conversationId && getInterview(ctx)?.conversationId === conversationId
}
