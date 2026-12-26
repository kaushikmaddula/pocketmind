import { useQueryClient } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FlatList, TextInput, View } from 'react-native'
import { KeyboardStickyView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { applyStreamEvent, newTurn } from '@/api/reducer'
import { IconButton } from '@/components/button'
import { WaitingDot } from '@/components/motion'
import { Banner } from '@/components/states'
import { AppText } from '@/components/text'
import { Markdown } from '@/features/markdown/markdown'
import { getClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

interface Line {
  id: string
  role: 'user' | 'assistant'
  text: string
  streaming?: boolean
}

/** The "about me" interview: the Brain asks, the owner answers; it writes the profile at the end. */
export default function InterviewScreen() {
  const { c, dark } = useTheme()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const [lines, setLines] = useState<Line[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const retryAnswer = useRef<string | undefined>(undefined)
  const [error, setError] = useState<string>()
  const list = useRef<FlatList<Line>>(null)
  const abort = useRef<AbortController | null>(null)

  const ask = useCallback(
    async (answer?: string, retry = false) => {
      retryAnswer.current = answer
      setBusy(true)
      setError(undefined)
      const id = `a-${Date.now()}`
      setLines((l) => [...l, ...(answer && !retry ? [{ id: `u-${Date.now()}`, role: 'user' as const, text: answer }] : []), { id, role: 'assistant', text: '', streaming: true }])
      abort.current = new AbortController()
      let turn = newTurn('interview', id)
      try {
        for await (const e of getClient().interview(answer, abort.current.signal)) {
          turn = applyStreamEvent(turn, e)
          const shown = turn.message.text
          setLines((l) => l.map((x) => (x.id === id ? { ...x, text: shown, streaming: !turn.finished } : x)))
          if (e.event.type === 'memory') setDone(true)
        }
        if (turn.error) setError(turn.error.message)
      } catch (err) {
        setError(errorCopy(err))
        setLines((l) => l.filter((x) => x.id !== id || x.text))
      } finally {
        setLines((l) => l.map((x) => (x.id === id ? { ...x, streaming: false } : x)))
        setBusy(false)
        void qc.invalidateQueries({ queryKey: queryKeys.profile })
        requestAnimationFrame(() => list.current?.scrollToEnd({ animated: true }))
      }
    },
    [qc],
  )

  useEffect(() => {
    // first question once the screen is up
    const t = setTimeout(() => void ask(), 0)
    return () => {
      clearTimeout(t)
      abort.current?.abort()
    }
  }, [ask])

  const send = () => {
    const t = text.trim()
    if (!t || busy) return
    setText('')
    void ask(t)
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: 'About you' }} />
      <FlatList
        ref={list}
        data={lines}
        keyExtractor={(l) => l.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 140 }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
        keyboardDismissMode="interactive"
        ListFooterComponent={error ? <Banner tone="danger" icon="exclamationmark.triangle" text={error} actionLabel="Retry" onAction={() => void ask(retryAnswer.current, true)} /> : done ? <Banner tone="accent" icon="checkmark.circle" text="Done — your profile is updated. Review it in Profile." /> : undefined}
        renderItem={({ item }) =>
          item.role === 'user' ? (
            <View style={{ alignSelf: 'flex-end', maxWidth: '85%', paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.xl, backgroundColor: c.surface }}>
              <AppText>{item.text}</AppText>
            </View>
          ) : item.text ? (
            <Markdown text={item.text} streaming={item.streaming} />
          ) : (
            <WaitingDot />
          )
        }
      />
      <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom }} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
        <View style={{ paddingHorizontal: 10, paddingTop: 6, paddingBottom: insets.bottom + 8, backgroundColor: c.bg }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, paddingLeft: 16, paddingRight: 4, paddingVertical: 4, borderRadius: radius.composer, backgroundColor: dark ? c.surface : c.bg, borderWidth: dark ? 0 : 1, borderColor: c.border }}>
            <TextInput
              value={text}
              onChangeText={setText}
              multiline
              placeholder={done ? 'Add anything else…' : 'Your answer'}
              placeholderTextColor={c.muted}
              accessibilityLabel="Your answer"
              selectionColor={c.accent}
              style={{ flex: 1, color: c.text, fontSize: 16, lineHeight: 22, maxHeight: 140, paddingVertical: 10 }}
            />
            <IconButton label="Send answer" icon="arrow.up" variant="accent" disabled={!text.trim() || busy} onPress={send} style={{ backgroundColor: text.trim() && !busy ? c.text : c.surface2 }} color={text.trim() && !busy ? c.bg : c.muted} />
          </View>
        </View>
      </KeyboardStickyView>
    </View>
  )
}
