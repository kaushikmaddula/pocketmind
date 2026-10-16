import type { UsageSummary } from '@shared/protocol'
import { useQuery } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { queryKeys, useModels } from '@/api/queries'
import { ListGroup, ListRow } from '@/components/list'
import { Screen } from '@/components/screen'
import { Segmented } from '@/components/segmented'
import { QueryBoundary } from '@/components/states'
import { AppText } from '@/components/text'
import { shortModelName } from '@/features/models/picker-bridge'
import { usd } from '@/features/tasks/format'
import { getClient } from '@/state/connection'
import { alpha, radius, useTheme } from '@/theme'

function Meter({ label, value, cap }: { label: string; value: number; cap: number }) {
  const { c } = useTheme()
  const pct = cap > 0 ? Math.min(1, value / cap) : 0
  const color = pct >= 1 ? c.danger : pct >= 0.8 ? '#f5a524' : c.accent
  return (
    <View style={{ flex: 1, padding: 14, gap: 8, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }} accessible accessibilityLabel={`${label}: ${usd(value)} of ${usd(cap)}`}>
      <AppText variant="label" color="muted">
        {label}
      </AppText>
      <AppText variant="title" style={{ fontVariant: ['tabular-nums'] }}>
        {usd(value)}
      </AppText>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: c.surface2, overflow: 'hidden' }}>
        <View style={{ width: `${pct * 100}%`, height: '100%', backgroundColor: color }} />
      </View>
      <AppText variant="small" color="muted">
        of {usd(cap)} cap
      </AppText>
    </View>
  )
}

/** Daily spend as bars; the tallest day sets the scale. Each bar is labelled for VoiceOver. */
function DayChart({ days }: { days: UsageSummary['byDay'] }) {
  const { c } = useTheme()
  const max = Math.max(0.0001, ...days.map((d) => d.usd))
  const total = days.reduce((a, d) => a + d.usd, 0)
  return (
    <View style={{ padding: 14, gap: 10, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <AppText variant="label" color="muted">
          By day
        </AppText>
        <AppText variant="label" color="muted">
          {usd(total)} total · peak {usd(max)}
        </AppText>
      </View>
      <View style={{ height: 120, flexDirection: 'row', alignItems: 'flex-end', gap: days.length > 14 ? 2 : 4 }}>
        {days.map((d) => (
          <View key={d.day} style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }} accessible accessibilityLabel={`${new Date(d.day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}: ${usd(d.usd)}`}>
            <View style={{ height: `${Math.max(2, (d.usd / max) * 100)}%`, borderRadius: 3, backgroundColor: d.usd ? c.accent : alpha(c.muted, 0.3) }} />
          </View>
        ))}
      </View>
      {days.length ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <AppText variant="small" color="muted">
            {new Date(days[0]!.day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
          </AppText>
          <AppText variant="small" color="muted">
            Today
          </AppText>
        </View>
      ) : null}
    </View>
  )
}

/** What PocketMind has cost: today and this month against the caps, by day, model and feature. */
export default function UsageScreen() {
  const [days, setDays] = useState<7 | 30>(30)
  const usage = useQuery({ queryKey: queryKeys.usage(days), queryFn: () => getClient().usage(days) })
  const models = useModels()
  const names = new Map((models.data ?? []).map((m) => [m.id, m.name]))
  return (
    <Screen refreshing={usage.isRefetching} onRefresh={() => void usage.refetch()}>
      <Stack.Screen options={{ title: 'Usage' }} />
      <QueryBoundary query={usage} loadingLabel="Loading usage">
        {(u) => (
          <>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Meter label="Today" value={u.todayUsd} cap={u.budget.dailyUsd} />
              <Meter label="This month" value={u.monthUsd} cap={u.budget.monthlyUsd} />
            </View>
            <Segmented
              label="Period"
              value={String(days) as '7' | '30'}
              onChange={(v) => setDays(Number(v) as 7 | 30)}
              options={[
                { value: '7', label: '7 days' },
                { value: '30', label: '30 days' },
              ]}
            />
            <DayChart days={u.byDay.slice(-days)} />
            <ListGroup title="By model">
              {[...u.byModel].sort((a, b) => b.usd - a.usd).map((m) => (
                <ListRow key={m.model} label={shortModelName(m.model, names)} description={`${m.calls} calls · ${Math.round(m.tokens / 1000)}k tokens`} detail={usd(m.usd)} />
              ))}
            </ListGroup>
            <ListGroup title="By feature">
              {[...u.byFeature].sort((a, b) => b.usd - a.usd).map((f) => (
                <ListRow key={f.feature} label={f.feature.charAt(0).toUpperCase() + f.feature.slice(1)} description={`${f.calls} calls`} detail={usd(f.usd)} />
              ))}
            </ListGroup>
          </>
        )}
      </QueryBoundary>
    </Screen>
  )
}
