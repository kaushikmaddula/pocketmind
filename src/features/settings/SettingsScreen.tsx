import { useLocation } from 'wouter'
import { ChevronLeft } from 'lucide-react'
import { IconButton, Screen, ScreenBody, TopBar } from '@/components/ui'
import { APP_VERSION } from '@/lib/version'
import { useSettings } from '@/lib/settings'
import { LockSettingsSection } from '@/features/lock/LockSettingsSection'
import { AboutSection } from './AboutSection'
import { AppearanceSection } from './AppearanceSection'
import { DataSection } from './DataSection'
import { KeysSection } from './KeysSection'
import { MemorySection } from './MemorySection'
import { ModelsSection } from './ModelsSection'
import { MoreSection } from './MoreSection'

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
            <MemorySection settings={settings} />
            <LockSettingsSection />
            <AppearanceSection settings={settings} />
            <MoreSection />
            <DataSection />
            <AboutSection />
            <p className="pt-2 pb-6 text-center text-[13px] text-muted">PocketMind v{APP_VERSION}</p>
          </div>
        )}
      </ScreenBody>
    </Screen>
  )
}
