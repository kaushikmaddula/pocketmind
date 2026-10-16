import type { Schedule } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { FlatList, Pressable, RefreshControl, Switch, View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Button, IconButton } from '@/components/button'
import { Icon } from '@/components/icon'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { describeCron } from '@/features/schedules/cron'
import { SCHEDULE_KIND } from '@/features/schedules/kinds'
import { ago } from '@/features/tasks/format'
import { getClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

function nextLabel(ts: number | undefined): string | undefined {
  if (!ts) return undefined
  const mins = Math.round((ts - Date.now()) / 60_000)
  if (mins < 1) return 'next: now'
  if (mins < 60) return `next in ${mins} min`
  if (mins < 24 * 60) return `next in ${Math.round(mins / 60)} h`
  return `next ${new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
}

/** Recurring jobs: prompts, watchers, briefings and reviews, in the owner's timezone. */
export default function SchedulesScreen() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const schedules = useQuery({ queryKey: queryKeys.schedules, queryFn: async () => (await getClient().schedules()).schedules })
  const toggle = async (s: Schedule, enabled: boolean) => {
    qc.setQueryData<Schedule[]>(queryKeys.schedules, (l) => l?.map((x) => (x.id === s.id ? { ...x, enabled } : x)))
    try {
      await getClient().updateSchedule(s.id, { enabled })
    } catch (err) {
      toast(errorCopy(err), 'error')
      void schedules.refetch()
    }
  }
  const open = (id: string) => router.push({ pathname: '/schedules/[id]', params: { id } })
  return (
    <>
      <Stack.Screen options={{ title: 'Schedules', headerRight: () => <IconButton label="New schedule" icon="plus" onPress={() => open('new')} /> }} />
      {schedules.data === undefined ? (
        schedules.error ? (
          <ErrorState error={schedules.error} onRetry={() => void schedules.refetch()} />
        ) : (
          <LoadingState />
        )
      ) : (
        <FlatList
          data={schedules.data}
          keyExtractor={(s) => s.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, gap: 8, paddingBottom: 48 }}
          refreshControl={<RefreshControl refreshing={schedules.isRefetching} onRefresh={() => void schedules.refetch()} tintColor={c.muted} />}
          ListEmptyComponent={<EmptyState icon="clock.arrow.circlepath" title="No schedules" text="Run a prompt every morning, watch a price, or get a weekly review." action={<Button label="New schedule" icon="plus" onPress={() => open('new')} />} />}
          renderItem={({ item }) => {
            const k = SCHEDULE_KIND[item.kind]
            return (
              <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.title}. ${k.label}. ${describeCron(item.cron)}. ${item.enabled ? 'On' : 'Off'}`}
                  onPress={() => open(item.id)}
                  style={({ pressed }) => ({ flex: 1, flexDirection: 'row', gap: 12, padding: 14, opacity: pressed ? 0.7 : 1 })}
                >
                  <Icon name={k.icon} size={18} color={item.enabled ? c.text : c.muted} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <AppText weight="500" style={{ color: item.enabled ? c.text : c.muted }}>
                      {item.title}
                    </AppText>
                    <AppText variant="caption" color="muted">
                      {describeCron(item.cron)}
                      {item.enabled && nextLabel(item.nextRunAt) ? ` · ${nextLabel(item.nextRunAt)}` : ''}
                    </AppText>
                    {item.lastResult ? (
                      <AppText variant="small" color="muted" numberOfLines={2}>
                        Last{item.lastRunAt ? ` (${ago(item.lastRunAt)})` : ''}: {item.lastResult}
                      </AppText>
                    ) : null}
                  </View>
                </Pressable>
                <Switch value={item.enabled} onValueChange={(v) => void toggle(item, v)} trackColor={{ true: c.success }} accessibilityLabel={`${item.title} on`} style={{ marginRight: 14 }} />
              </View>
            )
          }}
        />
      )}
    </>
  )
}
