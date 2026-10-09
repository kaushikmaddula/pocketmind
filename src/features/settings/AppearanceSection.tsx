import { Monitor, Moon, Sun } from 'lucide-react'
import { ListGroup } from '@/components/ui'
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
    <ListGroup title="Appearance">
      <div className="p-2">
        <SegmentedControl label="Theme" options={THEMES} value={settings.theme} onChange={(theme) => void updateSettings({ theme })} />
      </div>
    </ListGroup>
  )
}
