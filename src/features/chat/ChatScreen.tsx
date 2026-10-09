import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Redirect, useLocation } from 'wouter'
import { useLiveQuery } from 'dexie-react-hooks'
import { Screen, toast } from '@/components/ui'
import { useModels } from '@/lib/catalog'
import { db, messagesFor } from '@/lib/db'
import { rememberFromMessage } from '@/lib/memory'
import { useSettings } from '@/lib/settings'
import type { Attachment, Message, ModelInfo } from '@/lib/types'
import { HistoryDrawer } from '@/features/history/HistoryDrawer'
import { ModelPickerSheet } from '@/features/models/ModelPickerSheet'
import { editAndResend, hasActiveRun, regenerate, sendMessage, stopReply } from './chatController'
import { useIsStreaming } from './chatStore'
import { ChatSettingsSheet, type ChatPrefs } from './components/ChatSettingsSheet'
import { ChatTopBar } from './components/ChatTopBar'
import { Composer, type ComposerHandle } from './components/Composer'
import { EmptyState } from './components/EmptyState'
import { ImageViewer } from './components/ImageViewer'
import { MessageList } from './components/MessageList'
import { ScrollToBottomButton } from './components/ScrollToBottomButton'
import { SetupCard, type SetupIssue } from './components/SetupCard'
import { useAutoScroll } from './hooks/useAutoScroll'
import { useKeyboardViewport } from './hooks/useKeyboardViewport'
import { useOnline } from './hooks/useOnline'
import type { MessageActions, ViewerImage } from './messageActions'
import { chatTotals } from './messageUtils'
import { pickDefaultModelKey, providerName, providerOfKey, shortModelName } from './modelSelection'

export interface ChatScreenProps {
  /** undefined = new chat (route "/"); the conversation row is created on first send */
  conversationId?: string
}

const NO_MESSAGES: Message[] = []

export function ChatScreen({ conversationId }: ChatScreenProps) {
  const [, navigate] = useLocation()
  const settings = useSettings()
  const { models, loading: modelsLoading } = useModels()
  /** undefined = loading, null = new chat / not found */
  const conversation = useLiveQuery(
    async () => (conversationId ? ((await db.conversations.get(conversationId)) ?? null) : null),
    [conversationId],
  )
  const messages = useLiveQuery(
    () => (conversationId ? messagesFor(conversationId) : Promise.resolve(NO_MESSAGES)),
    [conversationId],
  )

  const [newChatPrefs, setNewChatPrefs] = useState<ChatPrefs>({ memoryEnabled: true })
  const [pickedKey, setPickedKey] = useState<string>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [viewerImage, setViewerImage] = useState<ViewerImage | null>(null)

  const online = useOnline()
  const keyboardOpen = useKeyboardViewport()
  const streaming = useIsStreaming(conversationId)
  const scrollRef = useRef<HTMLElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<ComposerHandle>(null)
  const { atBottom, scrollToBottom } = useAutoScroll(scrollRef, contentRef)

  const modelMap = useMemo(() => new Map(models.map((m) => [m.key, m])), [models])
  const modelKey = conversationId
    ? conversation?.modelKey
    : (pickedKey ?? (settings ? pickDefaultModelKey(settings, models) : undefined))
  const model = modelKey ? modelMap.get(modelKey) : undefined
  const provider = model?.provider ?? providerOfKey(modelKey)
  const hasKey = !!(provider && settings?.keys[provider])
  const modelName = modelKey ? shortModelName(model, modelKey) : modelsLoading ? 'Loading…' : 'Choose a model'

  let issue: SetupIssue | null = null
  if (settings && !(conversationId && conversation === undefined)) {
    if (modelKey && !hasKey) issue = { kind: 'missing-key', providerName: providerName(provider), modelName }
    else if (!model) issue = modelsLoading ? { kind: 'loading' } : models.length === 0 ? { kind: 'no-models' } : { kind: 'model-gone', modelName }
  }
  const canChat = !!model && hasKey && !issue

  const prefs: ChatPrefs = conversation
    ? { systemPrompt: conversation.systemPrompt, reasoningEffort: conversation.reasoningEffort, memoryEnabled: conversation.memoryEnabled }
    : newChatPrefs
  const canRemember = !!settings?.memoryEnabled && prefs.memoryEnabled

  const list = messages ?? NO_MESSAGES
  const kindsKey = useMemo(() => {
    const kinds = new Set<Attachment['kind']>()
    for (const m of list) for (const a of m.attachments ?? []) kinds.add(a.kind)
    return [...kinds].join(',')
  }, [list])
  const historyKinds = useMemo(() => (kindsKey ? (kindsKey.split(',') as Attachment['kind'][]) : []), [kindsKey])
  const totals = useMemo(() => chatTotals(list), [list])

  const latest = useRef({ model, canChat, online, prefs })
  useLayoutEffect(() => {
    latest.current = { model, canChat, online, prefs }
  })

  // Replies interrupted by a reload stay 'streaming' in Dexie; mark them stopped.
  useEffect(() => {
    if (!conversationId || !messages || hasActiveRun(conversationId)) return
    const stale = messages.filter((m) => m.status === 'streaming')
    if (stale.length) void db.messages.bulkUpdate(stale.map((m) => ({ key: m.id, changes: { status: 'stopped' as const } })))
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
        scrollToBottom(false)
        regenerate(conversationId, m).catch(() => toast("Couldn't regenerate", { kind: 'error' }))
      },
      editAndResend(messageId, text) {
        const m = readyModel()
        if (!m || !conversationId) return
        scrollToBottom(false)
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
  }, [conversationId, scrollToBottom])

  const handleSend = useCallback(
    (text: string, attachments: Attachment[]) => {
      const { model, canChat, prefs } = latest.current
      if (!model || !canChat) return
      scrollToBottom(false)
      sendMessage({
        conversationId,
        model,
        text,
        attachments,
        newChat: conversationId ? undefined : prefs,
        onCreated: (id) => {
          if (window.location.pathname === '/') navigate(`/c/${id}`, { replace: true })
        },
      }).catch(() => {
        toast("Couldn't send your message", { kind: 'error' })
        composerRef.current?.setText(text)
      })
    },
    [conversationId, navigate, scrollToBottom],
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

  const selectModel = useCallback(
    (m: ModelInfo) => {
      setPickerOpen(false)
      if (conversationId) void db.conversations.update(conversationId, { modelKey: m.key })
      else setPickedKey(m.key)
    },
    [conversationId],
  )

  const closeHistory = useCallback(() => setHistoryOpen(false), [])
  const closePicker = useCallback(() => setPickerOpen(false), [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  const closeViewer = useCallback(() => setViewerImage(null), [])
  const openPicker = useCallback(() => setPickerOpen(true), [])

  if (conversationId && conversation === null) return <Redirect to="/" replace />

  const showEmpty = !conversationId || (messages !== undefined && messages.length === 0)
  const setupCard = issue && (
    <SetupCard issue={issue} onChooseModel={issue.kind !== 'loading' && issue.kind !== 'no-models' && models.length > 0 ? openPicker : undefined} />
  )

  return (
    <Screen className="h-[var(--chat-vh,100dvh)]!">
      <ChatTopBar
        modelName={conversationId && conversation === undefined ? '' : modelName}
        subtitle={provider ? providerName(provider) : undefined}
        incognito={!prefs.memoryEnabled}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenModelPicker={openPicker}
        onNewChat={() => (conversationId ? navigate('/') : composerRef.current?.focus())}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="relative min-h-0 flex-1">
        <main ref={scrollRef} className="h-full overflow-y-auto overscroll-contain">
          <div ref={contentRef} className="flex min-h-full flex-col">
            {showEmpty ? (
              <EmptyState
                modelName={model ? modelName : undefined}
                imageModel={model?.kind === 'image'}
                onSuggestion={(prompt) => composerRef.current?.setText(prompt)}
              >
                {setupCard || undefined}
              </EmptyState>
            ) : (
              <>
                <MessageList messages={list} modelMap={modelMap} busy={streaming} canRemember={canRemember} actions={actions} />
                {setupCard && <div className="px-4 pb-4">{setupCard}</div>}
              </>
            )}
          </div>
        </main>
        <ScrollToBottomButton visible={!atBottom && !showEmpty} onClick={() => scrollToBottom()} />
      </div>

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
        onSend={handleSend}
        onStop={handleStop}
      />

      <HistoryDrawer open={historyOpen} onClose={closeHistory} activeId={conversationId} />
      <ModelPickerSheet open={pickerOpen} onClose={closePicker} selectedKey={modelKey} onSelect={selectModel} />
      <ChatSettingsSheet
        open={settingsOpen}
        onClose={closeSettings}
        prefs={prefs}
        onChange={updatePrefs}
        supportsReasoning={!!model?.supportsReasoning}
        globalMemoryEnabled={settings?.memoryEnabled ?? true}
        totals={totals}
      />
      <ImageViewer image={viewerImage} onClose={closeViewer} />
    </Screen>
  )
}
