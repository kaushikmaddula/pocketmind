import { Image } from 'expo-image'
import { useEffect } from 'react'
import { AppState, View } from 'react-native'
import { Button } from '@/components/button'
import { AppText } from '@/components/text'
import { useLock } from '@/state/lock'
import { useTheme } from '@/theme'

/**
 * Covers the whole app while locked (Face ID / passcode) or while it's in the app switcher,
 * so chats never show in the multitasking preview.
 */
export function LockOverlay() {
  const { c } = useTheme()
  const locked = useLock((s) => s.locked)
  const covered = useLock((s) => s.covered)
  const error = useLock((s) => s.error)
  const authenticating = useLock((s) => s.authenticating)

  useEffect(() => {
    // ask straight away when the lock appears in the foreground
    if (locked && AppState.currentState === 'active') void useLock.getState().unlock()
  }, [locked])

  if (!locked && !covered) return null
  return (
    <View
      accessibilityViewIsModal
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 }}
    >
      <Image source={require('@/assets/images/icon.png')} style={{ width: 72, height: 72, borderRadius: 16 }} accessibilityIgnoresInvertColors accessibilityElementsHidden />
      {locked ? (
        <>
          <AppText variant="heading" center accessibilityRole="header">
            PocketMind is locked
          </AppText>
          {error ? (
            <AppText variant="callout" color="danger" center accessibilityLiveRegion="polite">
              {error}
            </AppText>
          ) : null}
          <Button label="Unlock with Face ID" icon="faceid" loading={authenticating} onPress={() => void useLock.getState().unlock()} />
        </>
      ) : null}
    </View>
  )
}
