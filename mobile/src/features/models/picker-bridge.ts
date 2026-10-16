/**
 * The model picker is a route (a native form sheet). Callers register what to do with the choice
 * before opening it; the sheet calls back and closes.
 */
import { router } from 'expo-router'

export interface PickerRequest {
  title: string
  /** currently selected ids */
  selected: string[]
  /** pick several (Council: 2–4) */
  multi?: { min: number; max: number }
  /** offer "Auto (the Brain decides)" at the top */
  allowAuto?: boolean
  /** only models that can do this, e.g. image output */
  filter?: 'image'
  onPick(ids: string[]): void
}

let pending: PickerRequest | null = null

export function openModelPicker(request: PickerRequest): void {
  pending = request
  router.push('/model-picker')
}

export function currentPickerRequest(): PickerRequest | null {
  return pending
}

export function finishPicker(ids: string[] | null): void {
  const req = pending
  pending = null
  if (req && ids) req.onPick(ids)
}

/** "anthropic/claude-sonnet-4.6" → "Claude Sonnet 4.6" when the catalog isn't loaded yet */
export function shortModelName(id: string | undefined, names?: Map<string, string>): string {
  if (!id || id === 'auto') return 'Auto'
  if (id === 'council') return 'Council'
  const known = names?.get(id)
  if (known) return known
  const tail = id.split('/').pop() ?? id
  return tail
    .split('-')
    .map((w) => (/^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}
