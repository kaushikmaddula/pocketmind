import type { Approval, DeviceAction, Message } from '@shared/protocol'
import { router } from 'expo-router'
import { readAloud, stopReading, useReading } from '../read-aloud'
import { memo, useState } from 'react'
import { Pressable, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { BrainError, errorCopy } from '@/api/errors'
import { Button, IconButton } from '@/components/button'
import { Icon } from '@/components/icon'
import { showMenu } from '@/components/menu'
import { WaitingDot } from '@/components/motion'
import { AppText } from '@/components/text'
import { Markdown } from '@/features/markdown/markdown'
import { shortModelName } from '@/features/models/picker-bridge'
import { alpha, radius, useTheme } from '@/theme'
import type { MessageActions } from '../message-actions'
import { useExtras } from '../message-extras'
import { ApprovalCard, DeviceActionCard } from './action-cards'
import { ArtifactCard, GeneratedImages } from './attachments-view'
import { Sources } from './sources'
import { StepsTrace } from './steps-trace'
import { ThinkingBlock } from './thinking-block'

export interface AssistantMessageProps {
  message: Message
  /** the reply is still being written */
  streaming: boolean
  /** live-only data from the stream */
  live?: { approvals: Approval[]; deviceActions: DeviceAction[]; thinkingMs?: number; reconnecting?: boolean }
  canRegenerate: boolean
  modelNames: Map<string, string>
  actions: MessageActions
}

export function metaLine(message: Message, modelNames: Map<string, string>): string {
  const parts: string[] = []
  if (message.model) parts.push(shortModelName(message.model, modelNames))
  if (message.usage) {
    const tokens = message.usage.inputTokens + message.usage.outputTokens + (message.usage.reasoningTokens ?? 0)
    parts.push(`${tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : tokens} tokens`)
    if (message.usage.costUsd > 0) parts.push(`$${message.usage.costUsd < 0.01 ? message.usage.costUsd.toFixed(4) : message.usage.costUsd.toFixed(2)}`)
  }
  if (message.status === 'stopped') parts.push('Stopped')
  return parts.join(' · ')
}

export const AssistantMessage = memo(function AssistantMessage({ message, streaming, live, canRegenerate, modelNames, actions }: AssistantMessageProps) {
  const { c } = useTheme()
  const reading = useReading((s) => s.id === message.id)
  const stored = useExtras(message.id)
  const approvals = live?.approvals.length ? live.approvals : stored.approvals
  const deviceActions = live?.deviceActions.length ? live.deviceActions : stored.deviceActions
  const [rated, setRated] = useState<1 | -1 | undefined>(message.feedback?.rating)
  const oldFailure = message.text.startsWith('**Report incomplete.** Exa found') && message.steps?.some(s => s.name === 'writer' && s.status === 'error')
  const text = oldFailure ? '**Sources saved.** The earlier run stopped before it could write the answer.' : message.text
  const research = message.steps?.some(s => s.name === 'writer' || s.name === 'research')
  const retryLabel = research ? 'Retry research' : 'Retry'
  const steps = message.steps ?? []
  const images = message.images ?? []
  const artifacts = message.artifacts ?? []
  const waiting = streaming && !text && !message.reasoning && !images.length && !steps.some((s) => s.kind !== 'route')
  const ready = !streaming
  const thinking = streaming && !!message.reasoning && !text

  const more = () =>
    showMenu([
      ...(text ? [
        { label: reading ? 'Stop reading' : 'Read aloud', onPress: () => void (reading ? stopReading() : readAloud(message.id, text)) },
        { label: 'Quote in reply', onPress: () => actions.reuse(`> ${text.replace(/\n/g, '\n> ')}\n\n`) },
        { label: 'Share', onPress: () => actions.share(text) },
        { label: 'Select text', onPress: () => actions.selectText(message) },
      ] : []),
      ...(actions.canBranch ? [{ label: 'Branch from here', onPress: () => actions.branch(message) }] : []),
      ...(text && actions.canSaveMemory ? [{ label: 'Save to memory…', onPress: () => actions.remember(text) }] : []),
    ])

  const rate = (r: 1 | -1) => {
    setRated(r)
    actions.feedback(message, r)
  }

  return (
    <View accessibilityLabel={streaming ? 'PocketMind is replying' : undefined}>
      {steps.length ? <StepsTrace steps={steps} running={streaming} /> : null}
      {message.reasoning ? <ThinkingBlock text={message.reasoning} thinking={thinking} durationMs={live?.thinkingMs} /> : null}
      {waiting ? <WaitingDot /> : null}
      {text ? <Markdown text={text} streaming={streaming} /> : null}
      {live?.reconnecting ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }} accessibilityLiveRegion="polite">
          <Icon name="arrow.clockwise" size={12} color={c.muted} />
          <AppText variant="caption" color="muted">
            Reconnecting…
          </AppText>
        </View>
      ) : null}
      <GeneratedImages images={images} />
      {artifacts.map((a) => (
        <ArtifactCard key={a.id} artifact={a} conversationId={message.conversationId} />
      ))}
      {approvals.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
      {deviceActions.map((a) => (
        <DeviceActionCard key={a.id} action={a} />
      ))}
      {ready && canRegenerate ? (
        <Button label={retryLabel} variant={oldFailure || message.status === 'error' ? 'primary' : 'secondary'} icon="arrow.clockwise"
          style={{ alignSelf: 'flex-start', marginTop: 10 }} onPress={() => actions.regenerate(message)} />
      ) : null}
      {!streaming && message.citations?.length ? <Sources citations={message.citations} /> : null}

      {message.status === 'error' ? (
        <View style={{ marginTop: 10, padding: 12, gap: 8, borderRadius: radius.md, borderCurve: 'continuous', backgroundColor: alpha(c.danger, 0.1) }} accessibilityRole="alert">
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            <Icon name="exclamationmark.triangle.fill" size={15} color={c.danger} />
            <AppText variant="callout" style={{ flex: 1, color: c.text }} selectable>
              {message.error ? errorCopy(new BrainError(message.error.code, message.error.message)) : 'The reply failed.'}
            </AppText>
          </View>
        </View>
      ) : null}

      {ready && message.status !== 'error' ? (
        <Animated.View entering={FadeIn.duration(200)} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4, marginLeft: -10, minHeight: 40 }}>
          {text ? <IconButton label="Copy" icon="doc.on.doc" size="sm" color={c.muted} onPress={() => actions.copy(text)} /> : null}
          {actions.canLearn ? <IconButton label={rated === 1 ? 'Rated good' : 'Good answer'} icon={rated === 1 ? 'hand.thumbsup.fill' : 'hand.thumbsup'} size="sm" color={rated === 1 ? c.text : c.muted} onPress={() => rate(1)} accessibilityState={{ selected: rated === 1 }} /> : null}
          {actions.canLearn ? <IconButton label={rated === -1 ? 'Rated bad' : 'Bad answer'} icon={rated === -1 ? 'hand.thumbsdown.fill' : 'hand.thumbsdown'} size="sm" color={rated === -1 ? c.text : c.muted} onPress={() => rate(-1)} accessibilityState={{ selected: rated === -1 }} /> : null}
          {text || actions.canBranch ? <IconButton label="More actions" icon="ellipsis" size="sm" color={c.muted} onPress={more} /> : null}
          <AppText variant="small" color="muted" numberOfLines={2} style={{ flex: 1, marginLeft: 6 }} maxFontSizeMultiplier={1.5}>
            {metaLine(message, modelNames)}
          </AppText>
        </Animated.View>
      ) : null}

      {reading ? <Button label="Stop reading" icon="stop.fill" size="sm" variant="secondary" onPress={() => void stopReading()} /> : null}
      {ready && message.memoryNote ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Memory updated: ${message.memoryNote}. Opens Memory`}
          onPress={() => router.push('/memory')}
          style={{ alignSelf: 'flex-start', minHeight: 40, justifyContent: 'center' }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, backgroundColor: c.surface }}>
            <Icon name="sparkles" size={13} color={c.accent} />
            <AppText variant="small" color="muted" weight="500">
              Memory updated
            </AppText>
          </View>
        </Pressable>
      ) : null}
    </View>
  )
})
