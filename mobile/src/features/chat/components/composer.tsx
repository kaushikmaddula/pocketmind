import type { ChatOptions, Effort } from '@shared/protocol'
import { router } from 'expo-router'
import { useEffect, useEffectEvent, useRef, useState, type ComponentRef } from 'react'
import { ActivityIndicator, Alert, Keyboard, Pressable, ScrollView, TextInput, useWindowDimensions, View } from 'react-native'
import { useConnection } from '@/state/connection'
import { useAssistants, usePatchConversation } from '@/api/queries'
import type { UploadFile } from '@/api/transport'
import { useDictation } from '../use-dictation'
import { BrainImage } from '@/components/brain-image'
import { IconButton } from '@/components/button'
import { Icon } from '@/components/icon'
import { showMenu } from '@/components/menu'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { alpha, radius, useTheme } from '@/theme'
import { formatBytes, pickFiles, pickPhotos, takePhoto } from '../attachments'
import { useLiveVoice } from '../live-voice'
import { commandScreens, commandsFor, matchCommands, readCommand, type SlashCommand } from '../slash-commands'
import { SlashMenu } from './slash-menu'
import { EFFORT_LABELS, chatCapabilities, getDraft, searchForChat, setDraft, useComposer, useComposerOptions } from '../composer-store'

export interface NativeDraft {
  text: string
  files: UploadFile[]
  camera?: boolean
  research?: boolean
}

function isSameDraft(a: NativeDraft | undefined, b: NativeDraft) {
  return a === b || (!!a && a.text === b.text && a.research === b.research && a.camera === b.camera &&
    a.files.length === b.files.length && a.files.every((f, i) => f.uri === b.files[i]?.uri))
}

export interface ComposerHandle {
  append(text: string): void
  attach(): void
  research(): void
  focus(): void
}

export interface ComposerProps {
  micVisible?: boolean
  convKey: string
  initialDraft?: NativeDraft
  blocked?: string
  busy: boolean
  online: boolean
  onSend(text: string, files: UploadFile[]): void
  onStop(): void
  onRetry?: () => void
  memoryOff?: boolean
  searchDefault?: ChatOptions['webSearch']
  keyboardVisible?: boolean
  /** called with a handle so the screen can fill the field (suggestions) */
  onReady?(handle: ComposerHandle): void
}

function isAudioFile(file: UploadFile) {
  return /^audio\//i.test(file.mime) || /\.(aac|aiff?|amr|caf|flac|m4a|mp3|oga|ogg|opus|wav|wma)$/i.test(file.name)
}

function RoundButton({ label, icon, disabled, onPress }: { label: string; icon: 'arrow.up' | 'stop.fill' | 'checkmark'; disabled?: boolean; onPress(): void }) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.9 : 1 }] })}
    >
      <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: disabled ? c.surface2 : c.text }}>
        <Icon name={icon} size={icon === 'stop.fill' ? 13 : 18} weight="bold" color={disabled ? c.muted : c.bg} />
      </View>
    </Pressable>
  )
}

export function Composer({ micVisible, convKey, initialDraft, blocked, busy, online, onSend, onStop, onRetry, memoryOff, searchDefault, keyboardVisible, onReady }: ComposerProps) {
  const { c, dark } = useTheme()
  const options = useComposerOptions(convKey)
  const capabilities = chatCapabilities(useConnection((s) => s.me))
  const { height } = useWindowDimensions()
  const searchOn = capabilities.search && searchForChat(options, searchDefault) === 'on'
  const [acceptedDraft, setAcceptedDraft] = useState<NativeDraft>()
  const setOptions = useComposer((s) => s.set)
  const [text, setText] = useState(() => getDraft(convKey))
  const [files, setFiles] = useState<UploadFile[]>([])
  const assistants = useAssistants()
  const patchConversation = usePatchConversation()
  const voice = useLiveVoice((s) => s.enabled)
  const [switchingAgent, setSwitchingAgent] = useState(false)
  const [literal, setLiteral] = useState<string>()
  const [preparing, setPreparing] = useState(0)
  const input = useRef<ComponentRef<typeof TextInput>>(null)

  const update = (t: string) => {
    setLiteral(undefined)
    setText(t)
    setDraft(convKey, t)
  }

  const mic = useDictation(convKey, text, update, micVisible)
  const command = mic.active || literal === text ? undefined : readCommand(text)
  const commands = command ? matchCommands(commandsFor({
    canResearch: capabilities.research,
    researching: options.research,
    canRetry: !!onRetry && !busy && online,
    canChooseAgent: !blocked && !busy && !switchingAgent && (convKey === 'new' || online),
    voice,
    memoryOff: !!memoryOff || options.incognito,
  }), command.query) : []
  const exact = commands.find((item) => item.name === command?.query)
  const canSend = !mic.active && !command && !switchingAgent && (!!text.trim() || (files.length > 0 && !options.research)) && !busy && !blocked && preparing === 0 && (!options.research || capabilities.research)

  const send = () => {
    if (!canSend) return
    onSend(text.trim(), files)
    update('')
    setFiles([])
  }

  const add = async (pick: () => Promise<UploadFile[]>) => {
    setPreparing((n) => n + 1)
    try {
      const selection = await pick()
      const picked = selection.filter((file) => !isAudioFile(file))
      if (picked.length !== selection.length) toast('Audio files are not supported. Attach a transcript instead.', 'error')
      if (files.length + picked.length > 8) toast('Only the first 8 attachments were added', 'error')
      setFiles((list) => [...list, ...picked].slice(0, 8))
    } catch {
      toast("Couldn't add that file", 'error')
    } finally {
      setPreparing((n) => n - 1)
    }
  }

  const attach = () =>
    showMenu([
      { label: 'Take photo', onPress: () => void add(takePhoto) },
      { label: 'Photo library', onPress: () => void add(pickPhotos) },
      {
        label: 'Files (PDF, text…)',
        onPress: () =>
          void add(async () => {
            const res = await pickFiles()
            res.skipped.forEach((s) => toast(s, 'error'))
            return res.files
          }),
      },
    ])

  const toggleSearch = () => setOptions(convKey, { webSearch: searchOn ? 'off' : 'on', research: false })

  const startResearch = () => {
    if (!capabilities.research) {
      toast('Connect a Brain with research enabled first', 'error')
      return
    }
    setOptions(convKey, { research: true })
    input.current?.focus()
  }

  const normalChat = () => setOptions(convKey, { research: false })

  const chooseAgent = () => {
    const activate = async (assistantId?: string) => {
      if (options.assistantId === assistantId) return
      setSwitchingAgent(true)
      try {
        // The Brain falls back to the saved assistant when the next turn omits an ID.
        if (convKey !== 'new' && !convKey.startsWith('local-')) {
          await patchConversation(convKey, { assistantId: assistantId ?? '' })
        }
        setOptions(convKey, { assistantId })
        toast(assistantId ? 'Assistant selected for this chat' : 'Assistant removed from this chat')
      } catch {
        toast('Could not switch assistants. Please try again.', 'error')
      } finally {
        setSwitchingAgent(false)
      }
    }
    const list = [...(assistants.data ?? [])].sort((a, b) => Number(!!a.builtIn) - Number(!!b.builtIn))
    showMenu([
      { label: 'New assistant', onPress: () => router.push({ pathname: '/assistants/[id]', params: { id: 'new' } }) },
      ...(options.assistantId ? [{ label: 'No assistant', onPress: () => void activate() }] : []),
      ...list.map((a) => ({
        label: a.name + (a.id === options.assistantId ? '  ✓' : ''),
        onPress: () => void activate(a.id),
      })),
    ], { title: 'Choose an assistant', message: assistants.isError ? 'Could not load all assistants.' : assistants.isLoading ? 'Assistants are still loading.' : undefined })
  }

  const runCommand = (item: SlashCommand) => {
    if (!command) return
    update(command.draft)
    switch (item.name) {
      case 'research':
        if (options.research) normalChat()
        else startResearch()
        return
      case 'voice':
        if (!memoryOff && !options.incognito) useLiveVoice.getState().toggle()
        return
      case 'retry':
        onRetry?.()
        return
      case 'agent':
        Keyboard.dismiss()
        chooseAgent()
        return
      case 'attach':
        attach()
        return
      default:
        Keyboard.dismiss()
        router.push(commandScreens[item.name])
    }
  }

  const toggleCommands = () => {
    if (command) update(command.draft)
    else update(text ? text + '\n/' : '/')
    input.current?.focus()
  }
  const pickMode = () =>
    showMenu(
      [
        ...(options.research
          ? [{ label: 'Return to chat', onPress: normalChat }]
          : capabilities.research ? [{ label: 'Deep research with Exa', onPress: startResearch }] : []),
        ...(!options.research ? (['auto', 'quick', 'balanced', 'deep'] as Effort[]).map((effort) => ({
          label: `${EFFORT_LABELS[effort]} effort${options.effort === effort ? '  ✓' : ''}`,
          onPress: () => setOptions(convKey, { effort }),
        })) : []),
        { label: options.verify ? 'Use automatic checking' : 'Always double-check answers', onPress: () => setOptions(convKey, { verify: !options.verify }) },
      ],
      { title: 'Reply options', message: 'Deep research and extra checks can increase cost.' },
    )

  useEffect(() => {
    onReady?.({
      append: (t) => {
        update([text.trimEnd(), t].filter(Boolean).join('\n\n'))
        input.current?.focus()
      },
      attach, research: startResearch, focus: () => input.current?.focus(),
    })
  })

  // An incoming share is a draft, never an instruction to submit the previous draft.
  // Adjust during render so the user sees the final field and files in one pass.
  if (convKey === 'new' && initialDraft && !isSameDraft(acceptedDraft, initialDraft)) {
    setAcceptedDraft(initialDraft)
    if (initialDraft.text) setText([text.trimEnd(), initialDraft.text].filter(Boolean).join('\n\n'))
    if (initialDraft.files.length) setFiles([...files, ...initialDraft.files.filter((f) => !isAudioFile(f))].slice(0, 8))
  }

  const onLaunch = useEffectEvent((draft: NativeDraft) => {
    if (draft.files.some(isAudioFile)) toast('Audio files are not supported. Attach a transcript instead.', 'error')
    else if (!draft.files.every((f) => files.includes(f))) toast('Only the first 8 attachments were added', 'error')
    if (draft.research) startResearch()
    if (draft.camera) {
      Alert.alert('Take a photo?', 'You can review it before sending.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open camera', onPress: () => void add(takePhoto) },
      ])
    }
  })

  const handledLaunch = useRef<NativeDraft | undefined>(undefined)
  useEffect(() => {
    if (!acceptedDraft || convKey !== 'new' || handledLaunch.current === acceptedDraft) return
    handledLaunch.current = acceptedDraft
    onLaunch(acceptedDraft)
  }, [acceptedDraft, convKey])

  const hint = [
    switchingAgent ? 'Switching assistant…' : '',
    options.research ? 'Deep research' : options.effort !== 'auto' ? `${EFFORT_LABELS[options.effort]} effort` : '',
    options.verify ? 'Extra checking' : '',
    searchOn ? 'Search terms go to Exa' : '',
  ].filter(Boolean).join(' · ')

  return (
    <View style={{ width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 12, paddingTop: 4, paddingBottom: 6 }}>
      {command ? (
        <SlashMenu
          query={command.query}
          commands={commands}
          maxHeight={Math.min(226, Math.max(80, height * 0.25 - 8))}
          onChoose={runCommand}
          onKeepText={() => setLiteral(text)}
        />
      ) : blocked || hint ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, minHeight: 26 }}>
          <AppText variant="small" color="muted" center style={{ flex: 1, paddingBottom: 5 }} maxFontSizeMultiplier={1.6}>
            {blocked || hint}
          </AppText>
          {!blocked && options.research ? (
            <IconButton label="Return to chat" icon="xmark.circle.fill" color={c.muted} size="sm" onPress={normalChat} />
          ) : null}
        </View>
      ) : null}
      {!online && !blocked && !command ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingBottom: 6 }} accessibilityRole="alert">
          <Icon name="wifi.slash" size={13} color={c.muted} />
          <AppText variant="caption" color="muted" style={{ flex: 1 }}>
            Offline. Messages will send when you reconnect.
          </AppText>
        </View>
      ) : null}
      <View
        style={{
          borderRadius: radius.composer,
          borderCurve: 'continuous',
          backgroundColor: dark ? c.surface : c.bg,
          borderWidth: 1,
          borderColor: c.border,
          boxShadow: dark ? undefined : '0 6px 20px rgba(0,0,0,0.08)',
        }}
      >
        {!command && (files.length || preparing) ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingTop: 12 }} keyboardShouldPersistTaps="handled">
            {files.map((f, i) => (
              <View key={`${f.uri}-${i}`} style={{ position: 'relative' }}>
                {f.mime.startsWith('image/') ? (
                  <BrainImage url={f.uri} style={{ width: 64, height: 64, borderRadius: 14 }} accessibilityLabel={f.name} />
                ) : (
                  <View style={{ height: 64, maxWidth: 180, paddingHorizontal: 12, borderRadius: 14, backgroundColor: c.surface2, justifyContent: 'center' }}>
                    <AppText variant="caption" numberOfLines={1} weight="500">
                      {f.name}
                    </AppText>
                    <AppText variant="small" color="muted">
                      {formatBytes(f.size)}
                    </AppText>
                  </View>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${f.name}`}
                  hitSlop={10}
                  onPress={() => setFiles((list) => list.filter((_, j) => j !== i))}
                  style={{ position: 'absolute', top: -6, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: c.text, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Icon name="xmark" size={10} weight="bold" color={c.bg} />
                </Pressable>
              </View>
            ))}
            {preparing ? (
              <View style={{ width: 64, height: 64, borderRadius: 14, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel="Preparing attachment">
                <ActivityIndicator color={c.muted} />
              </View>
            ) : null}
          </ScrollView>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingRight: 4 }}>
          <TextInput
            ref={input}
            value={mic.active ? mic.preview : text}
            editable={!mic.active}
            onChangeText={update}
            multiline
            placeholder={options.research ? 'What should I research?' : 'Ask anything or type /'}
            placeholderTextColor={c.muted}
            selectionColor={c.accent}
            accessibilityLabel="Message"
            accessibilityHint={busy ? 'A reply is being written' : 'Type slash for commands'}
            submitBehavior={command ? 'submit' : 'newline'}
            returnKeyType={exact ? 'go' : 'default'}
            onSubmitEditing={({ nativeEvent }) => {
              if (exact && nativeEvent.text === text) runCommand(exact)
            }}
            maxFontSizeMultiplier={2}
            style={{ flex: 1, color: c.text, fontSize: 17, lineHeight: 23, maxHeight: command ? 65 : Math.min(166, Math.max(65, height * 0.18)), minHeight: 48, paddingLeft: 17, paddingRight: 4, paddingTop: 13, paddingBottom: 6 }}
          />
          <IconButton
            disabled={mic.active}
            label={command ? 'Close commands' : 'Slash commands'}
            icon="xmark"
            iconSize={16}
            color={c.muted}
            style={{ marginTop: 2 }}
            onPress={toggleCommands}
          >
            {command ? null : (
              <View style={{ borderRadius: 7, width: 24, height: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface2 }}>
                <AppText variant="callout" weight="600" color="muted" maxFontSizeMultiplier={1.2}>/</AppText>
              </View>
            )}
          </IconButton>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingBottom: 5 }}>
          {mic.active ? (
            <>
              <IconButton label="Cancel dictation" icon="xmark" color={c.muted} onPress={() => mic.stop(true)} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }} accessibilityLiveRegion="polite">
                <Icon name="waveform" color={c.accent} size={21} />
                <AppText variant="callout" color="accent" weight="600" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {mic.phase === 'starting' ? 'Starting…' : mic.phase === 'finishing' ? 'Finishing…' : 'Listening on iPhone'}
                </AppText>
              </View>
              <RoundButton label="Finish dictation" icon="checkmark" disabled={mic.phase !== 'listening'} onPress={() => mic.stop(false)} />
            </>
          ) : (
            <>
              <IconButton label="Add attachment" icon="plus" iconSize={22} onPress={attach} disabled={preparing > 0} />
              {capabilities.search ? (
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="Exa web search"
                  accessibilityState={{ checked: searchOn }}
                  accessibilityHint={searchOn ? 'Turn off search for this chat' : 'Send search terms to Exa for this chat'}
                  onPress={toggleSearch}
                  style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.65 : 1, flexShrink: 1 })}
                >
                  <View style={{
                    minHeight: 34, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 17,
                    backgroundColor: searchOn ? alpha(c.accent, 0.14) : c.surface2,
                  }}>
                    <Icon name="globe" size={16} color={searchOn ? c.accent : c.muted} weight="medium" />
                    <AppText variant="label" numberOfLines={1} weight="600" color={searchOn ? 'accent' : 'text'} style={{ flexShrink: 1 }} maxFontSizeMultiplier={1.4}>
                      {searchOn ? 'Exa on' : 'Exa off'}
                    </AppText>
                  </View>
                </Pressable>
              ) : null}
              <View style={{ flex: 1 }} />
              <IconButton
                label="Reply options"
                icon="slider.horizontal.3"
                iconSize={19}
                color={options.research || options.verify || options.effort !== 'auto' ? c.accent : c.muted}
                onPress={pickMode}
              />
              {keyboardVisible ? <IconButton label="Dismiss keyboard" icon="keyboard.chevron.compact.down" iconSize={20} color={c.muted} onPress={Keyboard.dismiss} /> : null}
              {mic.supported && !busy && !command && !switchingAgent && !blocked ? (
                <IconButton label="Dictate message" icon="mic.fill" iconSize={19} color={c.text} onPress={() => void mic.start()} />
              ) : null}
              {busy
                ? <RoundButton label="Stop" icon="stop.fill" onPress={onStop} />
                : command
                  ? <RoundButton label={exact ? 'Run /' + exact.name : 'Choose a command'} icon="arrow.up" disabled={!exact} onPress={() => { if (exact) runCommand(exact) }} />
                  : <RoundButton label={online ? 'Send' : 'Queue message'} icon="arrow.up" disabled={!canSend} onPress={send} />}
            </>
          )}
        </View>
      </View>
    </View>
  )
}
