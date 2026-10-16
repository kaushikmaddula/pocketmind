import type { Approval, DeviceAction } from '@shared/protocol'
import { useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { DEVICE_ACTION_ICON } from '@/features/device-actions/describe'
import { useDeviceActions } from '@/features/device-actions/store'
import { Markdown } from '@/features/markdown/markdown'
import { getClient } from '@/state/connection'
import { alpha, radius, useTheme } from '@/theme'

const RISK_LABEL: Record<Approval['risk'], string> = { read: 'Reads only', draft: 'Creates a draft', act: 'Acts for you' }

/** Inline approval: exact preview + quick approve/reject; "Review" opens the full screen with editable fields. */
export function ApprovalCard({ approval }: { approval: Approval }) {
  const { c } = useTheme()
  const qc = useQueryClient()
  const latest = qc.getQueryData<Approval[]>(queryKeys.approvals)?.find((a) => a.id === approval.id)
  const [status, setStatus] = useState<Approval['status']>(latest?.status ?? approval.status)
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)

  const decide = async (decision: 'approve' | 'reject') => {
    setBusy(decision)
    try {
      const updated = await getClient().decideApproval(approval.id, { decision })
      setStatus(updated.status)
      void Haptics.notificationAsync(decision === 'approve' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning)
      void qc.invalidateQueries({ queryKey: queryKeys.approvals })
    } catch (err) {
      toast(errorCopy(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  const pending = status === 'pending'
  return (
    <View style={{ marginTop: 10, padding: 14, gap: 10, borderRadius: radius.lg, borderCurve: 'continuous', borderWidth: 1, borderColor: pending ? alpha(c.accent, 0.5) : c.border, backgroundColor: c.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="hand.raised.fill" size={16} color={c.accent} />
        <AppText weight="600" style={{ flex: 1 }} numberOfLines={2}>
          {approval.title}
        </AppText>
      </View>
      <AppText variant="small" color="muted">
        {approval.tool} · {RISK_LABEL[approval.risk]}
      </AppText>
      <Markdown text={approval.preview} size="sm" />
      {pending ? (
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Button label="Approve" size="sm" icon="checkmark" loading={busy === 'approve'} disabled={!!busy} onPress={() => decide('approve')} />
          <Button label="Reject" size="sm" variant="secondary" loading={busy === 'reject'} disabled={!!busy} onPress={() => decide('reject')} />
          <Button label="Review & edit" size="sm" variant="ghost" onPress={() => router.push({ pathname: '/approvals/[id]', params: { id: approval.id } })} />
        </View>
      ) : (
        <AppText variant="caption" style={{ color: status === 'rejected' || status === 'failed' ? c.danger : c.success }} accessibilityLiveRegion="polite">
          {status === 'approved' ? 'Approved — running' : status === 'done' ? 'Done' : status === 'rejected' ? 'Rejected' : status === 'expired' ? 'Expired' : 'Failed'}
        </AppText>
      )}
    </View>
  )
}

/** Inline device action: what the phone will do; "Review" opens the confirm sheet. */
export function DeviceActionCard({ action }: { action: DeviceAction }) {
  const { c } = useTheme()
  const live = useDeviceActions((s) => s.byId[action.id]) ?? action
  const pending = live.status === 'pending'
  return (
    <View style={{ marginTop: 10, padding: 14, gap: 10, borderRadius: radius.lg, borderCurve: 'continuous', borderWidth: 1, borderColor: pending ? alpha(c.accent, 0.5) : c.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name={DEVICE_ACTION_ICON[live.kind]} size={16} color={c.accent} />
        <AppText weight="600" style={{ flex: 1 }} numberOfLines={2}>
          {live.title}
        </AppText>
      </View>
      {pending ? (
        <Button label="Review" size="sm" icon="iphone" style={{ alignSelf: 'flex-start' }} onPress={() => router.push({ pathname: '/device-action/[id]', params: { id: live.id } })} />
      ) : (
        <AppText variant="caption" style={{ color: live.status === 'done' ? c.success : c.muted }}>
          {live.status === 'done' ? 'Done on this iPhone' : live.status === 'failed' ? "Couldn't do it on this iPhone" : 'Dismissed'}
        </AppText>
      )}
    </View>
  )
}
