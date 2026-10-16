import { Stack } from 'expo-router'
import { useState } from 'react'
import { Button } from '@/components/button'
import { Screen } from '@/components/screen'
import { QueryBoundary } from '@/components/states'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { useSettings } from '@/features/settings/use-settings'

const parse = (s: string) => {
  const n = Number(s.replace(/[^0-9.]/g, ''))
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

/** Spending caps (USD) the Brain enforces: per day, per month and per background task. */
export default function BudgetScreen() {
  const { query, settings, patch } = useSettings()
  const [formState, setForm] = useState<{ daily: string; monthly: string; task: string } | null>(null)
  const form = formState ?? (settings ? { daily: String(settings.budget.dailyUsd), monthly: String(settings.budget.monthlyUsd), task: String(settings.budget.perTaskUsd) } : null)
  const [saving, setSaving] = useState(false)

  const values = form ? { dailyUsd: parse(form.daily), monthlyUsd: parse(form.monthly), perTaskUsd: parse(form.task) } : null
  const valid = !!values && Object.values(values).every((v) => !Number.isNaN(v)) && values.dailyUsd <= values.monthlyUsd
  const dirty = !!settings && !!values && (values.dailyUsd !== settings.budget.dailyUsd || values.monthlyUsd !== settings.budget.monthlyUsd || values.perTaskUsd !== settings.budget.perTaskUsd)

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Budget' }} />
      <AppText variant="callout" color="muted">
        When a cap is reached the Brain stops spending and tells you. Amounts are in US dollars (what model providers charge).
      </AppText>
      <QueryBoundary query={query}>
        {() =>
          form ? (
            <>
              <TextField label="Per day ($)" value={form.daily} onChangeText={(v) => setForm({ ...form, daily: v })} keyboardType="decimal-pad" error={Number.isNaN(parse(form.daily)) ? 'Enter a number' : undefined} />
              <TextField label="Per month ($)" value={form.monthly} onChangeText={(v) => setForm({ ...form, monthly: v })} keyboardType="decimal-pad" error={values && values.dailyUsd > values.monthlyUsd ? 'Must be at least the daily cap' : undefined} />
              <TextField label="Per background task ($)" value={form.task} onChangeText={(v) => setForm({ ...form, task: v })} keyboardType="decimal-pad" hint="Research and agent tasks stop at this amount." />
              <Button
                label="Save caps"
                disabled={!valid || !dirty}
                loading={saving}
                onPress={async () => {
                  if (!values) return
                  setSaving(true)
                  if (await patch({ budget: values })) toast('Budget saved', 'success')
                  setSaving(false)
                }}
              />
            </>
          ) : null
        }
      </QueryBoundary>
    </Screen>
  )
}
