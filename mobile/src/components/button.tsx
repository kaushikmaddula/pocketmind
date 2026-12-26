import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native'
import { alpha, radius, useTheme } from '@/theme'
import { Icon, type IconName } from './icon'
import { AppText } from './text'

/**
 * v1 buttons. primary: high-contrast (text colour fill) · secondary: neutral fill · ghost: no fill ·
 * danger: red label on neutral · destructive: solid red. Disabled filled buttons go neutral grey.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'destructive'

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string
  variant?: ButtonVariant
  size?: 'lg' | 'md' | 'sm'
  icon?: IconName
  loading?: boolean
  block?: boolean
  style?: StyleProp<ViewStyle>
}

const HEIGHT = { lg: 50, md: 44, sm: 36 }
const FONT = { lg: 16, md: 15, sm: 14 }

export function Button({ label, variant = 'primary', size = 'md', icon, loading, block, disabled, style, ...rest }: ButtonProps) {
  const { c } = useTheme()
  const inactive = disabled && !loading
  const bg = inactive
    ? variant === 'ghost'
      ? 'transparent'
      : c.surface2
    : { primary: c.accent, secondary: c.surface2, ghost: 'transparent', danger: c.surface2, destructive: c.danger }[variant]
  const fg = inactive ? (variant === 'danger' ? alpha(c.danger, 0.5) : c.muted) : { primary: c.accentFg, secondary: c.text, ghost: c.text, danger: c.danger, destructive: c.bg }[variant]

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled || !!loading, busy: !!loading }}
      disabled={disabled || loading}
      hitSlop={size === 'sm' ? 4 : 0}
      style={({ pressed }) => [
        {
          minHeight: HEIGHT[size],
          paddingHorizontal: size === 'sm' ? 12 : size === 'md' ? 16 : 20,
          paddingVertical: 6,
          borderRadius: radius.md,
          borderCurve: 'continuous',
          backgroundColor: pressed && variant === 'ghost' ? alpha(c.text, 0.1) : bg,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          opacity: loading ? 0.8 : pressed && variant !== 'ghost' ? 0.88 : 1,
          transform: [{ scale: pressed ? 0.98 : 1 }],
          alignSelf: block ? 'stretch' : 'auto',
        },
        style,
      ]}
      {...rest}
    >
      {loading ? <ActivityIndicator size="small" color={fg} /> : icon ? <Icon name={icon} size={FONT[size] + 2} color={fg} /> : null}
      <AppText style={{ color: fg, fontSize: FONT[size], fontWeight: '500', lineHeight: FONT[size] + 5 }} numberOfLines={2} center>
        {label}
      </AppText>
    </Pressable>
  )
}

export interface IconButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  /** required: VoiceOver label */
  label: string
  icon: IconName
  variant?: 'ghost' | 'filled' | 'accent'
  size?: 'md' | 'sm'
  iconSize?: number
  color?: string
  style?: StyleProp<ViewStyle>
  /** shown instead of the icon */
  children?: ReactNode
}

/** Round icon button with a 44pt touch target (small ones keep the target via hitSlop). */
export function IconButton({ label, icon, variant = 'ghost', size = 'md', iconSize, color, disabled, style, children, ...rest }: IconButtonProps) {
  const { c } = useTheme()
  const box = size === 'md' ? 44 : 36
  const bg = variant === 'filled' ? c.surface2 : variant === 'accent' ? c.accent : 'transparent'
  const fg = color ?? (variant === 'accent' ? c.accentFg : c.text)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={size === 'sm' ? 4 : 0}
      style={({ pressed }) => [
        {
          width: box,
          height: box,
          borderRadius: box / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: pressed && variant === 'ghost' ? alpha(c.text, 0.1) : bg,
          opacity: disabled ? 0.4 : 1,
          transform: [{ scale: pressed ? 0.95 : 1 }],
        },
        style,
      ]}
      {...rest}
    >
      {children ?? <Icon name={icon} size={iconSize ?? (size === 'md' ? 21 : 17)} color={fg} />}
    </Pressable>
  )
}

/** Small pill (filters, toggles in the composer, source chips). */
export function Chip({
  label,
  icon,
  selected,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  tone = 'neutral',
}: {
  label: string
  icon?: IconName
  selected?: boolean
  onPress?: () => void
  accessibilityLabel?: string
  accessibilityHint?: string
  tone?: 'neutral' | 'accent'
}) {
  const { c } = useTheme()
  const active = selected || tone === 'accent'
  const fg = active ? c.accent : c.muted
  const body = (
    <View
      style={{
        minHeight: 32,
        paddingHorizontal: 12,
        borderRadius: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: active ? alpha(c.accent, 0.14) : c.surface,
      }}
    >
      {icon ? <Icon name={icon} size={14} color={fg} /> : null}
      <AppText variant="label" style={{ color: active ? c.accent : c.text }} numberOfLines={1} maxFontSizeMultiplier={1.6}>
        {label}
      </AppText>
    </View>
  )
  if (!onPress) return body
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={selected !== undefined ? { selected } : undefined}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      {body}
    </Pressable>
  )
}
