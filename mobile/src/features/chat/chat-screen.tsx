/**
 * The chat: v1 layout (top bar with the model as title, one column of messages, bottom composer),
 * native keyboard tracking, smart autoscroll, streaming turns from the runtime merged over the cached
 * conversation.
 */
import type { Message } from '@shared/protocol'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { router, useNavigation } from 'expo-router'
import { DrawerActions } from 'expo-router/react-navigation'
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, Pressable, Share, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewProps } from 'react-native'
import { KeyboardChatScrollView, KeyboardStickyView } from 'react-native-keyboard-controller'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorCopy } from '@/api/errors'
import { useAssistants, useConversation, useDeleteConversation, useModels, usePatchConversation, useProjects } from '@/api/queries'
import type { UploadFile } from '@/api/transport'
import { IconButton } from '@/components/button'
import { Icon } from '@/components/icon'
import { confirm, prompt, showMenu } from '@/components/menu'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { openModelPicker, shortModelName } from '@/features/models/picker-bridge'
import { getClient } from '@/state/connection'
import { useOnline } from '@/state/network'
import { alpha, useTheme } from '@/theme'
import { AssistantMessage } from './components/assistant-message'
import { Composer, type ComposerHandle } from './components/composer'
import { EmptyChat, SuggestionRow } from './components/empty-chat'
import { UserMessage } from './components/user-message'
import { toChatOptions, useComposer, useComposerOptions } from './composer-store'
import type { MessageActions } from './message-actions'
import { isBusy, isLocalKey, mergeMessages, useChatRuntime } from './runtime'
import { useViewer } from './viewer-store'

const ChatScroll = forwardRef<never, ScrollViewProps & { bottomOffset: number }>(function ChatScroll({ bottomOffset, ...props }, ref) {
  return (
    <KeyboardChatScrollView
      ref={ref}
      {...props}
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      keyboardLiftBehavior="whenAtEnd"
      offset={bottomOffset}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    />
  )
})

export interface ChatScreenProps {
  /** 'new', a local key, or a conversation id */
  id: string
  /** preset for a new chat (from a project or assistant screen) */
  assistantId?: string
  projectId?: string
  onKeyChange(next: string): void
}

export function ChatScreen({ id, assistantId, projectId, onKeyChange }: ChatScreenProps) {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const navigation = useNavigation()
  const online = useOnline()
  const list = useRef<FlatList<Message>>(null)
  const composer = useRef<ComposerHandle | null>(null)
  const atEnd = useRef(true)
  const [showJump, setShowJump] = useState(false)
  const [composerHeight, setComposerHeight] = useState(120)

  const entry = useChatRuntime((s) => s.live[id])
  const alias = useChatRuntime((s) => s.aliases[id])
  const runtime = useChatRuntime.getState
  const isNew = isLocalKey(id)
  const { data, fromCache, query } = useConversation(isNew ? undefined : id)
  const conversation = data?.conversation
  const options = useComposerOptions(id)
  const setOptions = useComposer((s) => s.set)
  const models = useModels()
  const assistants = useAssistants()
  const projects = useProjects()
  const patchConversation = usePatchConversation()
  const deleteConversation = useDeleteConversation()

  const modelNames = useMemo(() => new Map((models.data ?? []).map((m) => [m.id, m.name])), [models.data])
  const messages = useMemo(() => mergeMessages(data?.messages ?? [], entry), [data?.messages, entry])
  const busy = isBusy(entry)
  const assistant = assistants.data?.find((a) => a.id === (conversation?.assistantId ?? options.assistantId))
  const project = projects.data?.find((p) => p.id === (conversation?.projectId ?? options.projectId))

  // a local chat got its real id from the Brain: follow it without remounting
  useEffect(() => {
    if (alias && alias !== id) {
      useComposer.getState().move(id, alias)
      onKeyChange(alias)
    }
  }, [alias, id, onKeyChange])

  // presets for a new chat, and the chat's own defaults once it loads
  useEffect(() => {
    if (id === 'new' && (assistantId || projectId)) setOptions('new', { assistantId, projectId })
  }, [id, assistantId, projectId, setOptions])
  useEffect(() => {
    if (!conversation || useComposer.getState().options[id]) return
    setOptions(id, { model: conversation.model ?? 'auto', effort: conversation.effort ?? 'auto', incognito: !!conversation.incognito, assistantId: conversation.assistantId, projectId: conversation.projectId })
  }, [conversation, id, setOptions])

  const scrollToEnd = useCallback((animated = true) => {
    requestAnimationFrame(() => list.current?.scrollToEnd({ animated }))
  }, [])

  const send = useCallback(
    async (text: string, files: UploadFile[], extra: { editMessageId?: string; regenerateMessageId?: string } = {}) => {
      const opts = useComposer.getState().get(id)
      const key = await runtime().send({ key: isNew ? undefined : id, text, files, options: toChatOptions(opts), ...extra })
      if (key !== id) {
        useComposer.getState().move(id, key)
        onKeyChange(key)
      }
      atEnd.current = true
      scrollToEnd()
    },
    [id, isNew, onKeyChange, runtime, scrollToEnd],
  )

  const lastUser = [...messages].reverse().find((m) => m.role === 'user')
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id

  const actions: MessageActions = useMemo(
    () => ({
      copy: (text) => {
        void Clipboard.setStringAsync(text)
        void Haptics.selectionAsync()
        toast('Copied')
      },
      share: (text) => void Share.share({ message: text }),
      regenerate: (message) => {
        const prevUser = messages.slice(0, messages.findIndex((m) => m.id === message.id)).reverse().find((m) => m.role === 'user')
        if (!prevUser) return
        void send(prevUser.text, [], { regenerateMessageId: message.id })
      },
      editAndResend: (message, text) => void send(text, [], { editMessageId: message.id }),
      branch: async (message) => {
        if (isNew) return
        try {
          const branch = await getClient().branchConversation(id, message.id)
          toast('Branched into a new chat')
          router.navigate({ pathname: '/c/[id]', params: { id: branch.id } })
        } catch (err) {
          toast(errorCopy(err), 'error')
        }
      },
      feedback: (message, rating) => {
        const post = (reason?: string) =>
          getClient()
            .feedback(message.id, { rating, reason })
            .then(() => toast(rating === 1 ? 'Thanks — noted' : 'Thanks — it will learn from this'))
            .catch((err: unknown) => toast(errorCopy(err), 'error'))
        if (rating === 1) return void post()
        showMenu(
          [
            ...['Too long', 'Wrong', 'Too generic', "Didn't follow instructions"].map((r) => ({ label: r, onPress: () => void post(r) })),
            { label: 'Something else…', onPress: () => prompt('What was wrong?', '', (v) => void post(v), { actionLabel: 'Send' }) },
          ],
          { title: 'What was wrong with this answer?' },
        )
      },
      selectText: (message) => {
        useViewer.getState().putText(message.text)
        router.push('/select-text')
      },
      remember: (text) =>
        void getClient()
          .addMemory({ text: text.slice(0, 500) })
          .then(() => toast('Saved to memory', 'success'))
          .catch((err: unknown) => toast(errorCopy(err), 'error')),
      retry: () => void runtime().retry(id),
      discardQueued: () => void runtime().discard(id),
    }),
    [id, isNew, messages, runtime, send],
  )

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent
    const distance = contentSize.height - (contentOffset.y + layoutMeasurement.height)
    atEnd.current = distance < 80
    const jump = distance > 300
    if (jump !== showJump) setShowJump(jump)
  }

  const title = options.council.length ? 'Council' : assistant ? `${assistant.emoji} ${assistant.name}` : shortModelName(options.model, modelNames)
  const subtitle = [assistant && options.model !== 'auto' ? shortModelName(options.model, modelNames) : '', project ? `${project.emoji ?? '📁'} ${project.name}` : '', options.incognito ? 'Incognito' : ''].filter(Boolean).join(' · ')

  const chatMenu = () => {
    const pinned = !!conversation?.pinned
    showMenu(
      [
        ...(conversation
          ? [
              { label: 'Rename', onPress: () => prompt('Rename chat', conversation.title, (t) => void patchConversation(conversation.id, { title: t }).catch((e: unknown) => toast(errorCopy(e), 'error'))) },
              { label: pinned ? 'Unpin' : 'Pin', onPress: () => void patchConversation(conversation.id, { pinned: !pinned }).catch((e: unknown) => toast(errorCopy(e), 'error')) },
              {
                label: 'Chat instructions…',
                onPress: () => prompt('Instructions for this chat', conversation.instructions ?? '', (t) => void patchConversation(conversation.id, { instructions: t }).then(() => toast('Saved')), { message: 'Added on top of your profile and assistant.' }),
              },
              {
                label: 'Move to project…',
                onPress: () =>
                  showMenu(
                    [
                      ...(projects.data ?? []).map((p) => ({ label: `${p.emoji ?? '📁'} ${p.name}${p.id === conversation.projectId ? '  ✓' : ''}`, onPress: () => void patchConversation(conversation.id, { projectId: p.id }) })),
                      ...(conversation.projectId ? [{ label: 'Remove from project', onPress: () => void patchConversation(conversation.id, { projectId: undefined }) }] : []),
                    ],
                    { title: 'Move to project' },
                  ),
              },
              { label: 'Share chat', onPress: () => void Share.share({ message: messages.map((m) => `${m.role === 'user' ? 'Me' : 'PocketMind'}: ${m.text}`).join('\n\n') }) },
            ]
          : []),
        ...(!conversation && !messages.length
          ? [{ label: options.incognito ? 'Turn off incognito' : 'Incognito chat', onPress: () => setOptions(id, { incognito: !options.incognito }) }]
          : []),
        ...(conversation
          ? [
              {
                label: 'Delete chat',
                destructive: true,
                onPress: () =>
                  confirm('Delete this chat?', 'It will be removed from your Brain and this iPhone.', 'Delete', () =>
                    void deleteConversation(conversation.id)
                      .then(() => router.replace('/c/new'))
                      .catch((e: unknown) => toast(errorCopy(e), 'error')),
                  ),
              },
            ]
          : []),
      ],
      { title: conversation?.title },
    )
  }

  const empty = messages.length === 0
  const loading = !isNew && !data && query.isLoading

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {/* top bar */}
      <View style={{ paddingTop: insets.top, backgroundColor: c.bg, zIndex: 2 }}>
        <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 }}>
          <IconButton label="Chats" icon="line.3.horizontal" iconSize={22} onPress={() => navigation.dispatch(DrawerActions.openDrawer())} />
          <View style={{ width: 44 }} />
          <View style={{ flex: 1, alignItems: 'center', minWidth: 0 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Model: ${title}${subtitle ? `, ${subtitle}` : ''}. Change model`}
              onPress={() =>
                openModelPicker({
                  title: 'Model',
                  selected: [options.model],
                  allowAuto: true,
                  onPick: ([m]) => {
                    setOptions(id, { model: m ?? 'auto', council: [] })
                    if (conversation) void patchConversation(conversation.id, { model: m }).catch(() => {})
                  },
                })
              }
              style={({ pressed }) => ({ minHeight: 44, maxWidth: '100%', paddingHorizontal: 10, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? c.surface : 'transparent' })}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: '100%' }}>
                <AppText variant="heading" numberOfLines={1} maxFontSizeMultiplier={1.4} style={{ flexShrink: 1 }}>
                  {title}
                </AppText>
                <Icon name="chevron.down" size={12} color={c.muted} weight="bold" />
              </View>
              {subtitle ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  {options.incognito ? <Icon name="eye.slash" size={11} color={c.muted} /> : null}
                  <AppText variant="small" color="muted" numberOfLines={1} maxFontSizeMultiplier={1.3}>
                    {subtitle}
                  </AppText>
                </View>
              ) : null}
            </Pressable>
          </View>
          <IconButton label="New chat" icon="square.and.pencil" onPress={() => router.navigate({ pathname: '/c/[id]', params: { id: 'new' } })} />
          <IconButton label="Chat options" icon="ellipsis" onPress={chatMenu} />
        </View>
        {fromCache && !online ? (
          <View style={{ flexDirection: 'row', justifyContent: 'center', paddingBottom: 4 }}>
            <AppText variant="small" color="muted">
              Offline — showing saved messages
            </AppText>
          </View>
        ) : null}
      </View>

      {empty && !loading ? (
        <EmptyChat
          incognito={options.incognito}
          assistants={assistants.data ?? []}
          selectedAssistantId={options.assistantId}
          onPickAssistant={(aid) => setOptions(id, { assistantId: aid === options.assistantId ? undefined : aid })}
          bottomInset={composerHeight}
        />
      ) : (
        <FlatList
          ref={list}
          data={messages}
          keyExtractor={(m) => m.id}
          renderScrollComponent={(props) => <ChatScroll {...props} bottomOffset={insets.bottom} />}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: composerHeight + 16, gap: 24 }}
          onScroll={onScroll}
          scrollEventThrottle={32}
          onContentSizeChange={() => {
            if (atEnd.current) list.current?.scrollToEnd({ animated: false })
          }}
          ListHeaderComponent={
            loading ? (
              <View style={{ paddingTop: 40 }}>
                <AppText color="muted" center>
                  Loading…
                </AppText>
              </View>
            ) : query.error && !data ? (
              <View style={{ paddingTop: 40, gap: 8, alignItems: 'center' }}>
                <AppText color="muted" center>
                  {errorCopy(query.error)}
                </AppText>
                <Pressable accessibilityRole="button" onPress={() => void query.refetch()}>
                  <AppText color="accent">Try again</AppText>
                </Pressable>
              </View>
            ) : undefined
          }
          renderItem={({ item }) => {
            if (item.role === 'user') {
              const isLiveUser = entry?.userMessage?.id === item.id
              return (
                <UserMessage
                  message={item}
                  canEdit={!busy && !isNew}
                  queued={isLiveUser && entry?.phase === 'queued'}
                  failed={isLiveUser && entry?.phase === 'failed' && !entry.turn.runId ? entry.error : undefined}
                  actions={actions}
                />
              )
            }
            const isLive = entry?.turn.message.id === item.id
            return (
              <AssistantMessage
                message={item}
                streaming={isLive && !entry!.turn.finished}
                live={isLive ? { approvals: entry!.turn.approvals, deviceActions: entry!.turn.deviceActions, thinkingMs: entry!.turn.firstTextAt ? entry!.turn.firstTextAt - entry!.turn.startedAt : undefined, reconnecting: entry!.phase === 'reconnecting' } : undefined}
                canRegenerate={!busy && item.id === lastAssistantId && !!lastUser}
                modelNames={modelNames}
                actions={actions}
              />
            )
          }}
        />
      )}

      {showJump && !empty ? (
        <Animated.View entering={FadeIn} exiting={FadeOut} style={{ position: 'absolute', alignSelf: 'center', bottom: composerHeight + 12 }}>
          <IconButton
            label="Scroll to latest"
            icon="arrow.down"
            variant="filled"
            onPress={() => {
              atEnd.current = true
              scrollToEnd()
            }}
            style={{ backgroundColor: c.bg, borderWidth: 1, borderColor: c.border, boxShadow: `0 4px 12px ${alpha('#000000', 0.15)}` }}
          />
        </Animated.View>
      ) : null}

      <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom }} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
        <View onLayout={(e) => setComposerHeight(e.nativeEvent.layout.height)} style={{ backgroundColor: c.bg, paddingBottom: insets.bottom }}>
          {empty ? <SuggestionRow onPick={(p) => composer.current?.setText(p)} /> : null}
          <Composer
            convKey={id}
            busy={busy}
            online={online}
            modelNames={modelNames}
            onReady={(h) => (composer.current = h)}
            onSend={(text, files) => void send(text, files)}
            onStop={() => void runtime().stop(id)}
          />
        </View>
      </KeyboardStickyView>
    </View>
  )
}
