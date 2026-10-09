import { PiggyBank, Scale, Zap } from 'lucide-react'
import { updateSettings } from '@/lib/settings'
import type { RoutingPreference, Settings } from '@/lib/types'
import { SegmentedControl, type SegmentedOption } from './SegmentedControl'

const ROUTING: SegmentedOption<RoutingPreference>[] = [
  { value: 'fastest', label: 'Fastest', icon: <Zap className="size-4" /> },
  { value: 'balanced', label: 'Balanced', icon: <Scale className="size-4" /> },
  { value: 'cheapest', label: 'Cheapest', icon: <PiggyBank className="size-4" /> },
]

export function SpeedSection({ settings }: { settings: Settings }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-4 text-[13px] font-medium text-muted">Speed</h2>
      <SegmentedControl
        label="Response routing"
        options={ROUTING}
        value={settings.routing ?? 'fastest'}
        onChange={(routing) => void updateSettings({ routing })}
      />
      <p className="px-4 text-[13px] leading-snug text-muted">
        OpenRouter only. Fastest picks the lowest-latency provider for each model; prices can differ slightly.
      </p>
    </section>
  )
}
