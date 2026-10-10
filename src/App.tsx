import { lazy, Suspense, useEffect } from 'react'
import { Redirect, Route, Switch, useLocation } from 'wouter'
import { Toaster } from '@/components/ui'
import { useSettings } from '@/lib/settings'
import type { Theme } from '@/lib/types'
import { ChatScreen } from '@/features/chat/ChatScreen'
import { chatScreenKey } from '@/features/chat/chatStore'
import { PwaPrompts } from '@/features/pwa/PwaPrompts'
import { LayoutInspector } from '@/features/debug/LayoutInspector'
import { LockGate } from '@/features/lock/LockGate'
import { ensureBuiltInAssistants } from '@/lib/assistants'

const WelcomeScreen = lazy(() => import('@/features/onboarding/WelcomeScreen').then((m) => ({ default: m.WelcomeScreen })))
const SettingsScreen = lazy(() => import('@/features/settings/SettingsScreen').then((m) => ({ default: m.SettingsScreen })))
const MemoryScreen = lazy(() => import('@/features/memory/MemoryScreen').then((m) => ({ default: m.MemoryScreen })))
const AssistantsScreen = lazy(() => import('@/features/assistants/AssistantsScreen').then((m) => ({ default: m.AssistantsScreen })))
const CompareScreen = lazy(() => import('@/features/compare/CompareScreen').then((m) => ({ default: m.CompareScreen })))
const UsageScreen = lazy(() => import('@/features/usage/UsageScreen').then((m) => ({ default: m.UsageScreen })))

function useApplyTheme(theme: Theme | undefined) {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      const resolved = theme === 'light' || (theme !== 'dark' && media.matches) ? 'light' : 'dark'
      document.documentElement.dataset.theme = resolved
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'light' ? '#ffffff' : '#212121')
      // public/boot.js applies this before first paint on the next launch (no white flash / white system strip)
      try {
        localStorage.setItem('pm.theme', resolved)
      } catch {
        /* storage unavailable */
      }
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

/** Encrypted cloud backup runs in the background (lazy-loaded, idle-deferred) while it's on. */
function useCloudSync(code: string | undefined) {
  useEffect(() => {
    if (!code) return
    let stop: (() => void) | undefined
    let cancelled = false
    import('@/features/sync/runtime')
      .then((m) => {
        if (!cancelled) stop = m.startSync()
      })
      .catch((e: unknown) => console.warn('cloud sync failed to start', e))
    return () => {
      cancelled = true
      stop?.()
    }
  }, [code])
}

export function App() {
  const settings = useSettings()
  const [location] = useLocation()
  useApplyTheme(settings?.theme)
  useEffect(() => {
    ensureBuiltInAssistants().catch((e: unknown) => console.warn('assistants seed failed', e))
  }, [])
  useCloudSync(settings?.sync?.enabled ? settings.sync.code : undefined)

  if (!settings) return null
  if (!settings.onboarded && location !== '/welcome') return <Redirect to="/welcome" replace />

  return (
    <LockGate>
      <Suspense fallback={null}>
        <Switch>
          <Route path="/welcome" component={WelcomeScreen} />
          <Route path="/settings" component={SettingsScreen} />
          <Route path="/memory" component={MemoryScreen} />
          <Route path="/assistants" component={AssistantsScreen} />
          <Route path="/compare" component={CompareScreen} />
          <Route path="/usage" component={UsageScreen} />
          <Route path="/c/:id">{(params) => <ChatScreen key={chatScreenKey(params.id)} conversationId={params.id} />}</Route>
          <Route path="/">
            <ChatScreen key={chatScreenKey()} />
          </Route>
          <Route>
            <Redirect to="/" replace />
          </Route>
        </Switch>
      </Suspense>
      <Toaster />
      <PwaPrompts />
      <LayoutInspector />
    </LockGate>
  )
}
