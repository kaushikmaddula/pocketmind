import { useCallback, useEffect, useState } from 'react'
import { HardDrive, Info, ShieldCheck, Smartphone } from 'lucide-react'
import { ListGroup, ListRow, Sheet, toast } from '@/components/ui'
import { InstallHint } from '@/features/pwa/InstallHint'
import { isStandalone, useInstallPrompt } from '@/features/pwa/install'
import { APP_VERSION as version } from '@/lib/version'

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}

function useStorageInfo() {
  const [info, setInfo] = useState<{ persisted?: boolean; usage?: number }>({})
  const load = useCallback(async () => {
    const [persisted, estimate] = await Promise.all([
      navigator.storage?.persisted?.().catch(() => undefined),
      navigator.storage?.estimate?.().catch(() => undefined),
    ])
    setInfo({ persisted, usage: estimate?.usage })
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  return { ...info, reload: load }
}

export function AboutSection() {
  const storage = useStorageInfo()
  const { canPrompt, installed, promptInstall } = useInstallPrompt()
  const [installOpen, setInstallOpen] = useState(false)
  const closeInstall = useCallback(() => setInstallOpen(false), [])
  const showInstall = !installed && !isStandalone()

  const requestPersist = async () => {
    const ok = await navigator.storage?.persist?.().catch(() => false)
    toast(ok ? 'Storage is now persistent' : 'The browser declined. Installing the app usually helps.', { kind: ok ? 'success' : 'info' })
    void storage.reload()
  }

  return (
    <>
      <ListGroup title="About" footer="Keys are stored only on this device and sent only to their own provider.">
        <ListRow icon={<Info className="size-5" />} label="Version" detail={version} />
        <ListRow
          icon={<HardDrive className="size-5" />}
          label="Storage"
          description={
            storage.persisted === false
              ? 'The browser may clear data when space is low. Tap to keep it.'
              : storage.usage !== undefined
                ? `${formatBytes(storage.usage)} used`
                : undefined
          }
          detail={storage.persisted === undefined ? 'Unknown' : storage.persisted ? 'Persistent' : 'Best effort'}
          onClick={storage.persisted === false ? requestPersist : undefined}
        />
        <ListRow icon={<ShieldCheck className="size-5" />} label="Privacy" description="No account, no analytics, no servers in between." />
        {showInstall && (
          <ListRow
            icon={<Smartphone className="size-5" />}
            label="Install app"
            description="Add PocketMind to your Home Screen"
            onClick={() => (canPrompt ? void promptInstall() : setInstallOpen(true))}
          />
        )}
      </ListGroup>
      <Sheet open={installOpen} onClose={closeInstall} title="Add to Home Screen">
        <div className="px-4 pt-1 pb-6">
          <InstallHint />
        </div>
      </Sheet>
    </>
  )
}
