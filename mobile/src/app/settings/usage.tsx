import type { UsageSummary } from '@shared/protocol'
import { useQuery } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { queryKeys, useModels } from '@/api/queries'
import { IconButton } from '@/components/button'
import { ListGroup } from '@/components/list'
import { Screen } from '@/components/screen'
import { Segmented } from '@/components/segmented'
import { QueryBoundary } from '@/components/states'
import { AppText } from '@/components/text'
import { calendarDays, dayLabel, fraction, type UsageDay, type UsageMetric } from '@/features/chat/usage'
import { shortModelName } from '@/features/models/picker-bridge'
import { usd } from '@/features/tasks/format'
import { getClient, useConnection } from '@/state/connection'
import { alpha, radius, useTheme } from '@/theme'

function Meter({ label, value, cap }: { label: string; value: number; cap: number }) {
  const { c } = useTheme()
  const pct = fraction(value, cap)
  const reached = value >= cap
  const color = reached ? c.danger : pct >= 0.8 ? '#f5a524' : c.accent
  return (
    <View style={{ flex: 1, padding: 14, gap: 8, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }} accessible accessibilityLabel={`${label}, ${usd(value)} of ${usd(cap)}. ${reached ? 'Limit reached' : usd(cap - value) + ' left'}`}>
      <AppText variant="label" color="muted">{label}</AppText>
      <AppText variant="title" adjustsFontSizeToFit numberOfLines={1} style={{ fontVariant: ['tabular-nums'] }}>{usd(value)}</AppText>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: c.surface2, overflow: 'hidden' }}>
        <View style={{ width: `${pct * 100}%`, height: '100%', backgroundColor: color }} />
      </View>
      <AppText variant="small" color={reached ? 'danger' : 'muted'}>{reached ? 'Limit reached' : `${usd(cap - value)} left`} · {usd(cap)} cap</AppText>
    </View>
  )
}

function display(metric: UsageMetric, n: number) {
  return metric === 'usd' ? usd(n) : `${n.toLocaleString()} tokens`
}

function DayChart({ days, metric }: { days: UsageDay[]; metric: UsageMetric }) {
  const { c } = useTheme()
  const [selected, setSelected] = useState<number>()
  const max = Math.max(0, ...days.map((d) => d[metric]))
  const total = days.reduce((a, d) => a + d[metric], 0)
  const day = selected === undefined ? undefined : days[selected]
  return (
    <View style={{ padding: 16, gap: 12, borderRadius: radius.xl, borderCurve: 'continuous', backgroundColor: c.surface }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1, gap: 3 }} accessibilityLiveRegion="polite">
          <AppText variant="label" color="muted">{day ? dayLabel(day.day) : `Last ${days.length} days`}</AppText>
          <AppText variant="title" style={{ fontVariant: ['tabular-nums'] }}>{display(metric, day?.[metric] ?? total)}</AppText>
        </View>
        <IconButton label="Previous day" disabled={!days.length} icon="chevron.left" iconSize={17} onPress={() => setSelected(selected === 0 ? undefined : (selected ?? days.length) - 1)} />
        <IconButton label="Next day" disabled={!days.length} icon="chevron.right" iconSize={17} onPress={() => setSelected(selected === days.length - 1 ? undefined : (selected ?? -1) + 1)} />
      </View>
      <View style={{ height: 128, flexDirection: 'row', alignItems: 'flex-end' }}>
        {days.map((d, i) => (
          <Pressable
            key={d.day}
            accessibilityRole="button" accessibilityLabel={`${dayLabel(d.day)}, ${display(metric, d[metric])}`}
            accessibilityState={{ selected: selected === i }}
            onPress={() => setSelected(selected === i ? undefined : i)}
            style={{ flex: 1, height: '100%', justifyContent: 'flex-end', paddingHorizontal: days.length > 14 ? 1 : 3 }}
          >
            <View style={{
              height: `${fraction(d[metric], max) * 100}%`, minHeight: 2, borderRadius: 4,
              backgroundColor: d[metric] === 0 ? alpha(c.muted, 0.3) : selected === undefined || selected === i ? c.accent : alpha(c.accent, 0.28),
            }} />
          </Pressable>
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <AppText variant="small" color="muted">{dayLabel(days[0]!.day)}</AppText>
        <AppText variant="small" color="muted">{dayLabel(days[days.length - 1]!.day)}</AppText>
      </View>
      {day ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Show period total" onPress={() => setSelected(undefined)}
          style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
          <AppText variant="callout" color="accent" weight="500">Show period total</AppText>
        </Pressable>
      ) : (
        <AppText variant="caption" color="muted">Daily average {display(metric, metric === 'tokens' ? Math.round(total / days.length) : total / days.length)} · Peak {display(metric, max)}</AppText>
      )}
    </View>
  )
}

function Breakdown({ title, rows, metric }: {
  title: string
  rows: { id: string; label: string; calls: number; value: number }[]
  metric: UsageMetric
}) {
  const { c } = useTheme()
  const total = rows.reduce((sum, r) => sum + r.value, 0)
  if (!rows.length) return null
  return (
    <ListGroup title={title}>
      {[...rows].sort((a, b) => b.value - a.value).map((r) => {
        const pct = fraction(r.value, total) * 100
        const share = total > 0 ? ` · ${pct < 1 && pct > 0 ? '<1' : Math.round(pct)}%` : ''
        return (
          <View key={r.id} accessible accessibilityLabel={`${r.label}, ${display(metric, r.value)}${share}, ${r.calls} calls`}
            style={{ paddingVertical: 13, paddingHorizontal: 16, gap: 8 }}>
            <View style={{ flexDirection: 'row', gap: 6, alignItems: 'baseline', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              <AppText weight="500" style={{ flexShrink: 1 }}>{r.label}</AppText>
              <AppText variant="callout" style={{ fontVariant: ['tabular-nums'] }}>{display(metric, r.value)}</AppText>
            </View>
            <View style={{ height: 5, borderRadius: 3, backgroundColor: c.surface2, overflow: 'hidden' }}>
              <View style={{ height: '100%', width: `${pct}%`, backgroundColor: c.accent }} />
            </View>
            <AppText variant="caption" color="muted">{r.calls.toLocaleString()} {r.calls === 1 ? 'call' : 'calls'}{share}</AppText>
          </View>
        )
      })}
    </ListGroup>
  )
}

function Trends({ usage, count, now, names, metric, setMetric }: { metric: UsageMetric; setMetric: (value: UsageMetric) => void; usage: UsageSummary; count: 7 | 30; now: number; names: Map<string, string> }) {
  const timezone = useConnection((s) => s.me?.timezone)
  const demo = useConnection((s) => s.client?.isMock)
  const days = calendarDays(usage.byDay, count, timezone, now)
  return (
    <>
      {demo ? <AppText variant="callout" color="accent">Demo data · These figures are examples.</AppText> : null}
      <Segmented label="Chart metric" value={metric} onChange={setMetric} options={[{ value: 'usd', label: 'Spend' }, { value: 'tokens', label: 'Tokens' }]} />
      {usage.byDay.length ? (
        <>
          <DayChart key={count} days={days} metric={metric} />
          <Breakdown title={`By model · ${count} days`} metric={metric} rows={usage.byModel.map((m) => ({ id: m.model, label: shortModelName(m.model, names), value: m[metric], calls: m.calls }))} />
          <Breakdown title={`Spend by feature · ${count} days`} metric="usd" rows={usage.byFeature.map((f) => ({ id: f.feature, label: f.feature.charAt(0).toUpperCase() + f.feature.slice(1).replace(/_/g, ' '), value: f.usd, calls: f.calls }))} />
          <AppText variant="caption" color="muted">Tokens include model input and output. Spending includes model and Exa charges recorded by your Brain{timezone ? ` in ${timezone}` : ''}.</AppText>
        </>
      ) : <AppText color="muted" center>No model calls in the last {count} days.</AppText>}
    </>
  )
}

export default function UsageScreen() {
  // The query boundary unmounts while a new range loads. Keep the metric across that transition.
  const [metric, setMetric] = useState<UsageMetric>('usd')
  const [days, setDays] = useState<7 | 30>(7)
  const usage = useQuery({ queryKey: queryKeys.usage(days), queryFn: () => getClient().usage(days) })
  const models = useModels()
  const names = new Map((models.data ?? []).map((m) => [m.id, m.name]))
  return (
    <Screen refreshing={usage.isRefetching} onRefresh={() => void usage.refetch()}>
      <Stack.Screen options={{ title: 'Usage', headerRight: () => <IconButton label="Edit budget" icon="slider.horizontal.3" onPress={() => router.push('/settings/budget')} /> }} />
      <QueryBoundary query={usage} loadingLabel="Loading usage">
        {(u) => (
          <>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Meter label="Today" value={u.todayUsd} cap={u.budget.dailyUsd} />
              <Meter label="This month" value={u.monthUsd} cap={u.budget.monthlyUsd} />
            </View>
            <Segmented label="Period" value={String(days) as '7' | '30'} onChange={(v) => setDays(Number(v) as 7 | 30)} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} />
            <Trends metric={metric} setMetric={setMetric} usage={u} count={days} now={usage.dataUpdatedAt} names={names} />
          </>
        )}
      </QueryBoundary>
    </Screen>
  )
}
