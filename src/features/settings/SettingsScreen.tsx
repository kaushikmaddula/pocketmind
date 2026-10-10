import { useRef } from 'react'
import { useLocation } from 'wouter'
import { ChevronLeft } from 'lucide-react'
import { IconButton, Screen, ScreenBody, TopBar, toast } from '@/components/ui'
import { toggleInspector } from '@/features/debug/LayoutInspector'
import { APP_VERSION } from '@/lib/version'
import { useSettings } from '@/lib/settings'
import { LockSettingsSection } from '@/features/lock/LockSettingsSection'
import { CloudBackupSection } from '@/features/sync/CloudBackupSection'
import { AboutSection } from './AboutSection'
import { AppearanceSection } from './AppearanceSection'
import { DataSection } from './DataSection'
import { KeysSection } from './KeysSection'
import { MemorySection } from './MemorySection'
import { ModelsSection } from './ModelsSection'
import { MoreSection } from './MoreSection'
import { SpeedSection } from './SpeedSection'

/** Tapping the version 5 times toggles the hidden layout inspector. */
function VersionFooter() {
  const taps = useRef<number[]>([])
  const onTap = () => {
    const now = Date.now()
    taps.current = [...taps.current.filter((t) => now - t < 2500), now]
    if (taps.current.length >= 5) {
      taps.current = []
      toast(toggleInspector() ? 'Layout inspector on' : 'Layout inspector off')
    }
  }
  return (
    <button type="button" onClick={onTap} className="mx-auto block min-h-11 px-4 pt-2 pb-6 text-center text-[13px] text-muted">
      PocketMind v{APP_VERSION}
    </button>
  )
}

export function SettingsScreen() {
  const [, navigate] = useLocation()
  const settings = useSettings()

  return (
    <Screen>
      <TopBar
        left={<IconButton label="Back" icon={<ChevronLeft className="size-6" />} onClick={() => navigate('/')} />}
        title="Settings"
      />
      <ScreenBody className="px-4">
        {settings && (
          <div className="mx-auto flex max-w-xl flex-col gap-6 pt-2 pb-safe">
            <KeysSection settings={settings} />
            <ModelsSection settings={settings} />
            <SpeedSection settings={settings} />
            <MemorySection settings={settings} />
            <LockSettingsSection />
            <AppearanceSection settings={settings} />
            <MoreSection />
            <CloudBackupSection settings={settings} />
            <DataSection />
            <AboutSection />
            <VersionFooter />
          </div>
        )}
      </ScreenBody>
    </Screen>
  )
}
