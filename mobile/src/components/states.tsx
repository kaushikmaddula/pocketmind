import type { ReactNode } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { errorCopy, toBrainError } from '@/api/errors'
import { alpha, radius, useTheme } from '@/theme'
import { Button } from './button'
import { Icon, type IconName } from './icon'
import { AppText } from './text'

/** Centered empty state: icon, title, one line of help, optional action. */
export function EmptyState({ icon, title, text, action }: { icon: IconName; title: string; text?: string; action?: ReactNode }) {
  const { c } = useTheme()
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, paddingVertical: 48, gap: 10 }}>
      <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={24} color={c.muted} />
      </View>
      <AppText variant="heading" center accessibilityRole="header">
        {title}
      </AppText>
      {text ? (
        <AppText variant="callout" color="muted" center>
          {text}
        </AppText>
      ) : null}
      {action ? <View style={{ marginTop: 6 }}>{action}</View> : null}
    </View>
  )
}

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  const { c } = useTheme()
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: 64, gap: 12 }} accessible accessibilityLabel={label} accessibilityRole="progressbar">
      <ActivityIndicator color={c.muted} />
    </View>
  )
}

/** Full error state for a screen whose first load failed. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = toBrainError(error)
  const offline = e.code === 'network' || e.code === 'offline'
  return (
    <EmptyState
      icon={offline ? 'wifi.slash' : 'exclamationmark.triangle'}
      title={offline ? "Can't reach your Brain" : 'Something went wrong'}
      text={errorCopy(e)}
      action={onRetry ? <Button label="Try again" variant="secondary" icon="arrow.clockwise" onPress={onRetry} /> : undefined}
    />
  )
}

/** Non-blocking banner above content (refresh failed, showing saved data, offline). */
export function Banner({ icon = 'info.circle', text, actionLabel, onAction, tone = 'neutral' }: { icon?: IconName; text: string; actionLabel?: string; onAction?: () => void; tone?: 'neutral' | 'danger' | 'accent' }) {
  const { c } = useTheme()
  const color = tone === 'danger' ? c.danger : tone === 'accent' ? c.accent : c.muted
  return (
    <View
      accessibilityRole="alert"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.md, borderCurve: 'continuous', backgroundColor: tone === 'neutral' ? c.surface : alpha(color, 0.12) }}
    >
      <Icon name={icon} size={16} color={color} />
      <AppText variant="caption" style={{ flex: 1, color: tone === 'neutral' ? c.text : color }} selectable>
        {text}
      </AppText>
      {actionLabel && onAction ? <Button label={actionLabel} size="sm" variant="ghost" onPress={onAction} /> : null}
    </View>
  )
}

/**
 * Four-state wrapper for a query: first load → spinner, failed first load → error with retry,
 * otherwise the content (a refresh error shows as a banner above it).
 */
export function QueryBoundary<T>({
  query,
  children,
  loadingLabel,
}: {
  query: { data: T | undefined; error: unknown; refetch: () => unknown }
  children: (data: T) => ReactNode
  loadingLabel?: string
}) {
  if (query.data === undefined) {
    if (query.error) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />
    return <LoadingState label={loadingLabel} />
  }
  return (
    <>
      {query.error ? <Banner icon="exclamationmark.triangle" text={`Couldn't refresh. ${errorCopy(query.error)}`} actionLabel="Retry" onAction={() => void query.refetch()} /> : null}
      {children(query.data)}
    </>
  )
}
