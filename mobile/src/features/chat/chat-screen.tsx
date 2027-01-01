import type { Message } from '@shared/protocol'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { router, useIsFocused, useNavigation } from 'expo-router'
import { useDrawerStatus } from 'expo-router/drawer'
import { DrawerActions } from 'expo-router/react-navigation'
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState, FlatList, Keyboard, Pressable, Share, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewProps } from 'react-native'
import { KeyboardChatScrollView, KeyboardStickyView, useKeyboardState } from 'react-native-keyboard-controller'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorCopy } from '@/api/errors'
import { queryClient, queryKeys, useAssistants, useBrainSettings, useConversation, useDeleteConversation, usePatchConversation, useProjects } from '@/api/queries'
import type { UploadFile } from '@/api/transport'
import { IconButton } from '@/components/button'
import { confirm, prompt, showMenu } from '@/components/menu'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { FLASH_LABEL, FLASH_MODEL } from '@/features/models/flash'
import { getClient, useConnection } from '@/state/connection'
import { useLock } from '@/state/lock'
import { useOnline } from '@/state/network'
import { alpha, useTheme } from '@/theme'
import { AssistantMessage } from './components/assistant-message'
import { Composer, type ComposerHandle, type NativeDraft } from './components/composer'
import { EmptyChat, openSourceSearch } from './components/empty-chat'
import { UserMessage } from './components/user-message'
import { chatCapabilities, toChatOptions, useComposer, useComposerOptions } from './composer-store'
import { muteLiveVoice, startLiveReply, useLiveVoice } from './live-voice'
import type { MessageActions } from './message-actions'
import { stopReading } from './read-aloud'
import { isBusy, isLocalKey, mergeMessages, useChatRuntime } from './runtime'
import { useViewer } from './viewer-store'

const modelNames = new Map<string, string>([[FLASH_MODEL, FLASH_LABEL]])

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
  initialDraft?: NativeDraft
  /** preset for a new chat (from a project or assistant screen) */
  assistantId?: string
  projectId?: string
  onKeyChange(next: string): void
}

export function ChatScreen({ id, initialDraft, assistantId, projectId, onKeyChange }: ChatScreenProps) {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const keyboardVisible = useKeyboardState((state) => state.isVisible)
  const navigation = useNavigation()
  const focused = useIsFocused()
  const drawerOpen = useDrawerStatus() === 'open'
  const locked = useLock(s => s.locked)
  const protectedScreen = useLock((s) => s.covered || s.locked)
  const liveVoice = useLiveVoice((s) => s.enabled)
  const narration = useRef<ReturnType<typeof startLiveReply>>(undefined)
  const online = useOnline()
  const list = useRef<FlatList<Message>>(null)
  const composer = useRef<ComposerHandle | null>(null)
  const atEnd = useRef(true)
  const [showJump, setShowJump] = useState(false)
  const [composerHeight, setComposerHeight] = useState(134 + insets.bottom)

  const entry = useChatRuntime((s) => s.live[id])
  const alias = useChatRuntime((s) => s.aliases[id])
  const runtime = useChatRuntime.getState
  const isNew = isLocalKey(id)
  const { data, fromCache, query } = useConversation(isNew ? undefined : id)
  const conversation = data?.conversation
  const options = useComposerOptions(id)
  const setOptions = useComposer((s) => s.set)
  const me = useConnection((s) => s.me)
  const demo = useConnection((s) => s.client?.isMock)
  const capabilities = chatCapabilities(me)
  const { data: settings } = useBrainSettings()
  const searchDefault = settings?.webSearchDefault
  const assistants = useAssistants()
  const projects = useProjects()
  const patchConversation = usePatchConversation()
  const deleteConversation = useDeleteConversation()

  const messages = useMemo(() => mergeMessages(data?.messages ?? [], entry), [data?.messages, entry])
  const busy = isBusy(entry)
  // The app was reopened while the Brain was still answering: there is no live stream, so check until it is done.
  const answeringElsewhere = messages.some((m) => m.status === 'streaming' && m.id !== entry?.turn.message.id)
  const { refetch } = query
  useEffect(() => {
    if (!answeringElsewhere || !focused || !online) return
    const timer = setInterval(() => void refetch(), 3000)
    return () => clearInterval(timer)
  }, [answeringElsewhere, focused, online, refetch])
  const assistant = assistants.data?.find((a) => a.id === (conversation?.assistantId ?? options.assistantId))
  const currentProjectId = conversation ? conversation.projectId : options.projectId
  const project = projects.data?.find((p) => p.id === currentProjectId)
  const memoryOff = !!(conversation?.incognito || options.incognito || entry?.request.options?.incognito)
  const canSaveMemory = !memoryOff && !!conversation && (!currentProjectId || capabilities.projectMemory)
  const voiceVisible = focused && !drawerOpen && !protectedScreen && !memoryOff

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') muteLiveVoice()
    })
    return () => {
      sub.remove()
      muteLiveVoice()
    }
  }, [])
  useEffect(() => {
    if (!voiceVisible) muteLiveVoice()
  }, [voiceVisible])
  useEffect(() => {
    if (!liveVoice || !voiceVisible) {
      narration.current = undefined
      return
    }
    narration.current?.update(entry)
    if (entry?.turn.finished) narration.current = undefined
  }, [entry, liveVoice, voiceVisible])

  // a local chat got its real id from the Brain: follow it without remounting
  useEffect(() => {
    if (alias && alias !== id) {
      useComposer.getState().move(id, alias)
      onKeyChange(alias)
    }
  }, [alias, id, onKeyChange])

  // presets for a new chat, and the chat's own defaults once it loads
  useEffect(() => {
    if (id === 'new') setOptions('new', { assistantId, projectId })
  }, [id, assistantId, projectId, setOptions])
  useEffect(() => {
    if (useComposer.getState().options[id]) return
    if (entry?.request.options?.incognito && !conversation) {
      setOptions(id, { incognito: true })
      return
    }
    if (!conversation) return
    setOptions(id, { effort: conversation.effort ?? 'auto', incognito: !!conversation.incognito, assistantId: conversation.assistantId, projectId: conversation.projectId })
  }, [conversation, id, setOptions, entry?.request.options?.incognito])

  // FlatList estimates the last cell's edge, excluding the composer's bottom padding.
  // The native scroll view also accounts for that padding and the current keyboard inset.
  const scrollToEnd = useCallback((animated = true) => {
    requestAnimationFrame(() => {
      const scroller = list.current?.getScrollResponder()
      if (scroller) scroller.scrollToEnd({ animated })
      else list.current?.scrollToEnd({ animated })
    })
  }, [])

  const send = useCallback(
    async (text: string, files: UploadFile[], extra: { editMessageId?: string; regenerateMessageId?: string } = {}, retryResearch = false) => {
      const opts = useComposer.getState().get(id)
      if (retryResearch && (!capabilities.research || (opts.webSearch ?? searchDefault) === 'off')) {
        toast('Turn on Exa to retry this research.', 'error')
        return
      }
      const turnOptions = toChatOptions({ ...opts, research: retryResearch || opts.research, incognito: memoryOff, projectId: currentProjectId }, searchDefault)
      if (!capabilities.search) turnOptions.webSearch = 'off'
      const speech = startLiveReply(!voiceVisible)
      narration.current = speech
      let key: string
      try {
        key = await runtime().send({ key: isNew ? undefined : id, text, files, options: turnOptions, ...extra })
      } catch (error) {
        speech?.cancel()
        toast(errorCopy(error), 'error')
        return
      }
      if (speech && narration.current === speech) {
        const latest = runtime()
        speech.bind(latest.live[latest.aliases[key] ?? key])
      }
      if (key !== id) {
        useComposer.getState().move(id, key)
        onKeyChange(key)
      }
      atEnd.current = true
      scrollToEnd()
    },
    [id, isNew, onKeyChange, runtime, scrollToEnd, memoryOff, currentProjectId, capabilities.search, capabilities.research, searchDefault, voiceVisible],
  )

  const lastUser = [...messages].reverse().find((m) => m.role === 'user')
  const latestAssistant = [...messages].reverse().find((m) => m.role === 'assistant')
  const canRegenerate = !busy && !answeringElsewhere && !isNew && entry?.phase !== 'queued' && !!lastUser && !!latestAssistant &&
    !latestAssistant.id.startsWith('pending-') && latestAssistant.id === messages.at(-1)?.id &&
    (!latestAssistant.parentId || latestAssistant.parentId === lastUser.id)

  const actions: MessageActions = useMemo(
    () => ({
      copy: (text) => {
        void Clipboard.setStringAsync(text)
          .then(() => {
            void Haptics.selectionAsync()
            toast('Copied')
          })
          .catch(() => toast('Couldn’t copy this text', 'error'))
      },
      share: (text) => void Share.share({ message: text }).catch(() => toast('Couldn’t share this message', 'error')),
      reuse: (text) => composer.current?.append(text),
      canSaveMemory,
      canLearn: !memoryOff,
      canBranch: !!conversation,
      regenerate: (message) => {
        const prevUser = messages.slice(0, messages.findIndex((m) => m.id === message.id)).reverse().find((m) => m.role === 'user')
        if (!prevUser || isBusy(runtime().live[id])) return
        const research = message.steps?.some(step => step.name === 'writer' || step.name === 'research')
        void send(prevUser.text, [], { regenerateMessageId: message.id }, !!research)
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
            .then(() => toast('Feedback saved'))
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
      remember: (text) => {
        if (!canSaveMemory) return
        const normalized = text.replace(/\s+/g, ' ').trim()
        const scope = currentProjectId ? `Only for ${project?.name ?? 'this project'}` : 'Available across chats'
        const client = getClient()
        prompt('Save to memory?', normalized.slice(0, 300), (value) => {
          if (value.length > 300) return toast('Use 300 characters or fewer', 'error')
          if (useConnection.getState().client !== client) return
          void client.addMemory({ text: value, projectId: currentProjectId }).then(() => {
            void queryClient.invalidateQueries({ queryKey: queryKeys.memories() })
            toast('Saved to memory', 'success')
          }).catch((err: unknown) => toast(errorCopy(err), 'error'))
        }, { message: normalized.length > 300 ? `${scope}. Review the first 300 characters or write a shorter note.` : `${scope}. Edit before saving.` })
      },
      retry: () => void runtime().retry(id),
      discardQueued: () => void runtime().discard(id),
    }),
    [id, isNew, messages, runtime, send, canSaveMemory, memoryOff, conversation, currentProjectId, project?.name],
  )

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement, contentInset } = e.nativeEvent
    const distance = contentSize.height + (contentInset?.bottom ?? 0) - (contentOffset.y + layoutMeasurement.height)
    atEnd.current = distance < 80
    const jump = distance > 300
    if (jump !== showJump) setShowJump(jump)
  }

  const subtitle = [liveVoice && !memoryOff ? 'Live voice' : '', assistant?.name, project?.name, memoryOff ? 'Memory off' : '', demo ? 'Demo' : ''].filter(Boolean).join(' · ')
  const chooseAssistant = () => showMenu([
    { label: 'No assistant', onPress: () => setOptions(id, { assistantId: undefined }) },
    ...(assistants.data ?? []).map((a) => ({
      label: a.name + (a.id === options.assistantId ? '  ✓' : ''),
      onPress: () => setOptions(id, { assistantId: a.id }),
    })),
  ], { title: 'Choose an assistant' })

  const canToggle = id === 'new' && !messages.length && !busy
  const toggleMemory = () => {
    if (!memoryOff) muteLiveVoice()
    void Haptics.selectionAsync()
    setOptions(id, { incognito: !memoryOff, webSearch: options.webSearch === 'off' ? 'off' : undefined, research: false })
  }
  const moveToProject = (next: string) => {
    if (!conversation) return
    void patchConversation(conversation.id, { projectId: next })
      .then((updated) => setOptions(id, { projectId: updated.projectId }))
      .catch((err: unknown) => toast(errorCopy(err), 'error'))
  }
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
                onPress: () => prompt('Instructions for this chat', conversation.instructions ?? '', (t) => void patchConversation(conversation.id, { instructions: t }).then(() => toast('Saved')).catch((e: unknown) => toast(errorCopy(e), 'error')), { message: 'Added on top of your profile and assistant.' }),
              },
              {
                label: 'Move to project…',
                onPress: () =>
                  showMenu(
                    [
                      { label: 'New project…', onPress: () => prompt('Create and move chat', '', async (name) => {
                        try {
                          const created = await getClient().createProject({ name, emoji: '📁' })
                          void queryClient.invalidateQueries({ queryKey: queryKeys.projects })
                          moveToProject(created.id)
                        } catch (e) {
                          toast(errorCopy(e), 'error')
                        }
                      }, { actionLabel: 'Create', placeholder: 'Project name' }) },
                      ...(projects.data ?? []).map((p) => ({ label: `${p.emoji ?? '📁'} ${p.name}${p.id === conversation.projectId ? '  ✓' : ''}`, onPress: () => moveToProject(p.id) })),
                      ...(conversation.projectId ? [{ label: 'Remove from project', onPress: () => moveToProject('') }] : []),
                    ],
                    { title: 'Move to project' },
                  ),
              },
              { label: 'Share chat', onPress: () => void Share.share({ message: messages.map((m) => `${m.role === 'user' ? 'Me' : 'PocketMind'}: ${m.text}`).join('\n\n') }) },
            ]
          : []),
        ...(canToggle ? [{ label: memoryOff ? 'Use default memory settings' : 'Turn off memory for this chat', onPress: toggleMemory }] : []),
        { label: 'Review memories', onPress: () => router.push('/memory') },
        { label: 'Tasks', onPress: () => router.push('/tasks') },
        { label: 'Usage and spending', onPress: () => router.push('/settings/usage') },
        { label: 'Settings', onPress: () => router.push('/settings') },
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
        <View style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 }}>
          <IconButton
            label="Open chat history"
            icon="sidebar.left"
            iconSize={22}
            onPress={() => {
              muteLiveVoice()
              Keyboard.dismiss()
              navigation.dispatch(DrawerActions.openDrawer())
            }}
          />
          <View style={{ flex: 1, minWidth: 0, paddingLeft: 6, paddingVertical: 5 }}>
            <AppText variant="heading" numberOfLines={1} maxFontSizeMultiplier={1.35} adjustsFontSizeToFit minimumFontScale={0.78}>
              {FLASH_LABEL}
            </AppText>
            {subtitle ? <AppText variant="small" color="muted" numberOfLines={1} maxFontSizeMultiplier={1.4}>{subtitle}</AppText> : null}
          </View>
          {!memoryOff ? (
            <IconButton
              label={liveVoice ? 'Mute live voice' : 'Turn on live voice'}
              icon={liveVoice ? 'speaker.wave.2.fill' : 'speaker.slash'}
              color={liveVoice ? c.accent : c.text}
              accessibilityState={{ selected: liveVoice }}
              accessibilityHint="Read new replies aloud, one sentence at a time."
              onPress={useLiveVoice.getState().toggle}
            />
          ) : null}
          <IconButton label="Search web sources" icon="magnifyingglass" onPress={openSourceSearch} />
          {canToggle ? (
            <IconButton
              label={memoryOff ? 'Use default memory settings' : 'Turn off memory for this chat'}
              icon={memoryOff ? 'eye.slash.fill' : 'eye.slash'}
              color={memoryOff ? c.accent : c.text}
              accessibilityState={{ selected: memoryOff }}
              onPress={toggleMemory}
            />
          ) : (
            <IconButton label="New chat" icon="square.and.pencil" onPress={() => router.navigate({ pathname: '/c/[id]', params: { id: 'new' } })} />
          )}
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

      {empty && !loading && id === 'new' ? (
        <EmptyChat
          incognito={memoryOff}
          keyboardVisible={keyboardVisible}
          onResearch={capabilities.research ? () => composer.current?.research() : undefined}
          onAttach={() => composer.current?.attach()}
          onAssistant={assistants.data?.length ? chooseAssistant : undefined}
          bottomInset={composerHeight}
        />
      ) : (
        <FlatList
          ref={list}
          data={messages}
          keyExtractor={(m) => m.id}
          renderScrollComponent={(props) => <ChatScroll {...props} bottomOffset={insets.bottom} />}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: composerHeight + 16, gap: 24 }}
          scrollIndicatorInsets={{ bottom: composerHeight }}
          onScroll={onScroll}
          scrollEventThrottle={32}
          onContentSizeChange={() => {
            if (atEnd.current) scrollToEnd(false)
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
                  canEdit={!busy && !isNew && entry?.phase !== 'queued' && !item.attachments?.length}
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
                streaming={isLive ? !entry!.turn.finished : item.status === 'streaming' && online}
                live={isLive ? { approvals: entry!.turn.approvals, deviceActions: entry!.turn.deviceActions, thinkingMs: entry!.turn.firstTextAt ? entry!.turn.firstTextAt - entry!.turn.startedAt : undefined, reconnecting: entry!.phase === 'reconnecting' } : undefined}
                canRegenerate={canRegenerate && item.id === latestAssistant?.id}
                modelNames={modelNames}
                actions={actions}
              />
            )
          }}
        />
      )}

      {showJump && !empty ? (
        <KeyboardStickyView offset={{ opened: insets.bottom }} style={{ position: 'absolute', alignSelf: 'center', bottom: composerHeight + 10 }}>
          <Animated.View entering={FadeIn} exiting={FadeOut}>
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
        </KeyboardStickyView>
      ) : null}

      <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom }} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
        <View onLayout={(e) => setComposerHeight(e.nativeEvent.layout.height)} style={{ backgroundColor: c.bg, paddingBottom: insets.bottom }}>
          <Composer
            micVisible={focused && !drawerOpen && !locked}
            initialDraft={initialDraft}
            blocked={entry?.phase === 'queued' ? 'Send or delete your queued message first.' : !isNew && !conversation && !entry ? 'Waiting for this chat to load…' : undefined}
            convKey={id}
            busy={busy}
            online={online}
            searchDefault={searchDefault}
            keyboardVisible={keyboardVisible}
            onReady={(h) => (composer.current = h)}
            onSend={(text, files) => void send(text, files)}
            memoryOff={memoryOff}
            onRetry={canRegenerate && latestAssistant ? () => actions.regenerate(latestAssistant) : undefined}
            onStop={() => {
              void stopReading()
              void runtime().stop(id)
            }}
          />
        </View>
      </KeyboardStickyView>
    </View>
  )
}
