import * as Clipboard from 'expo-clipboard'
import { router, Stack } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { AppState, View } from 'react-native'
import { Button, Chip } from '@/components/button'
import { Screen } from '@/components/screen'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { onDeviceAvailability, streamOnDevice } from '@/native/onDevice'
import { useTheme } from '@/theme'

const modes = {
  Ask: 'Answer the question clearly and concisely.',
  Rewrite: 'Rewrite the draft in clear, natural language. Preserve meaning and facts. Return only the rewrite.',
  Summarize: 'Extract the main points in a short bulleted list. Use only the text provided.',
  Actions: 'List the next actions from these notes. Only include deadlines and owners explicitly stated.',
}
const unavailable = {
  os_too_old: 'Requires iOS 26 or later on a supported iPhone.',
  device_not_eligible: 'This iPhone does not support Apple Intelligence.',
  apple_intelligence_off: 'Turn on Apple Intelligence in iPhone Settings to use this mode.',
  model_not_ready: 'The model is still downloading. Try again after it finishes.',
  unknown: 'Apple Intelligence is currently unavailable.',
  not_ios: 'This feature requires the native iPhone app.',
  sdk_missing: 'This build has no Apple Intelligence support.',
  ok: '',
}

export default function LocalWriting() {
  const { c } = useTheme()
  const [status, setStatus] = useState(onDeviceAvailability)
  const [mode, setMode] = useState<keyof typeof modes>('Ask')
  const [draft, setDraft] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const job = useRef<ReturnType<typeof streamOnDevice> | null>(null)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') setStatus(onDeviceAvailability()) })
    return () => { sub.remove(); job.current?.cancel(); job.current = null }
  }, [])
  const run = async () => {
    if (job.current || !draft.trim()) return
    setResult('')
    setError('')
    setBusy(true)
    const task = streamOnDevice(draft.trim(), { instructions: modes[mode], maxTokens: 700 }, setResult)
    job.current = task
    try {
      const output = await task.done
      if (job.current === task) setResult(output)
    } catch {
      if (job.current === task) setError('Could not finish on this iPhone. Try a shorter prompt or check Apple Intelligence in Settings.')
    } finally {
      if (job.current === task) { setBusy(false); job.current = null }
    }
  }
  return (
    <Screen>
      <Stack.Screen options={{ headerRight: () => <Button label="Done" size="sm" variant="ghost" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} /> }} />
      <View style={{ gap: 8 }}>
        <AppText variant="title">Private scratchpad</AppText>
        <AppText color="muted" variant="callout">Apple Intelligence runs on this iPhone. Nothing here goes to your Brain, OpenRouter or Exa. Closing this sheet clears your text.</AppText>
      </View>
      {!status.available ? <AppText>{unavailable[status.reason]}</AppText> : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(Object.keys(modes) as (keyof typeof modes)[]).map((m) => <Chip key={m} label={m} selected={mode === m} onPress={() => { if (!busy) setMode(m) }} />)}
          </View>
          <TextField accessibilityLabel="Private text" placeholder={mode === 'Ask' ? 'Ask a question…' : 'Paste or type your text…'} lines={5} maxLength={3600} editable={!busy} value={draft} onChangeText={setDraft} error={error} />
          {busy ? <Button label="Stop" icon="stop.fill" onPress={() => { job.current?.cancel(); job.current = null; setBusy(false) }} /> : <Button label={mode} block disabled={!draft.trim()} onPress={() => void run()} />}
          {result ? (
            <View style={{ backgroundColor: c.surface, borderRadius: 20, padding: 18, gap: 12 }}>
              <AppText selectable>{result}</AppText>
              <Button label="Copy" icon="doc.on.doc" variant="secondary" onPress={() => void Clipboard.setStringAsync(result).then(() => toast('Copied'))} />
            </View>
          ) : null}
        </>
      )}
    </Screen>
  )
}
