import { Children, isValidElement, type ReactNode } from 'react'
import { Pressable, Switch, View } from 'react-native'
import { alpha, radius, useTheme } from '@/theme'
import { Icon, type IconName } from './icon'
import { AppText } from './text'

/** v1 ListGroup: small muted title, rounded surface card with hairline dividers, optional footer. */
export function ListGroup({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  const { c } = useTheme()
  const rows = Children.toArray(children).filter((child) => isValidElement(child))
  return (
    <View style={{ gap: 8 }}>
      {title ? (
        <AppText variant="label" color="muted" style={{ paddingHorizontal: 16 }} accessibilityRole="header">
          {title}
        </AppText>
      ) : null}
      <View style={{ backgroundColor: c.surface, borderRadius: radius.lg, borderCurve: 'continuous', overflow: 'hidden' }}>
        {rows.map((row, i) => (
          <View key={i}>
            {i > 0 ? <View style={{ height: 1, backgroundColor: c.border, marginLeft: 16 }} /> : null}
            {row}
          </View>
        ))}
      </View>
      {typeof footer === 'string' ? (
        <AppText variant="caption" color="muted" style={{ paddingHorizontal: 16 }}>
          {footer}
        </AppText>
      ) : (
        footer
      )}
    </View>
  )
}

export interface ListRowProps {
  icon?: IconName
  /** emoji shown instead of an SF Symbol */
  emoji?: string
  label: string
  description?: string
  /** short value on the right ("Dark", "$1.20") */
  detail?: string
  trailing?: ReactNode
  onPress?: () => void
  onLongPress?: () => void
  chevron?: boolean
  danger?: boolean
  disabled?: boolean
  accessibilityHint?: string
  /** override the spoken label */
  accessibilityLabel?: string
  numberOfLines?: number
}

export function ListRow({ icon, emoji, label, description, detail, trailing, onPress, onLongPress, chevron, danger, disabled, accessibilityHint, accessibilityLabel, numberOfLines = 1 }: ListRowProps) {
  const { c } = useTheme()
  const interactive = !!onPress && !disabled
  const body = (
    <>
      {emoji ? (
        <AppText style={{ fontSize: 20, width: 26, textAlign: 'center' }} maxFontSizeMultiplier={1.4}>
          {emoji}
        </AppText>
      ) : icon ? (
        <View style={{ width: 26, alignItems: 'center' }}>
          <Icon name={icon} size={20} color={danger ? c.danger : c.text} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <AppText numberOfLines={numberOfLines} style={{ color: danger ? c.danger : disabled ? c.muted : c.text }}>
          {label}
        </AppText>
        {description ? (
          <AppText variant="caption" color="muted">
            {description}
          </AppText>
        ) : null}
      </View>
      {detail ? (
        <AppText variant="callout" color="muted" numberOfLines={1} style={{ maxWidth: '45%', flexShrink: 1 }}>
          {detail}
        </AppText>
      ) : null}
      {trailing}
      {(chevron ?? (interactive && !trailing)) ? <Icon name="chevron.right" size={14} color={alpha(c.muted, 0.7)} weight="semibold" /> : null}
    </>
  )
  const rowStyle = { minHeight: 52, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 }
  if (!onPress && !onLongPress) {
    return (
      <View style={rowStyle} accessible={!trailing} accessibilityLabel={accessibilityLabel}>
        {body}
      </View>
    )
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [label, detail, description].filter(Boolean).join(', ')}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [rowStyle, { backgroundColor: pressed ? alpha(c.text, 0.08) : 'transparent' }]}
    >
      {body}
    </Pressable>
  )
}

/** Row with an iOS switch. The whole row is one accessible switch. */
export function SwitchRow({ label, description, value, onValueChange, disabled, icon }: { label: string; description?: string; value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean; icon?: IconName }) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={description}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      style={{ minHeight: 52, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      {icon ? (
        <View style={{ width: 26, alignItems: 'center' }}>
          <Icon name={icon} size={20} />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>
        <AppText style={{ color: disabled ? c.muted : c.text }}>{label}</AppText>
        {description ? (
          <AppText variant="caption" color="muted">
            {description}
          </AppText>
        ) : null}
      </View>
      <Switch value={value} onValueChange={onValueChange} disabled={disabled} trackColor={{ true: c.success }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden />
    </Pressable>
  )
}
