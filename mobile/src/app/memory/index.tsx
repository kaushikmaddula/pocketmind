import type { Memory, MemoryKind } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { type ComponentRef, useMemo, useRef, useState } from 'react'
import { FlatList, Pressable, RefreshControl, ScrollView, type TextInput, View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys, useBrainSettings, useProjects } from '@/api/queries'
import { Button, Chip, IconButton } from '@/components/button'
import { Icon } from '@/components/icon'
import { confirm, showMenu } from '@/components/menu'
import { Banner, EmptyState, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { kindInfo, MEMORY_KINDS, sortMemories } from '@/features/memory/kinds'
import { getClient, useConnection } from '@/state/connection'
import { radius, useTheme } from '@/theme'

/** Everything the Brain remembers about the owner: by kind, searchable, editable, pinnable. */
export default function MemoryScreen() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const { projectId } = useLocalSearchParams<{ projectId?: string }>()
  const [scope, setScope] = useState(projectId || '*')
  const projects = useProjects()
  const scoped = useConnection((s) => s.me?.features.includes('project_memory'))
  const add = () => router.push({ pathname: '/memory/edit', params: { projectId: scoped && scope !== '*' ? scope : '' } })
  const searchInput = useRef<ComponentRef<typeof TextInput>>(null)
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<MemoryKind | 'all'>('all')
  const memories = useQuery({ queryKey: queryKeys.memories(), queryFn: async () => (await getClient().memories()).memories })
  const settings = useBrainSettings()
  const inScope = useMemo(() => (memories.data ?? []).filter(m => scope === '*' || (m.projectId ?? '') === scope), [memories.data, scope])
  const list = useMemo(() => sortMemories([...inScope], kind, q), [inScope, kind, q])
  const changeScope = (id: string) => { setScope(id); setKind('all') }

  const refresh = () => void qc.invalidateQueries({ queryKey: queryKeys.memories() })
  const togglePin = async (m: Memory) => {
    qc.setQueryData<Memory[]>(queryKeys.memories(), (l) => l?.map((x) => (x.id === m.id ? { ...x, pinned: !m.pinned } : x)))
    try {
      await getClient().updateMemory(m.id, { pinned: !m.pinned })
    } catch (err) {
      toast(errorCopy(err), 'error')
      refresh()
    }
  }
  const remove = (m: Memory) =>
    confirm('Forget this?', `“${m.text.slice(0, 80)}”`, 'Forget', async () => {
      qc.setQueryData<Memory[]>(queryKeys.memories(), (l) => l?.filter((x) => x.id !== m.id))
      await getClient()
        .deleteMemory(m.id)
        .catch((err: unknown) => {
          toast(errorCopy(err), 'error')
          refresh()
        })
    })
  const clearAll = () =>
    confirm('Clear all memory?', 'PocketMind will forget everything it has learned about you. Your profile stays.', 'Clear all', async () => {
      try {
        await getClient().clearMemories()
        qc.setQueryData<Memory[]>(queryKeys.memories(), [])
        toast('Memory cleared')
      } catch (err) {
        toast(errorCopy(err), 'error')
      }
    })

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Memory',
          headerRight: () => <IconButton label="Add memory" icon="plus" onPress={add} />,
        }}
      />
      {memories.data === undefined ? (
        memories.error ? (
          <ErrorState error={memories.error} onRetry={() => void memories.refetch()} />
        ) : (
          <LoadingState label="Loading memory" />
        )
      ) : (
        <FlatList
          data={list}
          keyExtractor={(m) => m.id}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={<RefreshControl refreshing={memories.isRefetching} onRefresh={refresh} tintColor={c.muted} />}
          contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 8 }}
          ListHeaderComponent={
            <View style={{ gap: 12, marginBottom: 8 }}>
              {settings.data && !settings.data.memoryEnabled ? <Banner icon="pause.circle" text="Memory is off — nothing is read or learned. Turn it on in Settings." tone="accent" /> : null}
              {scoped ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  <Chip label="All spaces" selected={scope === '*'} onPress={() => changeScope('*')} />
                  <Chip label="Personal" selected={scope === ''} onPress={() => changeScope('')} />
                  {projects.data?.map((p) => <Chip key={p.id} icon="folder" label={p.name} selected={scope === p.id} onPress={() => changeScope(p.id)} />)}
                </ScrollView>
              ) : null}
              <TextField ref={searchInput} onChangeText={setQ} onSubmitEditing={e => setQ(e.nativeEvent.text)} autoCapitalize="none" spellCheck={false} smartInsertDelete={false} returnKeyType="search" placeholder="Search memory" accessibilityLabel="Search memory" leading={<Icon name="magnifyingglass" size={16} color={c.muted} />} clearButtonMode="while-editing" autoCorrect={false} />
              {inScope.length > 0 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                <Chip label={`All · ${inScope.length}`} selected={kind === 'all'} onPress={() => setKind('all')} />
                {MEMORY_KINDS.map((k) => {
                  const n = inScope.filter((m) => m.kind === k.value).length
                  return n ? <Chip key={k.value} label={`${k.plural} · ${n}`} icon={k.icon} selected={kind === k.value} onPress={() => setKind(k.value)} /> : null
                })}
              </ScrollView> : null}
              {memories.error ? <Banner text={`Couldn't refresh. ${errorCopy(memories.error)}`} actionLabel="Retry" onAction={refresh} /> : null}
            </View>
          }
          ListEmptyComponent={
            q || kind !== 'all' ? (
              <EmptyState icon="magnifyingglass" title="Nothing matches" text="Try another word or kind." action={<Button label="Clear filters" variant="secondary" onPress={() => { searchInput.current?.clear(); setQ(''); setKind('all') }} />} />
            ) : (
              <EmptyState icon="brain" title="Nothing remembered yet" text="As you chat, PocketMind learns facts and preferences. You can also add them yourself." action={<Button label="Add a memory" icon="plus" onPress={add} />} />
            )
          }
          renderItem={({ item }) => {
            const info = kindInfo(item.kind)
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${info.label}${item.pinned ? ', pinned' : ''}: ${item.text}`}
                accessibilityHint="Opens it to edit. Long-press for more."
                accessibilityActions={[{ name: 'pin', label: item.pinned ? 'Unpin' : 'Pin' }, { name: 'delete', label: 'Forget' }]}
                onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'pin' ? void togglePin(item) : remove(item))}
                onPress={() => router.push({ pathname: '/memory/edit', params: { id: item.id } })}
                onLongPress={() =>
                  showMenu([
                    { label: item.pinned ? 'Unpin' : 'Pin', onPress: () => void togglePin(item) },
                    { label: 'Edit', onPress: () => router.push({ pathname: '/memory/edit', params: { id: item.id } }) },
                    { label: 'Forget', destructive: true, onPress: () => remove(item) },
                  ])
                }
                style={({ pressed }) => ({ flexDirection: 'row', gap: 12, padding: 14, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: pressed ? c.surface2 : c.surface })}
              >
                <Icon name={info.icon} size={17} color={c.muted} />
                <View style={{ flex: 1, gap: 4 }}>
                  <AppText>{item.text}</AppText>
                  <AppText variant="small" color="muted">
                    {info.label}
                    {item.projectId ? ' · ' + (projects.data?.find((p) => p.id === item.projectId)?.name ?? 'Project only') : ' · Personal'}
                    {item.useCount ? ` · used ${item.useCount}×` : ''}
                    {item.sourceConversationId ? ' · from a chat' : ''}
                  </AppText>
                </View>
                {item.pinned ? <Icon name="pin.fill" size={14} color={c.accent} /> : null}
              </Pressable>
            )
          }}
          ListFooterComponent={memories.data.length && scope === '*' && !q && kind === 'all' ? <Button label="Clear all memory" variant="danger" style={{ marginTop: 24 }} onPress={clearAll} /> : undefined}
        />
      )}
    </>
  )
}
