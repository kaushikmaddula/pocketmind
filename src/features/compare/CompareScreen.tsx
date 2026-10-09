import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'wouter'
import { ChevronLeft } from 'lucide-react'
import { Button, IconButton, Screen, TopBar, toast } from '@/components/ui'
import { useModels } from '@/lib/catalog'
import { configuredProviders, useSettings } from '@/lib/settings'
import type { ModelInfo } from '@/lib/types'
import { useKeyboardViewport } from '@/features/chat/hooks/useKeyboardViewport'
import { ModelPickerSheet } from '@/features/models/ModelPickerSheet'
import {
  addSlot,
  ensureSlots,
  removeSlot,
  replaceSlotModel,
  resetComparison,
  startComparison,
  stopAll,
  useCompareStore,
  useIsComparing,
} from './compareStore'
import { CompareComposer, type CompareComposerHandle } from './components/CompareComposer'
import { CompareIntro, CompareSetup } from './components/CompareIntro'
import { ModelSlots } from './components/ModelSlots'
import { ResultsView } from './components/ResultsView'
import { isComparable, MIN_SLOTS } from './selection'

export function CompareScreen() {
  const [, navigate] = useLocation()
  const settings = useSettings()
  const { models, loading } = useModels()
  const slots = useCompareStore((s) => s.slots)
  const prompt = useCompareStore((s) => s.prompt)
  const running = useIsComparing()
  const keyboardOpen = useKeyboardViewport()
  const composerRef = useRef<CompareComposerHandle>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  /** slot being changed; null = adding a model */
  const [pickerSlotId, setPickerSlotId] = useState<string | null>(null)

  useEffect(() => {
    if (settings && models.length > 0) ensureSlots(models, settings)
  }, [models, settings])

  const comparableCount = useMemo(() => (settings ? models.filter((m) => isComparable(m, settings.keys)).length : 0), [models, settings])
  const ready = slots.length >= MIN_SLOTS

  const goBack = () => {
    if (window.history.length > 1) window.history.back()
    else navigate('/', { replace: true })
  }

  const openPicker = useCallback((slotId: string | null) => {
    setPickerSlotId(slotId)
    setPickerOpen(true)
  }, [])
  const closePicker = useCallback(() => setPickerOpen(false), [])
  const removeModel = useCallback((slotId: string) => removeSlot(slotId), [])
  const changeModel = useCallback((slotId: string) => openPicker(slotId), [openPicker])
  const addModel = useCallback(() => openPicker(null), [openPicker])

  const handlePick = (m: ModelInfo) => {
    const current = useCompareStore.getState().slots
    if (m.kind !== 'chat') {
      toast('Compare works with chat models only', { kind: 'error' })
      return
    }
    if (current.some((s) => s.model.key === m.key && s.id !== pickerSlotId)) {
      toast('That model is already in the comparison')
      return
    }
    if (pickerSlotId) {
      if (current.find((s) => s.id === pickerSlotId)?.model.key !== m.key) replaceSlotModel(pickerSlotId, m)
    } else addSlot(m)
  }

  const handleSend = useCallback((text: string) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      toast("You're offline", { kind: 'error' })
      composerRef.current?.setText(text)
      return
    }
    void startComparison(text)
  }, [])

  const startOver = () => {
    resetComparison()
    composerRef.current?.focus()
  }

  const pickerSlot = slots.find((s) => s.id === pickerSlotId)

  let body = null
  if (settings) {
    if (!ready) body = <CompareSetup loading={loading || comparableCount >= MIN_SLOTS} hasKeys={configuredProviders(settings).length > 0} />
    else if (!prompt) body = <CompareIntro onExample={(p) => composerRef.current?.setText(p)} />
    else body = <ResultsView key={prompt} slots={slots} prompt={prompt} keys={settings.keys} onEditPrompt={() => composerRef.current?.setText(prompt)} />
  }

  return (
    <Screen className="h-[var(--chat-vh,100dvh)]! max-w-6xl!">
      <TopBar
        left={<IconButton label="Back" icon={<ChevronLeft className="size-6" />} onClick={goBack} />}
        title="Compare"
        subtitle={ready ? `${slots.length} models` : undefined}
        right={
          prompt ? (
            <Button variant="ghost" className="px-3 text-accent" onClick={startOver}>
              New
            </Button>
          ) : undefined
        }
      />
      {ready && <ModelSlots slots={slots} onChange={changeModel} onRemove={removeModel} onAdd={addModel} />}
      <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      <CompareComposer
        ref={composerRef}
        modelCount={slots.length}
        disabled={!ready}
        running={running}
        keyboardOpen={keyboardOpen}
        onSend={handleSend}
        onStop={stopAll}
      />
      <ModelPickerSheet
        open={pickerOpen}
        onClose={closePicker}
        selectedKey={pickerSlot?.model.key}
        onSelect={handlePick}
        title={pickerSlotId ? 'Change model' : 'Add a model'}
      />
    </Screen>
  )
}
