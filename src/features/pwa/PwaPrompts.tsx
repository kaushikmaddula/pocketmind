import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { RefreshCw } from 'lucide-react'
import { Button, toast } from '@/components/ui'
// Eagerly loaded with App so `beforeinstallprompt` is captured before lazy screens mount.
import './install'

const UPDATE_CHECK_MS = 60 * 60 * 1000

/** Mounted once in App: "Update available → Reload" prompt (virtual:pwa-register/react). */
export function PwaPrompts() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (registration) setInterval(() => void registration.update().catch(() => {}), UPDATE_CHECK_MS)
    },
  })
  const [reloading, setReloading] = useState(false)

  useEffect(() => {
    if (!offlineReady) return
    toast('PocketMind is ready to work offline', { kind: 'success' })
    setOfflineReady(false)
  }, [offlineReady, setOfflineReady])

  if (!needRefresh) return null

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[55] flex justify-center px-4 pb-safe">
      <div
        role="status"
        className="pointer-events-auto mb-3 flex w-full max-w-md items-center gap-2 rounded-2xl border border-border bg-surface py-1.5 pr-1.5 pl-4 shadow-soft transition duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] starting:translate-y-4 starting:opacity-0"
      >
        <RefreshCw className="size-[18px] shrink-0 text-muted" aria-hidden />
        <p className="min-w-0 flex-1 text-[15px] leading-snug">Update available</p>
        <Button variant="ghost" onClick={() => setNeedRefresh(false)}>
          Later
        </Button>
        <Button
          loading={reloading}
          onClick={() => {
            setReloading(true)
            void updateServiceWorker(true)
          }}
        >
          Reload
        </Button>
      </div>
    </div>
  )
}
