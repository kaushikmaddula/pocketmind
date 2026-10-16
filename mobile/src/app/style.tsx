import type { StyleCard } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Button, IconButton } from '@/components/button'
import { Banner, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { getClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

type Draft = Pick<StyleCard, 'rules' | 'examples'>

/** The learned answer-style guide (from 👍/👎 and edits). The owner can tidy it by hand. */
export default function StyleScreen() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const style = useQuery({ queryKey: queryKeys.style, queryFn: () => getClient().style() })
  const [draftState, setDraftState] = useState<Draft | null>(null)
  const draft = draftState ?? (style.data ? { rules: style.data.rules, examples: style.data.examples } : null)
  const setDraft = (update: (d: Draft | null) => Draft | null) => setDraftState(update(draft))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const dirty = !!style.data && !!draft && JSON.stringify(draft) !== JSON.stringify({ rules: style.data.rules, examples: style.data.examples })

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setError(undefined)
    try {
      const saved = await getClient().saveStyle({ rules: draft.rules.map((r) => r.trim()).filter(Boolean), examples: draft.examples.filter((e) => e.good.trim()) })
      qc.setQueryData(queryKeys.style, saved)
      setDraftState(null)
      toast('Style card saved', 'success')
    } catch (err) {
      setError(errorCopy(err))
    } finally {
      setSaving(false)
    }
  }

  const setRule = (i: number, v: string) => setDraft((d) => d && { ...d, rules: d.rules.map((r, j) => (j === i ? v : r)) })
  const setExample = (i: number, patch: Partial<Draft['examples'][number]>) => setDraft((d) => d && { ...d, examples: d.examples.map((e, j) => (j === i ? { ...e, ...patch } : e)) })

  return (
    <>
      <Stack.Screen options={{ title: 'Style card', headerRight: () => (dirty ? <Button label="Save" size="sm" loading={saving} onPress={() => void save()} /> : null) }} />
      {!draft ? (
        style.error ? (
          <ErrorState error={style.error} onRetry={() => void style.refetch()} />
        ) : (
          <LoadingState />
        )
      ) : (
        <KeyboardAwareScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 20, paddingBottom: 48 }} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" bottomOffset={16}>
          <AppText variant="callout" color="muted">
            PocketMind learns how you like answers from your 👍/👎 and edits. These rules go into every answer.
          </AppText>
          {error ? <Banner tone="danger" icon="exclamationmark.triangle" text={error} /> : null}
          <View style={{ gap: 10 }}>
            <AppText variant="label" color="muted" accessibilityRole="header">
              Rules
            </AppText>
            {draft.rules.map((rule, i) => (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ flex: 1 }}>
                  <TextField value={rule} onChangeText={(v) => setRule(i, v)} accessibilityLabel={`Rule ${i + 1}`} />
                </View>
                <IconButton label={`Remove rule ${i + 1}`} icon="minus.circle" color={c.danger} onPress={() => setDraft((d) => d && { ...d, rules: d.rules.filter((_, j) => j !== i) })} />
              </View>
            ))}
            <Button label="Add a rule" variant="secondary" icon="plus" onPress={() => setDraft((d) => d && { ...d, rules: [...d.rules, ''] })} />
          </View>
          <View style={{ gap: 10 }}>
            <AppText variant="label" color="muted" accessibilityRole="header">
              Examples
            </AppText>
            {draft.examples.map((ex, i) => (
              <View key={i} style={{ padding: 12, gap: 10, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }}>
                <TextField label="Good" value={ex.good} onChangeText={(v) => setExample(i, { good: v })} lines={2} />
                <TextField label="Bad (optional)" value={ex.bad ?? ''} onChangeText={(v) => setExample(i, { bad: v || undefined })} lines={2} />
                <TextField label="Why (optional)" value={ex.note ?? ''} onChangeText={(v) => setExample(i, { note: v || undefined })} />
                <Button label="Remove example" variant="danger" size="sm" onPress={() => setDraft((d) => d && { ...d, examples: d.examples.filter((_, j) => j !== i) })} />
              </View>
            ))}
            <Button label="Add an example" variant="secondary" icon="plus" onPress={() => setDraft((d) => d && { ...d, examples: [...d.examples, { good: '' }] })} />
          </View>
        </KeyboardAwareScrollView>
      )}
    </>
  )
}
