import { Text, type TextProps, type TextStyle } from 'react-native'
import { useTheme, type Palette } from '@/theme'

/**
 * v1 type scale (system font): title 26/600, heading 17/600, body 16, row 16, caption 13, small 12.
 * Text scales with Dynamic Type; chrome text is capped so bars never clip.
 */
export type TextVariant = 'title' | 'heading' | 'body' | 'callout' | 'caption' | 'small' | 'mono' | 'label'

const VARIANTS: Record<TextVariant, TextStyle> = {
  title: { fontSize: 26, lineHeight: 32, fontWeight: '600', letterSpacing: -0.3 },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24 },
  callout: { fontSize: 15, lineHeight: 21 },
  caption: { fontSize: 13, lineHeight: 18 },
  small: { fontSize: 12, lineHeight: 16 },
  mono: { fontSize: 13.5, lineHeight: 21, fontFamily: 'Menlo' },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
}

export type TextColor = keyof Pick<Palette, 'text' | 'muted' | 'accent' | 'danger' | 'success' | 'bg' | 'accentFg'>

export interface AppTextProps extends TextProps {
  variant?: TextVariant
  color?: TextColor
  weight?: TextStyle['fontWeight']
  center?: boolean
}

export function AppText({ variant = 'body', color = 'text', weight, center, style, maxFontSizeMultiplier, ...rest }: AppTextProps) {
  const { c } = useTheme()
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? (variant === 'body' || variant === 'callout' ? 2.4 : 2)}
      style={[VARIANTS[variant], { color: c[color] }, weight ? { fontWeight: weight } : null, center ? { textAlign: 'center' } : null, style]}
      {...rest}
    />
  )
}
