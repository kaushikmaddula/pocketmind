import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Redirect, useLocation } from 'wouter'
import { useLiveQuery } from 'dexie-react-hooks'
import { Screen, toast } from '@/components/ui'
import { getAssistant } from '@/lib/assistants'
import { useModels } from '@/lib/catalog'
import { db, messagesFor } from '@/lib/db'
import { contextMeter, outputCapFor, peekMemoryPrompt, warmAtStartup, warmProvider } from '@/lib/engine'
import { rememberFromMessage } from '@/lib/memory'
import { useSettings } from '@/lib/settings'
import type { Assistant, Attachment, Message, ModelInfo, ReasoningEffort } from '@/lib/types'
import { AssistantPicker } from '@/features/assistants/AssistantPicker'
import { HistoryDrawer } from '@/features/history/HistoryDrawer'
import { ModelPickerSheet } from '@/features/models/ModelPickerSheet'
import { continueReply, editAndResend, hasActiveRun, regenerate, sendMessage, stopReply } from './chatController'
import { adoptNewChat, useIsStreaming } from './chatStore'
import { ChatSettingsSheet, type ChatPrefs } from './components/ChatSettingsSheet'
import { ChatTopBar } from './components/ChatTopBar'
import { Composer, type ComposerHandle } from './components/Composer'
import { EmptyState, SuggestionRow } from './components/EmptyState'
import { ImageViewer } from './components/ImageViewer'
import { MessageList } from './components/MessageList'
import { ScrollToBottomButton } from './components/ScrollToBottomButton'
import { SetupCard, type SetupIssue } from './components/SetupCard'
import { useChatScroll } from './hooks/useChatScroll'
import { useKeyboardOpen } from '@/lib/viewport'
import { useOnline } from './hooks/useOnline'
import type { MessageActions, ViewerImage } from './messageActions'
import { chatTotals } from './messageUtils'
import { effortOptions, pickDefaultModelKey, providerName, providerOfKey, shortModelName } from './modelSelection'

export interface ChatScreenProps {
  /** undefined = new chat (route "/"); the conversation row is created on first send */
  conversationId?: string
}

const NO_MESSAGES: Message[] = []
const NEW_CHAT_PREFS: ChatPrefs = { memoryEnabled: true }

export function ChatScreen({ conversationId }: ChatScreenProps) {
  const [, navigate] = useLocation()
  const settings = useSettings()
  const { models, loading: modelsLoading } = useModels()
  // Tagged with its id: this screen stays mounted when its new chat is created, and a stale `null` would redirect.
  const loaded = useLiveQuery(
    async () => ({ id: conversationId, row: conversationId ? ((await db.conversations.get(conversationId)) ?? null) : null }),
    [conversationId],
  )
  /** undefined = loading, null = new chat / not found */
  const conversation = loaded && loaded.id === conversationId ? loaded.row : undefined
  const messages = useLiveQuery(
    () => (conversationId ? messagesFor(conversationId) : Promise.resolve(NO_MESSAGES)),
    [conversationId],
  )

  const [newChatPrefs, setNewChatPrefs] = useState<ChatPrefs>(NEW_CHAT_PREFS)
  const [pickedKey, setPickedKey] = useState<string>()
  const [pendingAssistantId, setPendingAssistantId] = useState<string>()
  /** pickedKey was set by an assistant (so picking another one may reset it) */
  const [modelFromAssistant, setModelFromAssistant] = useState(false)
  /** chat created by this screen's first send */
  const [createdId, setCreatedId] = useState<string>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [viewerImage, setViewerImage] = useState<ViewerImage | null>(null)
  /** messages newer than this are new this visit (they animate in; history doesn't) */
  const [openedAt] = useState(() => Date.now())

  const online = useOnline()
  const keyboardOpen = useKeyboardOpen()
  const streaming = useIsStreaming(conversationId)
  const scrollRef = useRef<HTMLElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const spacerRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<ComposerHandle>(null)
  const { showScrollButton, scroller } = useChatScroll(scrollRef, contentRef, spacerRef, messages)

  /** new chat, or the one it just created while its row is still loading: keep showing the pre-send choices */
  const pending = !conversationId || (conversationId === createdId && conversation === undefined)
  const loadingChat = !!conversationId && conversation === undefined && !pending

  const modelMap = useMemo(() => new Map(models.map((m) => [m.key, m])), [models])
  const modelKey = pending ? (pickedKey ?? (settings ? pickDefaultModelKey(settings, models) : undefined)) : conversation?.modelKey
  const model = modelKey ? modelMap.get(modelKey) : undefined
  const provider = model?.provider ?? providerOfKey(modelKey)
  const hasKey = !!(provider && settings?.keys[provider])
  const modelName = modelKey ? shortModelName(model, modelKey) : modelsLoading ? 'Loading…' : 'Choose a model'

  let issue: SetupIssue | null = null
  if (settings && !loadingChat) {
    if (modelKey && !hasKey) issue = { kind: 'missing-key', providerName: providerName(provider), modelName }
    else if (!model) issue = modelsLoading ? { kind: 'loading' } : models.length === 0 ? { kind: 'no-models' } : { kind: 'model-gone', modelName }
  }
  const canChat = !!model && hasKey && !issue

  const prefs: ChatPrefs = conversation
    ? {
        systemPrompt: conversation.systemPrompt,
        reasoningEffort: conversation.reasoningEffort,
        memoryEnabled: conversation.memoryEnabled,
        webSearch: conversation.webSearch,
      }
    : newChatPrefs
  const canRemember = !!settings?.memoryEnabled && !loadingChat && prefs.memoryEnabled

  const assistantId = pending ? pendingAssistantId : conversation?.assistantId
  const assistantRow = useLiveQuery(() => (assistantId ? getAssistant(assistantId) : undefined), [assistantId])
  const assistant = assistantRow && assistantRow.id === assistantId ? assistantRow : undefined
  const subtitle = [assistant && `${assistant.emoji} ${assistant.name}`, provider && providerName(provider)].filter(Boolean).join(' · ')

  const list = messages ?? NO_MESSAGES
  const kindsKey = useMemo(() => {
    const kinds = new Set<Attachment['kind']>()
    for (const m of list) for (const a of m.attachments ?? []) kinds.add(a.kind)
    return [...kinds].join(',')
  }, [list])
  const historyKinds = useMemo(() => (kindsKey ? (kindsKey.split(',') as Attachment['kind'][]) : []), [kindsKey])
  const totals = useMemo(() => chatTotals(list), [list])
  const meter = useMemo(() => {
    if (!settingsOpen || !model || !conversation || list.length === 0) return undefined
    return contextMeter({
      model,
      history: list.filter((m) => m.status !== 'streaming'),
      systemPrompt: conversation.systemPrompt,
      memoryPrompt: settings?.memoryEnabled && conversation.memoryEnabled ? (peekMemoryPrompt() ?? null) : null,
      webSearch: !!(conversation.webSearch && model.supportsWebSearch),
      summary: conversation.summary,
      maxOutputTokens: outputCapFor(model),
      autoCompact: settings?.autoCompact !== false,
    })
  }, [settingsOpen, model, conversation, list, settings])

  // Warm connections: every configured provider once after the first paint, then whichever one a model switch picks.
  useEffect(() => {
    if (settings) warmAtStartup(settings)
  }, [settings])
  useEffect(() => {
    if (hasKey) warmProvider(provider)
  }, [modelKey, provider, hasKey])

  const latest = useRef({ model, canChat, online, prefs, pendingAssistantId, modelFromAssistant, modelMap, settings })
  useLayoutEffect(() => {
    latest.current = { model, canChat, online, prefs, pendingAssistantId, modelFromAssistant, modelMap, settings }
  })

  // Replies cut off by a reload stay 'streaming' in Dexie; mark them stopped (and continuable when they have text).
  useEffect(() => {
    if (!conversationId || !messages || hasActiveRun(conversationId)) return
    const stale = messages.filter((m) => m.status === 'streaming')
    if (!stale.length) return
    void db.messages.bulkUpdate(
      stale.map((m) => ({ key: m.id, changes: { status: 'stopped' as const, ...(m.content.trim() ? { interrupted: true } : {}) } })),
    )
  }, [conversationId, messages])

  const actions = useMemo<MessageActions>(() => {
    const readyModel = (): ModelInfo | null => {
      const { model, canChat, online } = latest.current
      if (!online) toast("You're offline", { kind: 'error' })
      else if (!model || !canChat) toast('Choose a model you have a key for first', { kind: 'error' })
      else return model
      return null
    }
    return {
      regenerate() {
        const m = readyModel()
        if (!m || !conversationId) return
        scroller.expectTurn()
        regenerate(conversationId, m).catch(() => toast("Couldn't regenerate", { kind: 'error' }))
      },
      continueReply(messageId) {
        const m = readyModel()
        if (!m || !conversationId) return
        scroller.expectContinue()
        continueReply(conversationId, messageId, m).catch(() => toast("Couldn't continue the reply", { kind: 'error' }))
      },
      editAndResend(messageId, text) {
        const m = readyModel()
        if (!m || !conversationId) return
        scroller.expectTurn()
        editAndResend(conversationId, messageId, text, m).catch(() => toast("Couldn't resend", { kind: 'error' }))
      },
      async remember(message) {
        try {
          await rememberFromMessage(message)
          toast('Saved to memory', { kind: 'success' })
        } catch {
          toast("Couldn't save to memory", { kind: 'error' })
        }
      },
      openImage: setViewerImage,
    }
  }, [conversationId, scroller])

  /** Guards the new-chat double-send race: useIsStreaming() is blind until the chat exists (conversationId is undefined). */
  const newChatSending = useRef(false)
  // The chat exists from here on; the controller's per-conversation reserve() takes over the guard.
  useEffect(() => {
    if (conversationId) newChatSending.current = false
  }, [conversationId])

  const handleSend = useCallback(
    (text: string, attachments: Attachment[]) => {
      const { model, canChat, prefs, pendingAssistantId } = latest.current
      if (!model || !canChat) return
      if (!conversationId) {
        if (newChatSending.current) return
        newChatSending.current = true
      }
      const refocus = !!composerRef.current?.hasFocus()
      scroller.expectTurn()
      sendMessage({
        conversationId,
        model,
        text,
        attachments,
        newChat: conversationId ? undefined : { ...prefs, ...(pendingAssistantId ? { assistantId: pendingAssistantId } : {}) },
        onCreated: (id) => {
          if (window.location.pathname !== '/') return
          // Same React key for "/c/:id" as for "/": no remount, so the keyboard stays up.
          adoptNewChat(id)
          setCreatedId(id)
          navigate(`/c/${id}`, { replace: true })
          if (refocus) requestAnimationFrame(() => composerRef.current?.focus())
        },
      })
        .then((turn) => {
          // null = a reply was already running; free the guard.
          if (!turn) newChatSending.current = false
        })
        .catch(() => {
          newChatSending.current = false
          toast("Couldn't send your message", { kind: 'error' })
          composerRef.current?.setText(text)
        })
    },
    [conversationId, navigate, scroller],
  )

  const handleStop = useCallback(() => {
    if (conversationId) stopReply(conversationId)
  }, [conversationId])

  const updatePrefs = useCallback(
    (patch: Partial<ChatPrefs>) => {
      if (conversationId) void db.conversations.update(conversationId, patch)
      else setNewChatPrefs((p) => ({ ...p, ...patch }))
    },
    [conversationId],
  )

  const setWebSearch = useCallback((enabled: boolean) => updatePrefs({ webSearch: enabled }), [updatePrefs])
  const setEffort = useCallback((reasoningEffort: ReasoningEffort) => updatePrefs({ reasoningEffort }), [updatePrefs])
  const composerEfforts = useMemo(() => (model?.supportsReasoning ? effortOptions(model) : []), [model])

  const selectModel = useCallback(
    (m: ModelInfo) => {
      setPickerOpen(false)
      if (conversationId) void db.conversations.update(conversationId, { modelKey: m.key })
      else {
        setPickedKey(m.key)
        setModelFromAssistant(false)
      }
    },
    [conversationId],
  )

  /** Applies an assistant (or plain chat) to the not-yet-created chat. */
  const pickAssistant = useCallback((a: Assistant | undefined) => {
    const { modelFromAssistant, modelMap, settings } = latest.current
    setPendingAssistantId(a?.id)
    setNewChatPrefs((p) => ({
      reasoningEffort: p.reasoningEffort,
      memoryEnabled: a ? a.memoryEnabled : true,
      ...(a?.instructions.trim() ? { systemPrompt: a.instructions } : {}),
      ...(a?.webSearch ? { webSearch: true } : {}),
    }))
    const preferred = a?.modelKey ? modelMap.get(a.modelKey) : undefined
    if (preferred && settings?.keys[preferred.provider]) {
      setPickedKey(preferred.key)
      setModelFromAssistant(true)
    } else if (modelFromAssistant) {
      setPickedKey(undefined)
      setModelFromAssistant(false)
    }
  }, [])

  const closeHistory = useCallback(() => setHistoryOpen(false), [])
  const closePicker = useCallback(() => setPickerOpen(false), [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  const closeViewer = useCallback(() => setViewerImage(null), [])
  const openPicker = useCallback(() => setPickerOpen(true), [])
  const pickSuggestion = useCallback((prompt: string) => composerRef.current?.setText(prompt), [])

  if (conversationId && conversation === null) return <Redirect to="/" replace />

  const showEmpty = !conversationId || (messages !== undefined && messages.length === 0)
  const setupCard = issue && (
    <SetupCard issue={issue} onChooseModel={issue.kind !== 'loading' && issue.kind !== 'no-models' && models.length > 0 ? openPicker : undefined} />
  )

  return (
    <Screen
      dock={
        <>
          {showEmpty && !setupCard && !keyboardOpen && <SuggestionRow imageModel={model?.kind === 'image'} onPick={pickSuggestion} />}

          <Composer
            ref={composerRef}
            draftKey={conversationId ?? 'new'}
            model={model}
            modelName={modelName}
            historyKinds={historyKinds}
            streaming={streaming}
            online={online}
            disabled={!!issue && issue.kind !== 'loading'}
            keyboardOpen={keyboardOpen}
            webSearch={!!prefs.webSearch}
            onWebSearchChange={setWebSearch}
            effort={prefs.reasoningEffort ?? 'default'}
            effortOptions={composerEfforts}
            onEffortChange={setEffort}
            onSend={handleSend}
            onStop={handleStop}
          />
        </>
      }
    >
      <ChatTopBar
        modelName={loadingChat ? '' : modelName}
        subtitle={subtitle || undefined}
        incognito={!prefs.memoryEnabled}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenModelPicker={openPicker}
        onNewChat={() => (conversationId ? navigate('/') : composerRef.current?.focus())}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="relative min-h-0 flex-1">
        {/* stable gutter: the scroll controller's spacer changes can't toggle a classic scrollbar, which would
            resize the observed scroller/content inside its ResizeObserver callback (and re-wrap text) */}
        <main ref={scrollRef} className="relative h-full overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
          <div className="flex min-h-full flex-col">
            {/* the scroll controller measures this (the real content) and sizes the spacer after it */}
            <div ref={contentRef} className={showEmpty ? 'flex flex-1 flex-col' : undefined}>
              {showEmpty ? (
                <EmptyState
                  imageModel={model?.kind === 'image'}
                  picker={pending ? <AssistantPicker selectedId={pendingAssistantId} onSelect={pickAssistant} /> : undefined}
                >
                  {setupCard || undefined}
                </EmptyState>
              ) : (
                <>
                  <MessageList
                    messages={list}
                    modelMap={modelMap}
                    busy={streaming}
                    canRemember={canRemember}
                    freshAfter={openedAt}
                    actions={actions}
                  />
                  {setupCard && <div className="px-4 pb-4">{setupCard}</div>}
                </>
              )}
            </div>
            <div ref={spacerRef} className="shrink-0" aria-hidden />
            <div className="dock-spacer" aria-hidden />
          </div>
        </main>
        <ScrollToBottomButton visible={showScrollButton && !showEmpty} onClick={scroller.scrollToBottom} />
      </div>

      <HistoryDrawer open={historyOpen} onClose={closeHistory} activeId={conversationId} />
      <ModelPickerSheet open={pickerOpen} onClose={closePicker} selectedKey={modelKey} onSelect={selectModel} />
      <ChatSettingsSheet
        open={settingsOpen}
        onClose={closeSettings}
        prefs={prefs}
        onChange={updatePrefs}
        supportsReasoning={!!model?.supportsReasoning}
        efforts={effortOptions(model)}
        globalMemoryEnabled={settings?.memoryEnabled ?? true}
        totals={totals}
        context={meter}
        conversationId={conversationId}
      />
      <ImageViewer image={viewerImage} onClose={closeViewer} />
    </Screen>
  )
}
