import { useCallback, useEffect, useState } from 'react'
import { CircleCheck, KeyRound } from 'lucide-react'
import { Button, ListGroup, ListRow, Sheet, toast } from '@/components/ui'
import { maskKey } from '@/lib/format'
import { getOpenRouterCredits } from '@/lib/providers'
import { setApiKey } from '@/lib/settings'
import { PROVIDER_IDS, PROVIDERS, type ProviderId, type Settings } from '@/lib/types'
import { ApiKeyField, GetKeyLink } from './ApiKeyField'
import { syncCatalog } from './catalogSync'
import { formatCredits, useKeyCheck } from './useKeyCheck'

function useOpenRouterCredits(key: string | undefined): number | undefined {
  const [credits, setCredits] = useState<{ key: string; usd?: number }>()
  useEffect(() => {
    if (!key) return
    let cancelled = false
    getOpenRouterCredits(key)
      .then((usd) => !cancelled && setCredits({ key, usd }))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [key])
  return credits && credits.key === key ? credits.usd : undefined
}

async function afterKeyChange(message: string) {
  toast(message, { kind: 'success' })
  const { ok } = await syncCatalog()
  if (!ok) toast('Couldn’t refresh the model list. Try again from Models.', { kind: 'error' })
}

export function KeysSection({ settings }: { settings: Settings }) {
  const [provider, setProvider] = useState<ProviderId>('openrouter')
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const credits = useOpenRouterCredits(settings.keys.openrouter)

  return (
    <>
      <ListGroup title="API keys" footer="Keys are checked with their provider before they’re saved.">
        {PROVIDER_IDS.map((p) => {
          const key = settings.keys[p]
          return (
            <ListRow
              key={p}
              icon={key ? <CircleCheck className="size-5 text-success" /> : <KeyRound className="size-5 text-muted" />}
              label={PROVIDERS[p].name}
              description={key ? `Connected · ${maskKey(key)}` : 'Not set'}
              detail={p === 'openrouter' && key && credits !== undefined ? `${formatCredits(credits)} left` : undefined}
              onClick={() => {
                setProvider(p)
                setOpen(true)
              }}
            />
          )
        })}
      </ListGroup>
      <KeySheet provider={provider} open={open} currentKey={settings.keys[provider]} onClose={close} />
    </>
  )
}

function KeySheet({ provider, open, currentKey, onClose }: { provider: ProviderId; open: boolean; currentKey?: string; onClose(): void }) {
  const { name } = PROVIDERS[provider]
  const [value, setValue] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [saving, setSaving] = useState(false)
  const { status, check, onEdit, reset } = useKeyCheck(provider)

  useEffect(() => {
    if (!open) return
    setValue('')
    setConfirmRemove(false)
    reset()
  }, [open, provider, reset])

  const save = async () => {
    setSaving(true)
    try {
      const result = await check(value)
      if (result.state !== 'valid') return
      await setApiKey(provider, result.key)
      onClose()
      void afterKeyChange(`${name} ${currentKey ? 'key replaced' : 'connected'}`)
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setSaving(true)
    try {
      await setApiKey(provider, undefined)
      onClose()
      void afterKeyChange(`${name} key removed`)
    } finally {
      setSaving(false)
    }
  }

  const footer = confirmRemove ? (
    <div className="flex flex-col gap-2">
      <p className="pb-1 text-[14px] leading-snug text-muted">Remove your {name} key? Its models disappear from the picker. Your chats are kept.</p>
      <Button variant="destructive" block loading={saving} onClick={remove}>
        Remove key
      </Button>
      <Button variant="secondary" block disabled={saving} onClick={() => setConfirmRemove(false)}>
        Cancel
      </Button>
    </div>
  ) : (
    <div className="flex flex-col gap-2">
      <Button block loading={saving} disabled={!value.trim()} onClick={save}>
        {currentKey ? 'Replace key' : 'Save key'}
      </Button>
      {currentKey && (
        <Button variant="danger" block onClick={() => setConfirmRemove(true)}>
          Remove key
        </Button>
      )}
    </div>
  )

  return (
    <Sheet open={open} onClose={onClose} title={`${name} key`} footer={footer}>
      <div className="flex flex-col gap-1.5 px-4 pb-2">
        <div className="flex items-center justify-between gap-2 px-1 text-[14px] text-muted">
          <span className="min-w-0 truncate">
            {currentKey ? (
              <>
                Current: <span className="font-mono">{maskKey(currentKey)}</span>
              </>
            ) : (
              'No key yet'
            )}
          </span>
          <GetKeyLink provider={provider} />
        </div>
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
    </Sheet>
  )
}
