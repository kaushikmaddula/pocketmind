import { useMemo } from 'react'
import { create } from 'zustand'
import { newId } from '@/lib/id'
import { buildMemoryPrompt } from '@/lib/memory'
import { getSettings } from '@/lib/settings'
import type { ApiKeys, ModelInfo, Settings } from '@/lib/types'
import { badgesForResults, type Badge } from './badges'
import { createFrameBatcher } from './frameBatcher'
import { runModel } from './runner'
import { loadSavedSelection, MAX_SLOTS, MIN_SLOTS, pickInitialModels, saveSelection } from './selection'
import type { RunOutcome, RunProgress, Slot, SlotResult } from './types'

interface CompareState {
  slots: Slot[]
  /** prompt of the current comparison; '' before the first run */
  prompt: string
  /** keyed by slot id */
  results: Record<string, SlotResult>
}

/** Module-level so answers keep streaming (and stay visible) when the user leaves /compare and comes back. */
export const useCompareStore = create<CompareState>()(() => ({ slots: [], prompt: '', results: {} }))

const controllers = new Map<string, AbortController>()

const queueProgress = createFrameBatcher<{ runId: string; progress: RunProgress }>((batch) => {
  useCompareStore.setState((s) => {
    let results = s.results
    for (const [slotId, { runId, progress }] of batch) {
      const current = results[slotId]
      if (current?.runId !== runId || current.status !== 'streaming') continue
      results = { ...results, [slotId]: { ...current, ...progress } }
    }
    return results === s.results ? s : { results }
  })
})

function setSlots(slots: Slot[], persist = true): void {
  useCompareStore.setState({ slots })
  if (persist) saveSelection(slots.map((s) => s.model.key))
}

function abortSlot(slotId: string): void {
  controllers.get(slotId)?.abort()
  controllers.delete(slotId)
}

function dropResult(slotId: string): void {
  abortSlot(slotId)
  useCompareStore.setState((s) => {
    if (!(slotId in s.results)) return s
    const { [slotId]: _dropped, ...results } = s.results
    return { results }
  })
}

function patchResult(slotId: string, runId: string, patch: Partial<SlotResult>): void {
  useCompareStore.setState((s) => {
    const current = s.results[slotId]
    if (current?.runId !== runId) return s
    return { results: { ...s.results, [slotId]: { ...current, ...patch } } }
  })
}

/** Picks the initial models once the catalog is available (or tops up a selection that fell below two). */
export function ensureSlots(models: ModelInfo[], settings: Pick<Settings, 'keys' | 'favoriteModelKeys' | 'recentModelKeys' | 'defaultModelKey'>): void {
  const { slots, prompt } = useCompareStore.getState()
  if (slots.length >= MIN_SLOTS || prompt) return
  const picks = pickInitialModels({
    models,
    keys: settings.keys,
    saved: slots.length ? slots.map((s) => s.model.key) : loadSavedSelection(),
    favorites: settings.favoriteModelKeys,
    recents: settings.recentModelKeys,
    defaultKey: settings.defaultModelKey,
  })
  if (picks.map((m) => m.key).join() === slots.map((s) => s.model.key).join()) return
  const next = picks.map((model) => slots.find((s) => s.model.key === model.key) ?? { id: newId(), model })
  // Don't overwrite a saved selection with a partial one while the catalog is still filling in.
  setSlots(next, next.length >= MIN_SLOTS)
}

export function replaceSlotModel(slotId: string, model: ModelInfo): void {
  const { slots } = useCompareStore.getState()
  if (!slots.some((s) => s.id === slotId)) return
  dropResult(slotId)
  setSlots(slots.map((s) => (s.id === slotId ? { ...s, model } : s)))
}

export function addSlot(model: ModelInfo): void {
  const { slots } = useCompareStore.getState()
  if (slots.length >= MAX_SLOTS) return
  setSlots([...slots, { id: newId(), model }])
}

export function removeSlot(slotId: string): void {
  const { slots } = useCompareStore.getState()
  if (slots.length <= MIN_SLOTS) return
  dropResult(slotId)
  setSlots(slots.filter((s) => s.id !== slotId))
}

interface RunContext {
  keys: ApiKeys
  systemPrompt: string | null
}

async function loadContext(): Promise<RunContext> {
  const settings = await getSettings()
  const systemPrompt = settings.memoryEnabled ? await buildMemoryPrompt().catch(() => null) : null
  return { keys: settings.keys, systemPrompt }
}

async function runSlot(slot: Slot, prompt: string, context: Promise<RunContext>): Promise<void> {
  abortSlot(slot.id)
  const controller = new AbortController()
  controllers.set(slot.id, controller)
  const runId = newId()
  useCompareStore.setState((s) => ({
    results: { ...s.results, [slot.id]: { runId, modelKey: slot.model.key, status: 'streaming', content: '', reasoning: '' } },
  }))

  let outcome: RunOutcome
  try {
    const { keys, systemPrompt } = await context
    outcome = await runModel({
      model: slot.model,
      apiKey: keys[slot.model.provider],
      prompt,
      systemPrompt,
      signal: controller.signal,
      onProgress: (progress) => queueProgress(slot.id, { runId, progress }),
    })
  } catch (err) {
    outcome = { status: 'error', content: '', reasoning: '', errorCode: 'unknown', error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (controllers.get(slot.id) === controller) controllers.delete(slot.id)
  }
  patchResult(slot.id, runId, outcome)
}

/** Sends `prompt` to every slot in parallel. Resolves when all answers have settled. */
export async function startComparison(prompt: string): Promise<void> {
  const text = prompt.trim()
  const { slots } = useCompareStore.getState()
  if (!text || slots.length < MIN_SLOTS) return
  stopAll()
  useCompareStore.setState({ prompt: text, results: {} })
  const context = loadContext()
  await Promise.all(slots.map((slot) => runSlot(slot, text, context)))
}

/** Re-runs the current prompt for one slot (also used for a model swapped in after the run). */
export async function retrySlot(slotId: string): Promise<void> {
  const { slots, prompt } = useCompareStore.getState()
  const slot = slots.find((s) => s.id === slotId)
  if (!slot || !prompt) return
  await runSlot(slot, prompt, loadContext())
}

export function stopAll(): void {
  for (const controller of controllers.values()) controller.abort()
  controllers.clear()
}

export function resetComparison(): void {
  stopAll()
  useCompareStore.setState({ prompt: '', results: {} })
}

export function useIsComparing(): boolean {
  return useCompareStore((s) => Object.values(s.results).some((r) => r.status === 'streaming'))
}

export function useSlotResult(slotId: string): SlotResult | undefined {
  return useCompareStore((s) => s.results[slotId])
}

export function useBadges(slotId: string): Badge[] {
  // Joined to a string so the selector stays referentially stable between stream frames.
  const joined = useCompareStore((s) => (badgesForResults(s.results)[slotId] ?? []).join(','))
  return useMemo(() => (joined ? (joined.split(',') as Badge[]) : []), [joined])
}
