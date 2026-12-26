/**
 * Left drawer (v1 HistoryDrawer): search, New chat, the main places, and chats grouped Pinned / Today /
 * Yesterday / … Swipe a chat for Pin / Rename / Delete; long-press for the same menu. Search uses the
 * Brain's meaning + keyword search (/v1/search) with a local title filter as you type.
 */
import type { Approval, Conversation, SearchHit, Task } from '@shared/protocol'
import { useQuery } from '@tanstack/react-query'
import { router, usePathname } from 'expo-router'
import { DrawerActions } from 'expo-router/react-navigation'
import { type ComponentRef, memo, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Keyboard, Pressable, SectionList, TextInput, View } from 'react-native'
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorCopy } from '@/api/errors'
import { queryKeys, useConversations, useDeleteConversation, usePatchConversation } from '@/api/queries'
import { Icon, type IconName } from '@/components/icon'
import { confirm, prompt, showMenu } from '@/components/menu'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { useChatRuntime } from '@/features/chat/runtime'
import { getClient, useConnection } from '@/state/connection'
import { useOnline } from '@/state/network'
import { alpha, radius, useTheme } from '@/theme'
import { searchChats } from './search'
import { groupConversations } from './grouping'

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

function NavRow({ icon, label, badge, onPress }: { icon: IconName; label: string; badge?: number; onPress(): void }) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge} new` : label}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: pressed ? alpha(c.text, 0.08) : 'transparent' })}
    >
      <Icon name={icon} size={19} />
      <AppText style={{ flex: 1 }} numberOfLines={1}>
        {label}
      </AppText>
      {badge ? (
        <View style={{ minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' }}>
          <AppText variant="small" weight="600" style={{ color: c.accentFg }} maxFontSizeMultiplier={1.3}>
            {badge}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  )
}

const ConversationRow = memo(function ConversationRow({ conversation, active, snippet, streaming, onOpen, onMenu, onPin, onDelete }: { conversation: Conversation; active: boolean; snippet?: string; streaming: boolean; onOpen(): void; onMenu(): void; onPin(): void; onDelete(): void }) {
  const { c } = useTheme()
  const ref = useRef<SwipeableMethods>(null)
  const action = (label: string, icon: IconName, color: string, run: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        ref.current?.close()
        run()
      }}
      style={{ width: 72, alignItems: 'center', justifyContent: 'center', backgroundColor: color, gap: 2 }}
    >
      <Icon name={icon} size={18} color="#ffffff" />
      <AppText variant="small" style={{ color: '#ffffff' }} maxFontSizeMultiplier={1.2}>
        {label}
      </AppText>
    </Pressable>
  )
  return (
    <Swipeable
      ref={ref}
      containerStyle={{ marginHorizontal: 8, borderRadius: radius.md, overflow: 'hidden' }}
      childrenContainerStyle={{ backgroundColor: c.surface }}
      friction={2}
      rightThreshold={40}
      overshootRight={false}
      renderRightActions={() => (
        <View style={{ flexDirection: 'row' }}>
          {action(conversation.pinned ? 'Unpin' : 'Pin', conversation.pinned ? 'pin.slash' : 'pin', '#8e8e93', onPin)}
          {action('More', 'ellipsis', '#5a5a5f', onMenu)}
          {action('Delete', 'trash', '#e5484d', onDelete)}
        </View>
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${conversation.title}${conversation.pinned ? ', pinned' : ''}${streaming ? ', replying' : ''}`}
        accessibilityState={{ selected: active }}
        accessibilityHint="Opens the chat. Swipe left or long-press for actions."
        accessibilityActions={[
          { name: 'pin', label: conversation.pinned ? 'Unpin' : 'Pin' },
          { name: 'menu', label: 'Rename or move' },
          { name: 'delete', label: 'Delete' },
        ]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'pin') onPin()
          if (e.nativeEvent.actionName === 'menu') onMenu()
          if (e.nativeEvent.actionName === 'delete') onDelete()
        }}
        onPress={onOpen}
        onLongPress={onMenu}
        style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.md, backgroundColor: active ? c.surface2 : pressed ? alpha(c.text, 0.06) : c.surface, flexDirection: 'row', alignItems: 'center', gap: 8 })}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText numberOfLines={1} style={{ fontSize: 15 }}>
            {conversation.title || 'New chat'}
          </AppText>
          {snippet ? (
            <AppText variant="caption" color="muted" numberOfLines={2}>
              {snippet}
            </AppText>
          ) : null}
        </View>
        {streaming ? <ActivityIndicator size="small" color={c.muted} /> : conversation.incognito ? <Icon name="eye.slash" size={13} color={c.muted} /> : null}
      </Pressable>
    </Swipeable>
  )
})

export function HistoryDrawer({ navigation }: { navigation: { dispatch(action: unknown): void } }) {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const sourceSearch = useConnection((s) => s.me?.features.includes('source_search'))
  const pathname = usePathname()
  const online = useOnline()
  const [query, setQuery] = useState('')
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const [expanded, setExpanded] = useState(false)
  const q = query.trim()
  const lookup = useDebounced(q, 250)
  const { data: conversations, fromCache, query: listQuery } = useConversations()
  const live = useChatRuntime((s) => s.live)
  const patch = usePatchConversation()
  const remove = useDeleteConversation()
  const activeId = pathname.startsWith('/c/') ? pathname.slice(3) : undefined

  const search = useQuery({ queryKey: queryKeys.search(lookup), queryFn: async () => (await getClient().search(lookup)).hits, enabled: q === lookup && q.length >= 2 && online, retry: 1 })
  const searching = q.length >= 2 && online && (lookup !== q || search.isFetching)
  const tasks = useQuery({ queryKey: queryKeys.tasks, queryFn: async () => (await getClient().tasks()).tasks, refetchInterval: 30_000 })
  const approvals = useQuery({ queryKey: queryKeys.approvals, queryFn: async () => (await getClient().approvals()).approvals, refetchInterval: 30_000 })
  const running = (tasks.data ?? []).filter((t: Task) => t.status === 'running' || t.status === 'queued' || t.status === 'waiting').length
  const pending = (approvals.data ?? []).filter((a: Approval) => a.status === 'pending').length

  const close = () => {
    Keyboard.dismiss()
    input.current?.clear()
    setQuery('')
    navigation.dispatch(DrawerActions.closeDrawer())
  }
  const go = (href: Parameters<typeof router.push>[0]) => {
    close()
    router.push(href)
  }
  const openChat = (id: string) => {
    close()
    if (id !== activeId) router.navigate({ pathname: '/c/[id]', params: { id } })
  }

  // local (offline, not-yet-sent) chats show at the top too
  const sections = useMemo(() => {
    const localChats: Conversation[] = Object.values(live)
      .filter((e) => e.key.startsWith('local-'))
      .map((e) => ({ id: e.key, incognito: e.request.options?.incognito, title: e.request.options?.incognito ? 'Memory off' : e.request.text.slice(0, 40) || 'New chat', createdAt: e.turn.startedAt, updatedAt: e.turn.startedAt }))
    const all = [...localChats, ...(conversations ?? [])]
    if (q) {
      const found = searchChats(all, q, q === lookup && q.length >= 2 && online ? search.data ?? [] : [])
      return found.data.length ? [{ key: 'results', label: searching ? 'Searching…' : 'Results', ...found }] : []
    }
    return groupConversations(all).map((g) => ({ key: g.key, label: g.label, data: g.items, snippets: new Map<string, SearchHit>() }))
  }, [conversations, live, q, lookup, online, search.data, searching])

  const menuFor = (cv: Conversation) =>
    showMenu(
      [
        { label: 'Rename', onPress: () => prompt('Rename chat', cv.title, (t) => void patch(cv.id, { title: t }).catch((e: unknown) => toast(errorCopy(e), 'error'))) },
        { label: cv.pinned ? 'Unpin' : 'Pin', onPress: () => void patch(cv.id, { pinned: !cv.pinned }).catch((e: unknown) => toast(errorCopy(e), 'error')) },
        { label: 'Delete', destructive: true, onPress: () => askDelete(cv) },
      ],
      { title: cv.title },
    )
  const askDelete = (cv: Conversation) =>
    confirm('Delete this chat?', `“${cv.title}” will be removed from your Brain and this iPhone.`, 'Delete', () =>
      void remove(cv.id)
        .then(() => {
          if (cv.id === activeId) router.replace({ pathname: '/c/[id]', params: { id: 'new' } })
        })
        .catch((e: unknown) => toast(errorCopy(e), 'error')),
    )

  return (
    <View style={{ flex: 1, backgroundColor: c.surface, paddingTop: insets.top + 8 }}>
      <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: c.surface2 }}>
          <Pressable accessible={false} hitSlop={{ left: 12, right: 6 }} onPress={() => input.current?.focus()} style={{ height: 44, minWidth: 24, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="magnifyingglass" size={18} color={c.muted} />
          </Pressable>
          <TextInput
            ref={input}
            onChangeText={setQuery}
            placeholder="Search chats"
            placeholderTextColor={c.muted}
            accessibilityLabel="Search chats"
            returnKeyType="search"
            autoCorrect={false}
            spellCheck={false}
            autoCapitalize="none"
            smartInsertDelete={false}
            onSubmitEditing={e => setQuery(e.nativeEvent.text)}
            selectionColor={c.accent}
            style={{ flex: 1, height: 44, color: c.text, fontSize: 16 }}
          />
          {query ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10} onPress={() => { input.current?.clear(); setQuery(''); input.current?.focus() }}>
              <Icon name="xmark.circle.fill" size={16} color={c.muted} />
            </Pressable>
          ) : null}
        </View>
      </View>
      <SectionList
        sections={sections}
        automaticallyAdjustKeyboardInsets
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingBottom: 12 }}
        ListHeaderComponent={
          q ? (
            <View style={{ paddingHorizontal: 16 }}>
              {q.length >= 2 && (!online || (q === lookup && search.isError)) ? (
                <AppText variant="caption" color="muted">Showing saved titles only. {!online ? 'You’re offline.' : 'Couldn’t search messages.'}</AppText>
              ) : null}
              {q === lookup && search.isError && online ? <NavRow label="Retry search" icon="arrow.clockwise" onPress={() => void search.refetch()} /> : null}
            </View>
          ) : (
            <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
              <NavRow icon="square.and.pencil" label="New chat" onPress={() => openChat('new')} />
              {sourceSearch ? <NavRow icon="globe" label="Search with Exa" onPress={() => go('/sources')} /> : null}
              <NavRow icon="folder" label="Projects" onPress={() => go('/projects')} />
              <NavRow icon="books.vertical" label="Library" onPress={() => go('/library')} />
              <NavRow icon="brain" label="Memory" onPress={() => go('/memory')} />
              {pending > 0 ? <NavRow icon="hand.raised" label="Approvals" badge={pending} onPress={() => go('/approvals')} /> : null}
              <NavRow icon={expanded ? 'chevron.up' : 'chevron.down'} label={expanded ? 'Show less' : 'More tools'} badge={expanded ? 0 : running} onPress={() => setExpanded(!expanded)} />
              {expanded ? <>
                <NavRow icon="person.2" label="Assistants" onPress={() => go('/assistants')} />
                <NavRow icon="tray" label="Tasks" badge={running} onPress={() => go('/tasks')} />
                {!pending ? <NavRow icon="hand.raised" label="Approvals" onPress={() => go('/approvals')} /> : null}
                <NavRow icon="clock.arrow.circlepath" label="Schedules" onPress={() => go('/schedules')} />
                <NavRow icon="sun.horizon" label="Briefing" onPress={() => go('/briefing')} />
              </> : null}
              {fromCache && !online ? (
                <AppText variant="small" color="muted" style={{ paddingHorizontal: 12, paddingTop: 6 }}>
                  Offline — showing saved chats
                </AppText>
              ) : null}
            </View>
          )
        }
        renderSectionHeader={({ section }) => (
          <AppText variant="label" color="muted" style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 6 }} accessibilityRole="header">
            {section.label}
          </AppText>
        )}
        ItemSeparatorComponent={() => <View style={{ height: 2 }} />}
        renderItem={({ item, section }) => (
          <ConversationRow
            conversation={item}
            active={item.id === activeId}
            snippet={section.snippets.get(item.id)?.snippet}
            streaming={!!live[item.id] && !live[item.id]!.turn.finished && live[item.id]!.phase !== 'queued'}
            onOpen={() => openChat(item.id)}
            onMenu={() => menuFor(item)}
            onPin={() => void patch(item.id, { pinned: !item.pinned }).catch((e: unknown) => toast(errorCopy(e), 'error'))}
            onDelete={() => askDelete(item)}
          />
        )}
        ListEmptyComponent={
          searching || (conversations === undefined && listQuery.isLoading) ? (
            <ActivityIndicator style={{ marginTop: 32 }} color={c.muted} />
          ) : listQuery.error && !conversations ? (
            <View style={{ padding: 24, gap: 8, alignItems: 'center' }}>
              <AppText variant="callout" color="muted" center>
                {errorCopy(listQuery.error)}
              </AppText>
              <Pressable accessibilityRole="button" onPress={() => void listQuery.refetch()}>
                <AppText color="accent">Try again</AppText>
              </Pressable>
            </View>
          ) : q ? (
            <View style={{ padding: 24, alignItems: 'center', gap: 6 }}>
              <Icon name="magnifyingglass" size={22} color={c.muted} />
              <AppText weight="600">No matches</AppText>
              <AppText variant="caption" color="muted" center>
                {q.length < 2 || !online || search.isError ? 'No saved titles match.' : `No chats mention “${q}”.`}
              </AppText>
            </View>
          ) : (
            <View style={{ padding: 24, alignItems: 'center', gap: 6 }}>
              <Icon name="bubble.left.and.bubble.right" size={22} color={c.muted} />
              <AppText weight="600">No chats yet</AppText>
              <AppText variant="caption" color="muted" center>
                Start a new chat and it will show up here.
              </AppText>
            </View>
          )
        }
      />
      <View style={{ borderTopWidth: 1, borderColor: c.border, paddingHorizontal: 8, paddingTop: 6, paddingBottom: insets.bottom + 6 }}>
        <NavRow icon="gearshape" label="Settings" onPress={() => go('/settings')} />
      </View>
    </View>
  )
}
