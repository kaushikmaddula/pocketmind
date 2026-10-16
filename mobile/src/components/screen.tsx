import type { ReactNode } from 'react'
import { RefreshControl, ScrollView, type ScrollViewProps } from 'react-native'
import { useTheme } from '@/theme'

/**
 * Scrolling page body under a native stack header. Safe areas come from
 * contentInsetAdjustmentBehavior; forms keep taps on controls while the keyboard is up.
 */
export function Screen({
  children,
  refreshing,
  onRefresh,
  padded = true,
  ...rest
}: ScrollViewProps & { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; padded?: boolean }) {
  const { c } = useTheme()
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={padded ? { padding: 16, paddingBottom: 40, gap: 24 } : undefined}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={c.muted} /> : undefined}
      {...rest}
    >
      {children}
    </ScrollView>
  )
}
