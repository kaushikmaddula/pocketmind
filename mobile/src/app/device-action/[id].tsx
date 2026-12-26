import type { DeviceAction } from '@shared/protocol'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams, useNavigation } from 'expo-router'
import { useEffect, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorCopy } from '@/api/errors'
import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { DEVICE_ACTION_ICON, DEVICE_ACTION_VERB, describeAction } from '@/features/device-actions/describe'
import { ALARM_SHORTCUT, execute, report } from '@/features/device-actions/executor'
import { setPresentingDeviceAction } from '@/features/device-actions/presenting'
import { useDeviceActions } from '@/features/device-actions/store'
import { getClient } from '@/state/connection'
import { alpha, radius, useTheme } from '@/theme'

/** Confirm sheet: exactly what the phone will do, then run it natively and report back to the Brain. */
export default function DeviceActionSheet() {
  const { c } = useTheme()
  const navigation = useNavigation()
  const close = () => {
    // A notification can open this screen directly. Never dismiss a different screen after an async action.
    if (!navigation.isFocused()) return
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }
  const insets = useSafeAreaInsets()
  const { id } = useLocalSearchParams<{ id: string }>()
  const known = useDeviceActions((s) => (id ? s.byId[id] : undefined))
  const [action, setAction] = useState<DeviceAction | undefined>(known)
  const [busy, setBusy] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    setPresentingDeviceAction(true)
    return () => setPresentingDeviceAction(false)
  }, [])

  useEffect(() => {
    if (action || !id) return
    getClient()
      .deviceActions()
      .then(({ actions }) => {
        const found = actions.find((a) => a.id === id)
        if (found) {
          useDeviceActions.getState().receive([found])
          setAction(found)
        } else setMissing(true)
      })
      .catch(() => setMissing(true))
  }, [action, id])

  if (!action) {
    return (
      <View style={{ padding: 24, paddingBottom: insets.bottom + 24, gap: 12 }}>
        {missing ? (
          <>
            <AppText variant="heading">This request is gone</AppText>
            <AppText color="muted">It may have been handled on another device.</AppText>
            <Button label="Close" variant="secondary" onPress={close} />
          </>
        ) : (
          <LoadingState />
        )}
      </View>
    )
  }

  const pending = action.status === 'pending'
  const fields = describeAction(action)

  const run = async (via?: 'shortcut' | 'reminder') => {
    setBusy(via ?? 'run')
    const result = await execute(action, { alarmVia: via })
    try {
      if (result) {
        await report(action.id, result)
        void Haptics.notificationAsync(result.status === 'done' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error)
        toast(result.detail ?? (result.status === 'done' ? 'Done' : 'Not done'), result.status === 'failed' ? 'error' : 'success')
      }
      close()
    } catch (err) {
      toast(`Done on this iPhone, but the Brain wasn't told: ${errorCopy(err)}`, 'error')
      close()
    } finally {
      setBusy(null)
    }
  }

  const dismiss = async () => {
    setBusy('dismiss')
    await report(action.id, { status: 'dismissed', detail: 'Dismissed by the owner' }).catch(() => {})
    setBusy(null)
    close()
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 28, paddingBottom: insets.bottom + 20, gap: 18 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: alpha(c.accent, 0.15), alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={DEVICE_ACTION_ICON[action.kind]} size={22} color={c.accent} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText variant="small" color="muted">
            PocketMind wants to
          </AppText>
          <AppText variant="heading" accessibilityRole="header">
            {action.title}
          </AppText>
        </View>
      </View>
      <View style={{ borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.bg, padding: 14, gap: 10 }}>
        {fields.length ? (
          fields.map((f) => (
            <View key={f.label} style={{ gap: 2 }} accessible accessibilityLabel={`${f.label}: ${f.value}`}>
              <AppText variant="label" color="muted">
                {f.label}
              </AppText>
              <AppText selectable>{f.value}</AppText>
            </View>
          ))
        ) : (
          <AppText color="muted">No details.</AppText>
        )}
      </View>
      {action.kind === 'alarm' ? (
        <AppText variant="caption" color="muted">
          iOS doesn’t let apps set Clock alarms. Use a reminder with an alert, or your “{ALARM_SHORTCUT}” shortcut if you’ve made one.
        </AppText>
      ) : null}
      {pending ? (
        <View style={{ gap: 10 }}>
          {action.kind === 'alarm' ? (
            <>
              <Button label="Set reminder with alert" size="lg" block icon="alarm" loading={busy === 'reminder'} disabled={!!busy} onPress={() => void run('reminder')} />
              <Button label={`Run “${ALARM_SHORTCUT}” shortcut`} size="lg" variant="secondary" block loading={busy === 'shortcut'} disabled={!!busy} onPress={() => void run('shortcut')} />
            </>
          ) : (
            <Button label={DEVICE_ACTION_VERB[action.kind]} size="lg" block icon={DEVICE_ACTION_ICON[action.kind]} loading={busy === 'run'} disabled={!!busy} onPress={() => void run()} />
          )}
          <Button label="Not now" size="lg" variant="ghost" block loading={busy === 'dismiss'} disabled={!!busy} onPress={() => void dismiss()} />
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <AppText color="muted">{action.status === 'done' ? 'Already done.' : action.status === 'failed' ? 'This one failed.' : 'This was dismissed.'}</AppText>
          <Button label="Close" variant="secondary" onPress={close} />
        </View>
      )}
    </ScrollView>
  )
}
