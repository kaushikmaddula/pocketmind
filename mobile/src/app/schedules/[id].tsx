import type { Schedule } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import type { ScheduleInput } from '@/api/client'
import { errorCopy } from '@/api/errors'
import { queryKeys, useAssistants } from '@/api/queries'
import { Button } from '@/components/button'
import { ListGroup, ListRow, SwitchRow } from '@/components/list'
import { confirm, showMenu } from '@/components/menu'
import { Stepper, TimePicker } from '@/components/pickers'
import { Segmented } from '@/components/segmented'
import { Banner, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { buildCron, DAY_NAMES, DEFAULT_SCHEDULE, describeCron, isValidCron, parseCron, type FriendlySchedule, type Frequency } from '@/features/schedules/cron'
import { SCHEDULE_KIND } from '@/features/schedules/kinds'
import { getClient } from '@/state/connection'
import { alpha, radius, useTheme } from '@/theme'

const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekly', label: 'Some days' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'hourly', label: 'Every hour' },
  { value: 'every_hours', label: 'Every few hours' },
]

const BLANK: ScheduleInput = { title: '', kind: 'prompt', cron: buildCron(DEFAULT_SCHEDULE), prompt: '', enabled: true, notify: true }

function toInput(s: Schedule): ScheduleInput {
  const { id: _i, createdAt: _c, lastRunAt: _l, nextRunAt: _n, lastResult: _r, ...rest } = s
  return rest
}

/** Create/edit a schedule with a friendly time picker that writes the cron; raw cron is kept for anything custom. */
export default function ScheduleEditor() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const { id } = useLocalSearchParams<{ id: string }>()
  const isNew = id === 'new'
  const schedules = useQuery({ queryKey: queryKeys.schedules, queryFn: async () => (await getClient().schedules()).schedules, enabled: !isNew })
  const assistants = useAssistants()
  const existing = schedules.data?.find((s) => s.id === id)
  // edits live in state; until the first edit the form shows the saved schedule
  const [draftState, setDraft] = useState<ScheduleInput | null>(isNew ? BLANK : null)
  const [friendlyState, setFriendly] = useState<FriendlySchedule | null>(isNew ? DEFAULT_SCHEDULE : null)
  const [customState, setCustom] = useState<boolean | null>(null)
  const draft = draftState ?? (existing ? toInput(existing) : null)
  const parsed = existing ? parseCron(existing.cron) : null
  const friendly = friendlyState ?? (existing ? (parsed ?? DEFAULT_SCHEDULE) : null)
  const custom = customState ?? (!!existing && !parsed)
  const [busy, setBusy] = useState<'save' | 'run' | null>(null)
  const [error, setError] = useState<string>()

  if (!draft || !friendly) {
    if (schedules.error) return <ErrorState error={schedules.error} onRetry={() => void schedules.refetch()} />
    if (schedules.data && !existing) return <ErrorState error={new Error('That schedule no longer exists.')} />
    return <LoadingState />
  }

  const set = (patch: Partial<ScheduleInput>) => setDraft({ ...draft, ...patch })
  const setF = (patch: Partial<FriendlySchedule>) => {
    const next = { ...friendly, ...patch }
    setFriendly(next)
    setDraft({ ...draft, cron: buildCron(next) })
  }
  const cronOk = isValidCron(draft.cron)
  const canSave = !!draft.title.trim() && !!draft.prompt.trim() && cronOk && (draft.kind !== 'watch' || !!draft.condition?.trim())

  const save = async () => {
    setBusy('save')
    setError(undefined)
    try {
      const body = { ...draft, title: draft.title.trim(), prompt: draft.prompt.trim(), cron: draft.cron.trim() }
      const saved: Schedule = isNew ? await getClient().createSchedule(body) : await getClient().updateSchedule(id, body)
      await qc.invalidateQueries({ queryKey: queryKeys.schedules })
      toast(isNew ? 'Schedule created' : 'Saved', 'success')
      if (isNew) router.replace({ pathname: '/schedules/[id]', params: { id: saved.id } })
    } catch (err) {
      setError(errorCopy(err))
    } finally {
      setBusy(null)
    }
  }

  const runNow = async () => {
    setBusy('run')
    try {
      const res = await getClient().runSchedule(id)
      void qc.invalidateQueries({ queryKey: queryKeys.tasks })
      toast('Running now — see Tasks', 'success')
      if (res.taskId) router.push({ pathname: '/tasks/[id]', params: { id: res.taskId } })
    } catch (err) {
      toast(errorCopy(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  const assistant = assistants.data?.find((a) => a.id === draft.assistantId)

  return (
    <KeyboardAwareScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 64 }} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" bottomOffset={16}>
      <Stack.Screen options={{ title: isNew ? 'New schedule' : 'Schedule', headerRight: () => <Button label="Save" size="sm" loading={busy === 'save'} disabled={!canSave || !!busy} onPress={() => void save()} /> }} />
      {error ? <Banner tone="danger" icon="exclamationmark.triangle" text={error} /> : null}
      <TextField label="Name" value={draft.title} onChangeText={(v) => set({ title: v })} placeholder="Morning briefing" />
      <View style={{ gap: 8 }}>
        <Segmented label="Kind" value={draft.kind} onChange={(kind) => set({ kind })} options={(Object.keys(SCHEDULE_KIND) as Schedule['kind'][]).map((k) => ({ value: k, label: SCHEDULE_KIND[k].label }))} />
        <AppText variant="caption" color="muted" style={{ paddingHorizontal: 4 }}>
          {SCHEDULE_KIND[draft.kind].hint}
        </AppText>
      </View>
      <TextField label={draft.kind === 'watch' ? 'What to check' : 'What to do'} value={draft.prompt} onChangeText={(v) => set({ prompt: v })} lines={4} placeholder={draft.kind === 'watch' ? 'Check the iPhone 17 Pro price on Amazon.in and Flipkart' : 'Summarise my calendar and important email'} />
      {draft.kind === 'watch' ? <TextField label="Tell me only when…" value={draft.condition ?? ''} onChangeText={(v) => set({ condition: v })} placeholder="the price is below ₹1,10,000" hint="In plain words. Nothing is sent until it's true." /> : null}

      <View style={{ gap: 12 }}>
        <AppText variant="label" color="muted" style={{ paddingHorizontal: 4 }} accessibilityRole="header">
          When
        </AppText>
        {custom ? (
          <View style={{ gap: 8 }}>
            <TextField label="Cron (minute hour day month weekday)" value={draft.cron} onChangeText={(v) => set({ cron: v })} mono autoCapitalize="none" autoCorrect={false} error={cronOk ? undefined : 'Use 5 fields, e.g. 30 7 * * *'} hint={cronOk ? describeCron(draft.cron) : undefined} />
            <Button label="Use the simple picker" variant="ghost" size="sm" style={{ alignSelf: 'flex-start' }} onPress={() => (setCustom(false), setF({}))} />
          </View>
        ) : (
          <View style={{ padding: 14, gap: 14, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel="How often">
              {FREQUENCIES.map((f) => {
                const on = friendly.frequency === f.value
                return (
                  <Pressable
                    key={f.value}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on, checked: on }}
                    onPress={() => {
                      void Haptics.selectionAsync()
                      setF({ frequency: f.value })
                    }}
                    style={{ minHeight: 36, paddingHorizontal: 12, borderRadius: 18, justifyContent: 'center', backgroundColor: on ? alpha(c.accent, 0.16) : c.surface2 }}
                  >
                    <AppText variant="callout" style={{ color: on ? c.accent : c.text }} weight={on ? '600' : '400'}>
                      {f.label}
                    </AppText>
                  </Pressable>
                )
              })}
            </View>
            {friendly.frequency === 'weekly' ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 4 }}>
                {DAY_NAMES.map((d, i) => {
                  const on = friendly.days.includes(i)
                  return (
                    <Pressable
                      key={d}
                      accessibilityRole="checkbox"
                      accessibilityLabel={d}
                      accessibilityState={{ checked: on }}
                      onPress={() => setF({ days: on ? friendly.days.filter((x) => x !== i) : [...friendly.days, i] })}
                      style={{ flex: 1, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? c.text : c.surface2 }}
                    >
                      <AppText variant="caption" weight="600" style={{ color: on ? c.bg : c.text }} maxFontSizeMultiplier={1.3}>
                        {d.slice(0, 2)}
                      </AppText>
                    </Pressable>
                  )
                })}
              </View>
            ) : null}
            {friendly.frequency === 'monthly' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <AppText>Day of the month</AppText>
                <Stepper label="Day of the month" value={friendly.dayOfMonth} min={1} max={28} onChange={(v) => setF({ dayOfMonth: v })} />
              </View>
            ) : null}
            {friendly.frequency === 'every_hours' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <AppText>Every</AppText>
                <Stepper label="Hours between runs" value={friendly.everyHours} min={2} max={12} format={(v) => `${v} h`} onChange={(v) => setF({ everyHours: v })} />
              </View>
            ) : null}
            {friendly.frequency === 'hourly' || friendly.frequency === 'every_hours' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <AppText>At minute</AppText>
                <Stepper label="Minute past the hour" value={friendly.minute} min={0} max={55} step={5} format={(v) => `:${String(v).padStart(2, '0')}`} onChange={(v) => setF({ minute: v })} />
              </View>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <AppText>Time</AppText>
                <TimePicker label="Time" hour={friendly.hour} minute={friendly.minute} onChange={(hour, minute) => setF({ hour, minute })} />
              </View>
            )}
            <AppText variant="caption" color="muted" accessibilityLiveRegion="polite">
              {describeCron(draft.cron)} (your Brain’s timezone)
            </AppText>
          </View>
        )}
        {!custom ? <Button label="Advanced: edit as cron" variant="ghost" size="sm" style={{ alignSelf: 'flex-start' }} onPress={() => setCustom(true)} /> : null}
      </View>

      <ListGroup>
        <ListRow
          icon="person.2"
          label="Assistant"
          detail={assistant ? `${assistant.emoji} ${assistant.name}` : 'Default'}
          onPress={() =>
            showMenu([{ label: 'Default', onPress: () => set({ assistantId: undefined }) }, ...(assistants.data ?? []).map((a) => ({ label: `${a.emoji} ${a.name}`, onPress: () => set({ assistantId: a.id }) }))], { title: 'Who runs it?' })
          }
        />
        <SwitchRow label="Notify me" description="A push notification with the result" value={draft.notify} onValueChange={(v) => set({ notify: v })} icon="bell" />
        <SwitchRow label="On" value={draft.enabled} onValueChange={(v) => set({ enabled: v })} icon="power" />
      </ListGroup>

      {!isNew ? (
        <View style={{ gap: 10 }}>
          <Button label="Run now" icon="play.fill" variant="secondary" loading={busy === 'run'} disabled={!!busy} onPress={() => void runNow()} />
          {existing?.lastResult ? <Banner icon="clock" text={`Last result: ${existing.lastResult}`} /> : null}
          <Button
            label="Delete schedule"
            variant="danger"
            onPress={() =>
              confirm('Delete this schedule?', draft.title, 'Delete', async () => {
                try {
                  await getClient().deleteSchedule(id)
                  await qc.invalidateQueries({ queryKey: queryKeys.schedules })
                  router.back()
                } catch (err) {
                  setError(errorCopy(err))
                }
              })
            }
          />
        </View>
      ) : null}
    </KeyboardAwareScrollView>
  )
}
