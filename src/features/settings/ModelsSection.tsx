import { useCallback, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Cpu, RefreshCw, WandSparkles } from 'lucide-react'
import { ListGroup, ListRow, Spinner, toast } from '@/components/ui'
import { useModel, useModels } from '@/lib/catalog'
import { db } from '@/lib/db'
import { relativeTime } from '@/lib/format'
import { configuredProviders, updateSettings } from '@/lib/settings'
import { PROVIDERS, type ModelInfo, type ProviderId, type Settings } from '@/lib/types'
import { ModelPickerSheet } from '@/features/models/ModelPickerSheet'
import { ensureModelDefaults } from '@/features/models/defaults'
import { useCatalogSync } from './catalogSync'

type Target = 'default' | 'helper'

function modelLabel(model: ModelInfo | undefined, key: string | undefined): string {
  // drop the "Provider: " prefix most catalog names carry; the picker shows the full name
  if (model) return model.name.replace(/^[^:]{1,40}:\s+/, '')
  if (key) return key.slice(key.indexOf(':') + 1)
  return 'Not set'
}

function updatedLabel(ms: number | undefined): string {
  if (!ms) return 'Never updated'
  const r = relativeTime(ms)
  return `Updated ${/^\d/.test(r) ? `${r} ago` : r === 'Yesterday' ? 'yesterday' : r}`
}

export function ModelsSection({ settings }: { settings: Settings }) {
  const { models, loading, errors, refresh } = useModels()
  const syncing = useCatalogSync((s) => s.syncing)
  const fetchedAt = useLiveQuery(() => db.meta.get('catalog').then((m) => m?.fetchedAt), [])
  const defaultModel = useModel(settings.defaultModelKey)
  const helperModel = useModel(settings.helperModelKey)
  const [target, setTarget] = useState<Target>('default')
  const [pickerOpen, setPickerOpen] = useState(false)
  const closePicker = useCallback(() => setPickerOpen(false), [])
  const [refreshing, setRefreshing] = useState(false)
  const busy = loading || syncing || refreshing

  const configured = configuredProviders(settings)
  const errorEntries = Object.entries(errors).filter(
    (e): e is [ProviderId, string] => !!e[1] && configured.includes(e[0] as ProviderId),
  )

  const openPicker = (t: Target) => {
    setTarget(t)
    setPickerOpen(true)
  }

  const onSelect = (m: ModelInfo) => {
    if (target === 'helper' && (m.kind !== 'chat' || !m.outputModalities.includes('text'))) {
      toast('The helper model must be a text chat model.', { kind: 'error' })
      return
    }
    void updateSettings(target === 'default' ? { defaultModelKey: m.key } : { helperModelKey: m.key })
  }

  const onRefresh = async () => {
    if (busy) return
    setRefreshing(true)
    try {
      await refresh()
      const all = await db.models.toArray()
      await ensureModelDefaults(all)
      toast(`Model list updated · ${all.length} models`, { kind: 'success' })
    } catch {
      toast('Couldn’t refresh the model list.', { kind: 'error' })
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <>
      <ListGroup
        title="Models"
        footer={
          errorEntries.length ? (
            <span className="flex flex-col text-danger">
              {errorEntries.map(([p, message]) => (
                <span key={p}>
                  {PROVIDERS[p]?.name ?? p}: {message}
                </span>
              ))}
            </span>
          ) : (
            'The helper model writes chat titles and learns memories in the background.'
          )
        }
      >
        <ListRow icon={<Cpu className="size-5" />} label="Default model" detail={modelLabel(defaultModel, settings.defaultModelKey)} onClick={() => openPicker('default')} />
        <ListRow
          icon={<WandSparkles className="size-5" />}
          label="Helper model"
          description="Titles & memory"
          detail={modelLabel(helperModel, settings.helperModelKey)}
          onClick={() => openPicker('helper')}
        />
        <ListRow
          icon={<RefreshCw className="size-5" />}
          label="Refresh model list"
          description={`${models.length} models · ${updatedLabel(fetchedAt)}`}
          trailing={busy ? <Spinner className="size-5 text-muted" /> : undefined}
          chevron={false}
          onClick={onRefresh}
        />
      </ListGroup>
      <ModelPickerSheet
        open={pickerOpen}
        onClose={closePicker}
        title={target === 'default' ? 'Default model' : 'Helper model'}
        selectedKey={target === 'default' ? settings.defaultModelKey : settings.helperModelKey}
        onSelect={onSelect}
      />
    </>
  )
}
