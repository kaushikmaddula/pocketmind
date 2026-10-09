import { Monitor, Moon, Sun } from 'lucide-react'
import { updateSettings } from '@/lib/settings'
import type { Settings, Theme } from '@/lib/types'
import { SegmentedControl, type SegmentedOption } from './SegmentedControl'

const THEMES: SegmentedOption<Theme>[] = [
  { value: 'system', label: 'System', icon: <Monitor className="size-4" /> },
  { value: 'dark', label: 'Dark', icon: <Moon className="size-4" /> },
  { value: 'light', label: 'Light', icon: <Sun className="size-4" /> },
]

export function AppearanceSection({ settings }: { settings: Settings }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-4 text-[13px] font-medium text-muted">Appearance</h2>
      <SegmentedControl label="Theme" options={THEMES} value={settings.theme} onChange={(theme) => void updateSettings({ theme })} />
    </section>
  )
}
