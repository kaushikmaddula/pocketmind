import type { Approval } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router, Stack, useLocalSearchParams, useNavigation } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Button } from '@/components/button'
import { ListGroup, SwitchRow } from '@/components/list'
import { Banner, EmptyState, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { Markdown } from '@/features/markdown/markdown'
import { ago } from '@/features/tasks/format'
import { getClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

const RISK: Record<Approval['risk'], { label: string; text: string }> = {
  read: { label: 'Reads only', text: 'It only looks at information.' },
  draft: { label: 'Creates a draft', text: 'Nothing is sent; you can still change it.' },
  act: { label: 'Acts for you', text: 'This sends, posts or changes something for real.' },
}

const fieldLabel = (k: string) => k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ')

/** One approval: exactly what will happen, editable fields, approve / reject, and "always allow this tool". */
export default function ApprovalScreen() {
  const { c } = useTheme()
  const navigation = useNavigation()
  const close = () => {
    // A notification can open this screen directly. Never dismiss a different screen after an async action.
    if (!navigation.isFocused()) return
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }
  const qc = useQueryClient()
  const { id } = useLocalSearchParams<{ id: string }>()
  const list = useQuery({ queryKey: queryKeys.approvals, queryFn: async () => (await getClient().approvals()).approvals })
  const approval = list.data?.find((a) => a.id === id)
  const [editsState, setEdits] = useState<Record<string, string> | null>(null)
  const edits = editsState ?? approval?.editable ?? {}
  const [always, setAlways] = useState(false)
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [error, setError] = useState<string>()

  if (!approval) {
    if (list.error) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />
    if (list.data) {
      return (
        <EmptyState
          icon="tray"
          title="Approval no longer available"
          text="This request may already have been handled."
          action={<Button label="Close" variant="secondary" onPress={close} />}
        />
      )
    }
    return <LoadingState />
  }

  const pending = approval.status === 'pending'
  const changed = Object.fromEntries(Object.entries(edits).filter(([k, v]) => v !== approval.editable?.[k]))

  const decide = async (decision: 'approve' | 'reject') => {
    setBusy(decision)
    setError(undefined)
    try {
      const updated = await getClient().decideApproval(approval.id, { decision, edits: decision === 'approve' && Object.keys(changed).length ? changed : undefined, always: decision === 'approve' && always ? true : undefined })
      qc.setQueryData<Approval[]>(queryKeys.approvals, (l) => l?.map((a) => (a.id === updated.id ? updated : a)))
      void qc.invalidateQueries({ queryKey: queryKeys.approvals })
      if (always) void qc.invalidateQueries({ queryKey: queryKeys.settings })
      void Haptics.notificationAsync(decision === 'approve' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning)
      toast(decision === 'approve' ? 'Approved' : 'Rejected', decision === 'approve' ? 'success' : 'info')
      close()
    } catch (err) {
      setError(errorCopy(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <KeyboardAwareScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 20, paddingBottom: 64 }} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" bottomOffset={16}>
      <Stack.Screen options={{ title: pending ? 'Approve?' : 'Approval' }} />
      <View style={{ gap: 6 }}>
        <AppText variant="heading" accessibilityRole="header">
          {approval.title}
        </AppText>
        <AppText variant="caption" color="muted">
          {approval.tool} · {RISK[approval.risk].label} · {ago(approval.createdAt)}
        </AppText>
      </View>
      <Banner icon={approval.risk === 'act' ? 'exclamationmark.shield' : 'info.circle'} text={RISK[approval.risk].text} tone={approval.risk === 'act' ? 'accent' : 'neutral'} />
      <View style={{ padding: 16, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }}>
        <Markdown text={approval.preview} />
      </View>
      {Object.keys(edits).length ? (
        <View style={{ gap: 14 }}>
          <AppText variant="label" color="muted" accessibilityRole="header">
            {pending ? 'You can change these before approving' : 'Details'}
          </AppText>
          {Object.entries(edits).map(([k, v]) => (
            <TextField key={k} label={fieldLabel(k)} value={v} editable={pending} onChangeText={(t) => setEdits({ ...edits, [k]: t })} lines={v.length > 60 || v.includes('\n') ? 6 : undefined} autoCapitalize={k === 'to' || k === 'email' ? 'none' : 'sentences'} />
          ))}
        </View>
      ) : null}
      {error ? <Banner tone="danger" icon="exclamationmark.triangle" text={error} /> : null}
      {pending ? (
        <>
          <ListGroup footer={`From now on, ${approval.tool} runs without asking. You can undo this in Settings → Auto-approve.`}>
            <SwitchRow label={`Always allow ${approval.tool}`} value={always} onValueChange={setAlways} />
          </ListGroup>
          <View style={{ gap: 10 }}>
            <Button label={Object.keys(changed).length ? 'Approve with changes' : 'Approve'} size="lg" block icon="checkmark" loading={busy === 'approve'} disabled={!!busy} onPress={() => void decide('approve')} />
            <Button label="Reject" size="lg" variant="secondary" block loading={busy === 'reject'} disabled={!!busy} onPress={() => void decide('reject')} />
          </View>
        </>
      ) : (
        <View style={{ gap: 6 }}>
          <AppText weight="600" style={{ color: approval.status === 'rejected' || approval.status === 'failed' ? c.danger : c.success }}>
            {approval.status.charAt(0).toUpperCase() + approval.status.slice(1)}
            {approval.decidedAt ? ` · ${ago(approval.decidedAt)}` : ''}
          </AppText>
          {approval.result ? <AppText selectable>{approval.result}</AppText> : null}
        </View>
      )}
    </KeyboardAwareScrollView>
  )
}
