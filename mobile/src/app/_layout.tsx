import { QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useMemo } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { queryClient } from '@/api/queries'
import { AppEffects } from '@/app-shell/app-effects'
import { LockOverlay } from '@/app-shell/lock-overlay'
import { ToastHost } from '@/components/toast'
import { useConnection } from '@/state/connection'
import { startLockWatch } from '@/state/lock'
import { startNetworkWatch } from '@/state/network'
import { applyThemePref, useTheme } from '@/theme'

void SplashScreen.preventAutoHideAsync()
applyThemePref()
startNetworkWatch()
startLockWatch()

export default function RootLayout() {
  const { c, dark } = useTheme()
  const status = useConnection((s) => s.status)

  useEffect(() => {
    void useConnection.getState().boot()
  }, [])

  useEffect(() => {
    if (status !== 'booting') void SplashScreen.hideAsync()
  }, [status])

  const navTheme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme
    return { ...base, colors: { ...base.colors, background: c.bg, card: c.bg, text: c.text, border: c.border, primary: c.accent, notification: c.accent } }
  }, [dark, c])

  // the splash stays up until we know whether a Brain is paired (no flash of the wrong screen)
  if (status === 'booting') return null
  const paired = status === 'ready'

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardProvider>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider value={navTheme}>
            <StatusBar style={dark ? 'light' : 'dark'} />
            <Stack
              screenOptions={{
                headerStyle: { backgroundColor: c.bg },
                headerTintColor: c.text,
                headerTitleStyle: { color: c.text, fontSize: 17, fontWeight: '600' },
                headerShadowVisible: false,
                headerBackButtonDisplayMode: 'minimal',
                contentStyle: { backgroundColor: c.bg },
              }}
            >
              <Stack.Protected guard={paired}>
                <Stack.Screen name="(drawer)" options={{ headerShown: false }} />
                <Stack.Screen name="model-picker" options={{ presentation: 'formSheet', sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true, headerShown: false, contentStyle: { backgroundColor: c.surface } }} />
                <Stack.Screen name="device-action/[id]" options={{ presentation: 'formSheet', sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true, headerShown: false, gestureEnabled: true, contentStyle: { backgroundColor: c.surface } }} />
                <Stack.Screen name="select-text" options={{ presentation: 'formSheet', sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, title: 'Select text', contentStyle: { backgroundColor: c.surface }, headerStyle: { backgroundColor: c.surface } }} />
                <Stack.Screen name="memory/edit" options={{ presentation: 'formSheet', sheetAllowedDetents: [0.7, 1], sheetGrabberVisible: true, title: 'Memory', contentStyle: { backgroundColor: c.surface }, headerStyle: { backgroundColor: c.surface } }} />
                <Stack.Screen name="image/[id]" options={{ presentation: 'fullScreenModal', headerShown: false, animation: 'fade', contentStyle: { backgroundColor: '#000000' } }} />
                <Stack.Screen name="artifact/[id]" options={{ presentation: 'modal', title: 'Artifact' }} />
                <Stack.Screen name="device-result" options={{ headerShown: false, animation: 'none' }} />
                <Stack.Screen name="approvals/[id]" />
                <Stack.Screen name="approvals/index" />
                <Stack.Screen name="assistants/[id]" />
                <Stack.Screen name="assistants/index" />
                <Stack.Screen name="briefing" />
                <Stack.Screen name="library" />
                <Stack.Screen name="reader/[id]" />
                <Stack.Screen name="memory/index" />
                <Stack.Screen name="profile/index" />
                <Stack.Screen name="profile/interview" />
                <Stack.Screen name="projects/[id]" />
                <Stack.Screen name="projects/index" />
                <Stack.Screen name="schedules/[id]" />
                <Stack.Screen name="schedules/index" />
                <Stack.Screen name="settings/about" />
                <Stack.Screen name="settings/briefing" />
                <Stack.Screen name="settings/budget" />
                <Stack.Screen name="settings/connection" />
                <Stack.Screen name="settings/connectors" />
                <Stack.Screen name="settings/import" />
                <Stack.Screen name="settings/index" />
                <Stack.Screen name="settings/routing" />
                <Stack.Screen name="settings/tools" />
                <Stack.Screen name="settings/usage" />
                <Stack.Screen name="style" />
                <Stack.Screen name="sources" />
                <Stack.Screen name="tasks/[id]" />
                <Stack.Screen name="tasks/index" />
              </Stack.Protected>
              <Stack.Protected guard={!paired}>
                <Stack.Screen name="pair" options={{ headerShown: false }} />
              </Stack.Protected>
              <Stack.Screen name="local" options={{ title: 'On this iPhone', presentation: 'modal' }} />
            </Stack>
            {paired ? <AppEffects /> : null}
            <ToastHost />
            <LockOverlay />
          </ThemeProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  )
}
