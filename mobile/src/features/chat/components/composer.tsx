/**
 * v1 composer: rounded box with the message field, an attachment tray, and a toolbar (attach, web
 * search, effort, council) with the high-contrast round send/stop button.
 */
import type { Effort } from '@shared/protocol'
import * as Haptics from 'expo-haptics'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native'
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
import { EFFORT_HINTS, EFFORT_LABELS, getDraft, setDraft, useComposer, useComposerOptions } from '../composer-store'

export interface ComposerHandle {
  setText(text: string): void
  focus(): void
}

export interface ComposerProps {
  convKey: string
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

export function Composer({ convKey, busy, online, onSend, onStop, modelNames, onReady }: ComposerProps) {
  const { c, dark } = useTheme()
  const options = useComposerOptions(convKey)
  const setOptions = useComposer((s) => s.set)
  const [text, setText] = useState(() => getDraft(convKey))
  const [files, setFiles] = useState<UploadFile[]>([])
  const [preparing, setPreparing] = useState(0)
  const input = useRef<ComponentRef<typeof TextInput>>(null)

  useEffect(() => {
    setText(getDraft(convKey))
  }, [convKey])

  useEffect(() => {
    onReady?.({
      setText: (t) => {
        setText(t)
        setDraft(convKey, t)
        input.current?.focus()
      },
      focus: () => input.current?.focus(),
    })
  }, [onReady, convKey])

  const update = (t: string) => {
    setText(t)
    setDraft(convKey, t)
  }

  const canSend = (!!text.trim() || files.length > 0) && !busy && preparing === 0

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
        { label: `Auto${options.webSearch === 'auto' ? '  ✓' : ''} — search when it helps`, onPress: () => setOptions(convKey, { webSearch: 'auto' }) },
        { label: `Always search${options.webSearch === 'on' ? '  ✓' : ''}`, onPress: () => setOptions(convKey, { webSearch: 'on' }) },
        { label: `Never search${options.webSearch === 'off' ? '  ✓' : ''}`, onPress: () => setOptions(convKey, { webSearch: 'off' }) },
      ],
      { title: 'Web search' },
    )

  const editCouncil = () =>
    openModelPicker({
      title: 'Council (2–4 models)',
      selected: options.council,
      multi: { min: 2, max: 4 },
      onPick: (ids) => setOptions(convKey, { council: ids }),
    })

  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 4 }}>
      {!online ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingBottom: 6 }} accessibilityRole="alert">
          <Icon name="wifi.slash" size={13} color={c.muted} />
          <AppText variant="caption" color="muted">
            You're offline — messages send when you're back.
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
          placeholder="Ask anything"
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
            <Chip
              label={options.webSearch === 'on' ? 'Search' : options.webSearch === 'off' ? 'No search' : 'Search'}
              icon="globe"
              selected={options.webSearch === 'on'}
              onPress={pickSearch}
              accessibilityLabel={`Web search: ${options.webSearch}`}
              accessibilityHint="Choose when to search the web"
            />
            <Chip
              label={EFFORT_LABELS[options.effort]}
              icon="brain"
              selected={options.effort !== 'auto'}
              onPress={pickEffort}
              accessibilityLabel={`Effort: ${EFFORT_LABELS[options.effort]}`}
              accessibilityHint="Choose how hard it thinks"
            />
            {options.council.length ? (
              <Chip label={`Council · ${options.council.length}`} icon="person.3" selected onPress={editCouncil} accessibilityLabel={`Council of ${options.council.map((m) => shortModelName(m, modelNames)).join(', ')}`} />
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
