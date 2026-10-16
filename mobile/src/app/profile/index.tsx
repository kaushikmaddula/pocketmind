import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Button } from '@/components/button'
import { Segmented } from '@/components/segmented'
import { Banner, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { Markdown } from '@/features/markdown/markdown'
import { getClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

/** The "about me" document every answer starts from. Edit the Markdown, or let the interview write it. */
export default function ProfileScreen() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const profile = useQuery({ queryKey: queryKeys.profile, queryFn: () => getClient().profile() })
  const [draftState, setDraft] = useState<string | null>(null)
  const draft = draftState ?? profile.data?.markdown ?? null
  const [mode, setMode] = useState<'edit' | 'preview'>('preview')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const dirty = profile.data && draft !== null && draft !== profile.data.markdown
  const save = async () => {
    if (draft === null) return
    setSaving(true)
    setError(undefined)
    try {
      const saved = await getClient().saveProfile(draft)
      qc.setQueryData(queryKeys.profile, saved)
      toast('Profile saved', 'success')
      setMode('preview')
    } catch (err) {
      setError(errorCopy(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Profile', headerRight: () => (dirty ? <Button label="Save" size="sm" loading={saving} onPress={() => void save()} /> : null) }} />
      {profile.data === undefined ? (
        profile.error ? (
          <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
        ) : (
          <LoadingState />
        )
      ) : (
        <KeyboardAwareScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 48 }} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" bottomOffset={16}>
          <AppText variant="callout" color="muted">
            Every answer starts from this. Keep it to what matters: work, people, where you live, how you like answers.
          </AppText>
          {!profile.data.interviewDone ? (
            <View style={{ padding: 14, gap: 10, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }}>
              <AppText weight="600">Let PocketMind interview you</AppText>
              <AppText variant="callout" color="muted">
                Five short questions; it writes your profile from the answers.
              </AppText>
              <Button label="Start the interview" icon="bubble.left.and.text.bubble.right" style={{ alignSelf: 'flex-start' }} onPress={() => router.push('/profile/interview')} />
            </View>
          ) : (
            <Button label="Redo the interview" variant="secondary" icon="arrow.clockwise" onPress={() => router.push('/profile/interview')} />
          )}
          <Segmented
            label="Profile view"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'preview', label: 'Preview' },
              { value: 'edit', label: 'Edit' },
            ]}
          />
          {error ? <Banner tone="danger" icon="exclamationmark.triangle" text={error} /> : null}
          {mode === 'edit' ? (
            <TextField value={draft ?? ''} onChangeText={setDraft} lines={16} mono accessibilityLabel="Profile Markdown" autoCorrect={false} />
          ) : (
            <View style={{ padding: 16, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }}>
              {draft?.trim() ? <Markdown text={draft} /> : <AppText color="muted">Your profile is empty. Start the interview or tap Edit.</AppText>}
            </View>
          )}
          <AppText variant="small" color="muted">
            Last updated {new Date(profile.data.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
          </AppText>
        </KeyboardAwareScrollView>
      )}
    </>
  )
}
