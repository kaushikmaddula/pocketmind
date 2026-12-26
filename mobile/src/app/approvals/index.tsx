import { useQuery } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { useState } from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Icon } from '@/components/icon'
import { Segmented } from '@/components/segmented'
import { Banner, EmptyState, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { ago } from '@/features/tasks/format'
import { getClient } from '@/state/connection'
import { alpha, radius, useTheme } from '@/theme'

const STATUS: Record<string, string> = { pending: 'Waiting for you', approved: 'Approved', rejected: 'Rejected', expired: 'Expired', done: 'Done', failed: 'Failed' }

/** Everything the Brain wants to do on the owner's accounts, waiting for a yes/no, plus the history. */
export default function ApprovalsScreen() {
  const { c } = useTheme()
  const [tab, setTab] = useState<'pending' | 'history'>('pending')
  const approvals = useQuery({ queryKey: queryKeys.approvals, queryFn: async () => (await getClient().approvals()).approvals, refetchInterval: 15_000 })
  const list = (approvals.data ?? []).filter((a) => (tab === 'pending' ? a.status === 'pending' : a.status !== 'pending')).sort((a, b) => b.createdAt - a.createdAt)
  return (
    <>
      <Stack.Screen options={{ title: 'Approvals' }} />
      {approvals.data === undefined ? (
        approvals.error ? (
          <ErrorState error={approvals.error} onRetry={() => void approvals.refetch()} />
        ) : (
          <LoadingState />
        )
      ) : (
        <FlatList
          data={list}
          keyExtractor={(a) => a.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, gap: 8, paddingBottom: 48 }}
          refreshControl={<RefreshControl refreshing={approvals.isRefetching} onRefresh={() => void approvals.refetch()} tintColor={c.muted} />}
          ListHeaderComponent={
            <View style={{ gap: 12, marginBottom: 8 }}>
              <Segmented
                label="Show"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'pending', label: `Waiting · ${approvals.data.filter((a) => a.status === 'pending').length}` },
                  { value: 'history', label: 'History' },
                ]}
              />
              {approvals.error ? <Banner text={`Couldn't refresh. ${errorCopy(approvals.error)}`} actionLabel="Retry" onAction={() => void approvals.refetch()} /> : null}
            </View>
          }
          ListEmptyComponent={tab === 'pending' ? <EmptyState icon="hand.raised" title="Nothing to approve" text="When PocketMind wants to send, post or change something for you, it asks here first." /> : <EmptyState icon="clock" title="No history yet" />}
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.title}. ${item.tool}. ${STATUS[item.status]}. ${ago(item.createdAt)}`}
              onPress={() => router.push({ pathname: '/approvals/[id]', params: { id: item.id } })}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: pressed ? c.surface2 : c.surface, borderWidth: item.status === 'pending' ? 1 : 0, borderColor: alpha(c.accent, 0.5) })}
            >
              <Icon name={item.status === 'pending' ? 'hand.raised.fill' : item.status === 'rejected' || item.status === 'failed' ? 'xmark.circle' : 'checkmark.circle'} size={18} color={item.status === 'pending' ? c.accent : c.muted} />
              <View style={{ flex: 1, gap: 3 }}>
                <AppText weight="500" numberOfLines={2}>
                  {item.title}
                </AppText>
                <AppText variant="small" color="muted">
                  {item.tool} · {STATUS[item.status]} · {ago(item.createdAt)}
                </AppText>
              </View>
              <Icon name="chevron.right" size={13} color={c.muted} />
            </Pressable>
          )}
        />
      )}
    </>
  )
}
