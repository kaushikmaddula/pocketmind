import type { Task } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Button, IconButton } from '@/components/button'
import { Icon } from '@/components/icon'
import { prompt, showMenu } from '@/components/menu'
import { Segmented } from '@/components/segmented'
import { Banner, EmptyState, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { ago, isActive, STATUS_LABEL, TASK_ICON, usd } from '@/features/tasks/format'
import { getClient, useConnection } from '@/state/connection'
import { radius, useTheme } from '@/theme'

/** Background work the Brain is doing (research, agents, schedules): watch, open, cancel. */
export default function TasksScreen() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const canResearch = useConnection((s) => s.me?.features.includes('research') === true)
  const [tab, setTab] = useState<'active' | 'done'>('active')
  const tasks = useQuery({
    queryKey: queryKeys.tasks,
    queryFn: async () => (await getClient().tasks()).tasks,
    refetchInterval: (q) => ((q.state.data as Task[] | undefined)?.some(isActive) ? 4000 : 30_000),
  })
  const list = (tasks.data ?? []).filter((t) => (tab === 'active' ? isActive(t) : !isActive(t))).sort((a, b) => b.updatedAt - a.updatedAt)

  const start = () =>
    showMenu(
      [
        { label: 'Quick research', onPress: () => ask('quick') },
        { label: 'Standard research', onPress: () => ask('standard') },
        { label: 'Deep research', onPress: () => ask('deep') },
      ],
      { title: 'New background task', message: 'Search terms go to Exa. Deeper research can take longer and cost more. Results appear in Tasks.' },
    )
  const ask = (depth: 'quick' | 'standard' | 'deep') =>
    prompt('What should it research?', '', async (text) => {
      try {
        const task = await getClient().createTask({ kind: 'research', prompt: text, depth, notify: true })
        await qc.invalidateQueries({ queryKey: queryKeys.tasks })
        router.push({ pathname: '/tasks/[id]', params: { id: task.id } })
      } catch (err) {
        toast(errorCopy(err), 'error')
      }
    }, { actionLabel: 'Start' })

  return (
    <>
      <Stack.Screen options={{ title: 'Tasks', headerRight: canResearch ? () => <IconButton label="New research task" icon="plus" onPress={start} /> : undefined }} />
      {tasks.data === undefined ? (
        tasks.error ? (
          <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
        ) : (
          <LoadingState label="Loading tasks" />
        )
      ) : (
        <FlatList
          data={list}
          keyExtractor={(t) => t.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, gap: 8, paddingBottom: 48 }}
          refreshControl={<RefreshControl refreshing={tasks.isRefetching} onRefresh={() => void tasks.refetch()} tintColor={c.muted} />}
          ListHeaderComponent={
            <View style={{ gap: 12, marginBottom: 8 }}>
              <Segmented
                label="Show"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'active', label: `Running · ${tasks.data.filter(isActive).length}` },
                  { value: 'done', label: 'Finished' },
                ]}
              />
              {tasks.error ? <Banner text={`Couldn't refresh. ${errorCopy(tasks.error)}`} actionLabel="Retry" onAction={() => void tasks.refetch()} /> : null}
            </View>
          }
          ListEmptyComponent={
            tab === 'active' ? (
              <EmptyState
                icon="tray"
                title="Nothing running"
                text={canResearch
                  ? 'Research keeps running when you leave the app. Come back here for the report.'
                  : 'Background work appears here. This Brain does not have Exa research enabled.'}
                action={canResearch ? <Button label="New research task" icon="plus" onPress={start} /> : undefined}
              />
            ) : (
              <EmptyState icon="checkmark.circle" title="No finished tasks yet" />
            )
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.title}. ${STATUS_LABEL[item.status]}. ${ago(item.updatedAt)}`}
              onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: item.id } })}
              style={({ pressed }) => ({ flexDirection: 'row', gap: 12, padding: 14, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: pressed ? c.surface2 : c.surface, alignItems: 'center' })}
            >
              <Icon name={TASK_ICON[item.kind]} size={18} color={c.muted} />
              <View style={{ flex: 1, gap: 3 }}>
                <AppText weight="500" numberOfLines={2}>
                  {item.title}
                </AppText>
                <AppText variant="small" style={{ color: item.status === 'error' ? c.danger : item.status === 'waiting' ? c.accent : c.muted }}>
                  {STATUS_LABEL[item.status]} · {ago(item.updatedAt)}
                  {item.costUsd ? ` · ${usd(item.costUsd)}` : ''}
                  {isActive(item) && item.steps.length ? ` · ${item.steps.length} steps` : ''}
                </AppText>
              </View>
              {item.status === 'running' ? <ActivityIndicator size="small" color={c.muted} /> : <Icon name="chevron.right" size={13} color={c.muted} />}
            </Pressable>
          )}
        />
      )}
    </>
  )
}
