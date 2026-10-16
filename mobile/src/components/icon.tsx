import { SymbolView, type SymbolViewProps } from 'expo-symbols'
import type { ColorValue } from 'react-native'
import { useTheme } from '@/theme'

export type IconName = SymbolViewProps['name']

/** SF Symbol in a theme colour. Decorative by default (the control around it carries the label). */
export function Icon({ name, size = 20, color, weight = 'regular' }: { name: IconName; size?: number; color?: ColorValue; weight?: SymbolViewProps['weight'] }) {
  const { c } = useTheme()
  return (
    <SymbolView
      name={name}
      size={size}
      tintColor={color ?? c.text}
      weight={weight}
      resizeMode="scaleAspectFit"
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  )
}
