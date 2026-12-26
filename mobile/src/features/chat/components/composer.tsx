/**
 * v1 composer: rounded box with the message field, an attachment tray, and a toolbar (attach, web
 * search, effort, council) with the high-contrast round send/stop button.
 */
import type { Effort } from '@shared/protocol'
import * as Haptics from 'expo-haptics'
import { useEffect, useEffectEvent, useRef, useState, type ComponentRef } from 'react'
import { ActivityIndicator, Alert, Pressable, ScrollView, TextInput, View } from 'react-native'
import { useBrainSettings } from '@/api/queries'
import { useConnection } from '@/state/connection'
import type { UploadFile } from '@/api/transport'
import { BrainImage } from '@/components/brain-image'
import { Chip, IconButton } from '@/components/button'
import { Icon } from '@/components/icon'
import { showMenu } from '@/components/menu'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { openModelPicker, shortModelName } from '@/features/models/picker-bridge'
import { alpha, radius, useTheme } from '@/theme'
import { formatBytes, pickFiles, pickPhotos, takePhoto } from '../attachments'
import { EFFORT_HINTS, EFFORT_LABELS, chatCapabilities, getDraft, setDraft, useComposer, useComposerOptions } from '../composer-store'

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
  council(): void
  focus(): void
}

export interface ComposerProps {
  convKey: string
  initialDraft?: NativeDraft
  blocked?: string
  busy: boolean
  online: boolean
  onSend(text: string, files: UploadFile[]): void
  onStop(): void
  modelNames: Map<string, string>
  /** called with a handle so the screen can fill the field (suggestions) */
  onReady?(handle: ComposerHandle): void
}

const MAX_INPUT = 8 * 24 + 16

function RoundButton({ label, icon, disabled, onPress }: { label: string; icon: 'arrow.up' | 'stop.fill'; disabled?: boolean; onPress(): void }) {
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

export function Composer({ convKey, initialDraft, blocked, busy, online, onSend, onStop, modelNames, onReady }: ComposerProps) {
  const { c, dark } = useTheme()
  const options = useComposerOptions(convKey)
  const capabilities = chatCapabilities(useConnection((s) => s.me))
  const { data: settings } = useBrainSettings()
  const search = options.webSearch ?? (options.incognito ? 'off' : settings?.webSearchDefault)
  const [acceptedDraft, setAcceptedDraft] = useState<NativeDraft>()
  const setOptions = useComposer((s) => s.set)
  const [text, setText] = useState(() => getDraft(convKey))
  const [files, setFiles] = useState<UploadFile[]>([])
  const [preparing, setPreparing] = useState(0)
  const input = useRef<ComponentRef<typeof TextInput>>(null)

  const update = (t: string) => {
    setText(t)
    setDraft(convKey, t)
  }

  const canSend = (!!text.trim() || (files.length > 0 && !options.research)) && !busy && !blocked && preparing === 0 && (!options.research || capabilities.research) && (!options.council.length || capabilities.council)

  const send = () => {
    if (!canSend) return
    onSend(text.trim(), files)
    update('')
    setFiles([])
  }

  const add = async (pick: () => Promise<UploadFile[]>) => {
    setPreparing((n) => n + 1)
    try {
      const picked = await pick()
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

  const pickEffort = () =>
    showMenu(
      (['auto', 'quick', 'balanced', 'deep'] as Effort[]).map((e) => ({
        label: `${EFFORT_LABELS[e]}${options.effort === e ? '  ✓' : ''} — ${EFFORT_HINTS[e]}`,
        onPress: () => setOptions(convKey, { effort: e }),
      })),
      { title: 'How hard should it think?' },
    )

  const pickSearch = () =>
    showMenu(
      [
        { label: `Auto${search === 'auto' ? '  ✓' : ''} — search when it helps`, onPress: () => setOptions(convKey, { webSearch: 'auto' }) },
        { label: `Search with Exa${search === 'on' ? '  ✓' : ''}`, onPress: () => setOptions(convKey, { webSearch: 'on' }) },
        { label: `Never search${search === 'off' ? '  ✓' : ''}`, onPress: () => setOptions(convKey, { webSearch: 'off' }) },
      ],
      { title: 'Web search', message: 'Search queries and page URLs go to Exa.' },
    )

  const editCouncil = () =>
    openModelPicker({
      title: 'Council (2–4 models)',
      selected: options.council,
      multi: { min: 2, max: 4 },
      onPick: (ids) => setOptions(convKey, { council: ids, research: false }),
    })

  const startResearch = () => {
    if (!capabilities.research) {
      toast('Connect a Brain with research enabled first', 'error')
      return
    }
    setOptions(convKey, { research: true, council: [] })
    input.current?.focus()
  }

  const normalChat = () => setOptions(convKey, { council: [], research: false })
  const pickMode = () =>
    showMenu(
      [
        { label: 'Chat', onPress: normalChat },
        ...(capabilities.research ? [{ label: 'Deep research with Exa', onPress: startResearch }] : []),
        ...(capabilities.council ? [{ label: 'Council of models…', onPress: editCouncil }] : []),
        { label: options.verify ? 'Use automatic checking' : 'Always double-check answers', onPress: () => setOptions(convKey, { verify: !options.verify }) },
      ],
      { title: 'Answer mode', message: 'Research, multiple models and extra checks can increase cost.' },
    )

  useEffect(() => {
    onReady?.({
      append: (t) => {
        update([text.trimEnd(), t].filter(Boolean).join('\n\n'))
        input.current?.focus()
      },
      attach, research: startResearch, council: editCouncil, focus: () => input.current?.focus(),
    })
  })

  // An incoming share is a draft, never an instruction to submit the previous draft.
  // Adjust during render so the user sees the final field and files in one pass.
  if (convKey === 'new' && initialDraft && !isSameDraft(acceptedDraft, initialDraft)) {
    setAcceptedDraft(initialDraft)
    if (initialDraft.text) setText([text.trimEnd(), initialDraft.text].filter(Boolean).join('\n\n'))
    if (initialDraft.files.length) setFiles([...files, ...initialDraft.files].slice(0, 8))
  }

  const onLaunch = useEffectEvent((draft: NativeDraft) => {
    if (draft.files.length && !draft.files.every((f) => files.includes(f))) toast('Only the first 8 attachments were added', 'error')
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

  const council = options.council.length > 0
  const mode = options.research ? 'Research' : council ? `Council · ${options.council.length}` : 'Chat'
  const modeHint = options.research
    ? 'Research sends queries to Exa and may cost more.'
    : council
      ? options.council.map((m) => shortModelName(m, modelNames)).join(' · ')
      : null

  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 4 }}>
      {blocked ? (
        <AppText variant="caption" color="muted" center style={{ paddingVertical: 6 }}>{blocked}</AppText>
      ) : modeHint ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 10 }}>
          <AppText variant="caption" color="muted" style={{ flex: 1 }} numberOfLines={2}>{modeHint}</AppText>
          <IconButton label="Return to chat" icon="xmark.circle.fill" color={c.muted} size="sm" onPress={normalChat} />
        </View>
      ) : null}
      {!online && !blocked ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingBottom: 6 }} accessibilityRole="alert">
          <Icon name="wifi.slash" size={13} color={c.muted} />
          <AppText variant="caption" color="muted">
            You’re offline — messages send when you’re back.
          </AppText>
        </View>
      ) : null}
      <Pressable
        onPress={() => input.current?.focus()}
        accessible={false}
        style={{
          borderRadius: radius.composer,
          borderCurve: 'continuous',
          backgroundColor: dark ? c.surface : c.bg,
          borderWidth: dark ? 0 : 1,
          borderColor: c.border,
          boxShadow: dark ? undefined : '0 6px 20px rgba(0,0,0,0.08)',
        }}
      >
        {files.length || preparing ? (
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
        <TextInput
          ref={input}
          value={text}
          onChangeText={update}
          multiline
          placeholder={options.research ? 'What should I research?' : council ? 'Ask the council' : 'Ask anything'}
          placeholderTextColor={c.muted}
          selectionColor={c.accent}
          accessibilityLabel="Message"
          accessibilityHint={busy ? 'A reply is being written' : undefined}
          maxFontSizeMultiplier={2}
          style={{ color: c.text, fontSize: 16, lineHeight: 24, maxHeight: MAX_INPUT, minHeight: 44, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6, paddingBottom: 6 }}>
          <IconButton label="Add attachment" icon="plus" iconSize={22} onPress={attach} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: 'center' }} style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
            <Chip label={mode} icon={options.research ? 'globe' : council ? 'person.3' : 'chevron.down'}
              selected={options.research || council} onPress={pickMode}
              accessibilityLabel={`Answer mode, ${mode}`} accessibilityHint="Choose how to answer" />
            {options.verify ? <Chip label="Check" icon="checkmark.seal" selected onPress={() => setOptions(convKey, { verify: false })} accessibilityLabel="Extra checking on. Return to automatic checking" /> : null}
            {council ? <Chip label="Edit models" icon="slider.horizontal.3" onPress={editCouncil} /> : null}
            {!options.research && !council ? (
              <>
                {capabilities.search ? <Chip
                  label={search === 'off' ? 'No web' : search === 'on' ? 'Exa' : 'Web'}
                  icon="globe" selected={search === 'on'} onPress={pickSearch}
                  accessibilityLabel={`Web search, ${search ?? 'default'}`}
                  accessibilityHint="Choose when to search the web"
                /> : null}
                <Chip label={EFFORT_LABELS[options.effort]} icon="brain" selected={options.effort !== 'auto'}
                  onPress={pickEffort} accessibilityLabel={`Effort, ${EFFORT_LABELS[options.effort]}`}
                  accessibilityHint="Choose how hard it thinks" />
              </>
            ) : null}
          </ScrollView>
          {busy ? (
            <RoundButton
              label="Stop"
              icon="stop.fill"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
                onStop()
              }}
            />
          ) : (
            <RoundButton label={online ? 'Send' : 'Queue message'} icon="arrow.up" disabled={!canSend} onPress={send} />
          )}
        </View>
      </Pressable>
      {/* hairline breathing room above the home indicator is added by the screen */}
      <View style={{ height: 6, backgroundColor: alpha(c.bg, 0) }} />
    </View>
  )
}
