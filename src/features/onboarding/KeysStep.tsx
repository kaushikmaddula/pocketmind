import { useCallback, useEffect, useState } from 'react'
import { Button, toast } from '@/components/ui'
import { PROVIDER_IDS, PROVIDERS, type ApiKeys, type ProviderId } from '@/lib/types'
import { useKeyboardOpen } from '@/lib/viewport'
import { ApiKeyField, GetKeyLink } from '@/features/settings/ApiKeyField'
import { useKeyCheck, type KeyStatus } from '@/features/settings/useKeyCheck'
import { finishOnboarding } from './finishOnboarding'
import { StepBody, StepFooter, StepHeading } from './StepLayout'

function KeyCard({ provider, onStatus }: { provider: ProviderId; onStatus(provider: ProviderId, status: KeyStatus): void }) {
  const [value, setValue] = useState('')
  const { status, check, onEdit } = useKeyCheck(provider)

  useEffect(() => onStatus(provider, status), [provider, status, onStatus])

  return (
    <section className="rounded-2xl bg-surface px-4 pt-3 pb-4">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{PROVIDERS[provider].name}</h2>
        <GetKeyLink provider={provider} />
      </div>
      {provider === 'openrouter' && (
        <p className="mt-0.5 mb-1 inline-flex rounded-full bg-accent/15 px-2.5 py-0.5 text-[12px] font-medium text-accent">
          Recommended — one key, hundreds of models
        </p>
      )}
      <div className="mt-2">
        <ApiKeyField
          provider={provider}
          value={value}
          status={status}
          onChange={(v) => {
            setValue(v)
            onEdit(v)
          }}
          onCheck={(v, opts) => void check(v, opts)}
        />
      </div>
    </section>
  )
}

export function KeysStep({ onDone }: { onDone(): void }) {
  const [statuses, setStatuses] = useState<Partial<Record<ProviderId, KeyStatus>>>({})
  const [saving, setSaving] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const keyboardOpen = useKeyboardOpen()
  const onStatus = useCallback((p: ProviderId, s: KeyStatus) => setStatuses((prev) => ({ ...prev, [p]: s })), [])

  const validKeys: ApiKeys = {}
  for (const p of PROVIDER_IDS) {
    const s = statuses[p]
    if (s?.state === 'valid') validKeys[p] = s.key
  }
  const validCount = Object.keys(validKeys).length
  const checking = PROVIDER_IDS.some((p) => statuses[p]?.state === 'checking')

  const finish = async () => {
    setSaving(true)
    try {
      const { catalogFailed } = await finishOnboarding(validKeys)
      if (catalogFailed) toast('Couldn’t load the model list yet. You can refresh it in Settings.', { kind: 'error' })
      onDone()
    } catch {
      toast('Couldn’t save your keys. Please try again.', { kind: 'error' })
      setSaving(false)
    }
  }

  // Tapping Continue blurs a field and starts a check; wait for it instead of dropping that key.
  useEffect(() => {
    if (!waiting || checking) return
    setWaiting(false)
    if (validCount > 0) void finish()
  })

  return (
    <>
      <StepBody>
        <StepHeading title="Add your keys" subtitle="Add at least one. Keys are checked with their provider and saved only on this device." />
        <div className="flex flex-col gap-3 pb-4">
          {PROVIDER_IDS.map((p) => (
            <KeyCard key={p} provider={p} onStatus={onStatus} />
          ))}
        </div>
      </StepBody>
      <StepFooter>
        <Button block size="lg" loading={saving || waiting} disabled={validCount === 0 && !checking} onClick={() => setWaiting(true)}>
          {saving ? 'Loading models…' : 'Continue'}
        </Button>
        {!saving && validCount === 0 && !keyboardOpen && <p className="text-center text-[13px] text-muted">Connect at least one provider to continue.</p>}
      </StepFooter>
    </>
  )
}
