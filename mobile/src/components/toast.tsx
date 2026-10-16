import { AccessibilityInfo, View } from 'react-native'
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { create } from 'zustand'
import { alpha, radius, useTheme } from '@/theme'
import { Icon } from './icon'
import { AppText } from './text'

interface ToastItem {
  id: number
  text: string
  kind: 'info' | 'error' | 'success'
}

const useToasts = create<{ items: ToastItem[] }>(() => ({ items: [] }))
let nextId = 1

/** Short confirmation ("Copied", "Saved") or error, announced to VoiceOver. */
export function toast(text: string, kind: ToastItem['kind'] = 'info') {
  const id = nextId++
  useToasts.setState((s) => ({ items: [...s.items.slice(-2), { id, text, kind }] }))
  AccessibilityInfo.announceForAccessibility(text)
  setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) })), kind === 'error' ? 4000 : 2200)
}

export function ToastHost() {
  const items = useToasts((s) => s.items)
  const insets = useSafeAreaInsets()
  const { c } = useTheme()
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: insets.top + 8, left: 16, right: 16, alignItems: 'center', gap: 8 }}>
      {items.map((t) => (
        <Animated.View
          key={t.id}
          entering={FadeInUp.duration(200)}
          exiting={FadeOutUp.duration(180)}
          style={{
            maxWidth: 420,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 16,
            paddingVertical: 10,
            borderRadius: radius.xl,
            borderCurve: 'continuous',
            backgroundColor: c.text,
            boxShadow: `0 8px 24px ${alpha('#000000', 0.25)}`,
          }}
        >
          <Icon name={t.kind === 'error' ? 'exclamationmark.circle.fill' : t.kind === 'success' ? 'checkmark.circle.fill' : 'info.circle.fill'} size={16} color={t.kind === 'error' ? c.danger : c.bg} />
          <AppText variant="callout" style={{ color: c.bg }} numberOfLines={3}>
            {t.text}
          </AppText>
        </Animated.View>
      ))}
    </View>
  )
}
