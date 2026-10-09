import { lazy, Suspense, useEffect } from 'react'
import { Redirect, Route, Switch, useLocation } from 'wouter'
import { Toaster } from '@/components/ui'
import { useSettings } from '@/lib/settings'
import type { Theme } from '@/lib/types'
import { ChatScreen } from '@/features/chat/ChatScreen'
import { PwaPrompts } from '@/features/pwa/PwaPrompts'

const WelcomeScreen = lazy(() => import('@/features/onboarding/WelcomeScreen').then((m) => ({ default: m.WelcomeScreen })))
const SettingsScreen = lazy(() => import('@/features/settings/SettingsScreen').then((m) => ({ default: m.SettingsScreen })))
const MemoryScreen = lazy(() => import('@/features/memory/MemoryScreen').then((m) => ({ default: m.MemoryScreen })))

function useApplyTheme(theme: Theme | undefined) {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      const resolved = theme === 'light' || (theme !== 'dark' && media.matches) ? 'light' : 'dark'
      document.documentElement.dataset.theme = resolved
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'light' ? '#ffffff' : '#0b0b0d')
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

export function App() {
  const settings = useSettings()
  const [location] = useLocation()
  useApplyTheme(settings?.theme)

  if (!settings) return null
  if (!settings.onboarded && location !== '/welcome') return <Redirect to="/welcome" replace />

  return (
    <>
      <Suspense fallback={null}>
        <Switch>
          <Route path="/welcome" component={WelcomeScreen} />
          <Route path="/settings" component={SettingsScreen} />
          <Route path="/memory" component={MemoryScreen} />
          <Route path="/c/:id">{(params) => <ChatScreen key={params.id} conversationId={params.id} />}</Route>
          <Route path="/">
            <ChatScreen key="new" />
          </Route>
          <Route>
            <Redirect to="/" replace />
          </Route>
        </Switch>
      </Suspense>
      <Toaster />
      <PwaPrompts />
    </>
  )
}
