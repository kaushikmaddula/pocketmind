import { DatePicker, Host } from '@expo/ui/swift-ui'
import { labelsHidden } from '@expo/ui/swift-ui/modifiers'
import * as Haptics from 'expo-haptics'
import { View } from 'react-native'
import { useTheme } from '@/theme'
import { IconButton } from './button'
import { AppText } from './text'

/** Native SwiftUI hour/minute picker (compact style), in local time. */
export function TimePicker({ hour, minute, onChange, label }: { hour: number; minute: number; onChange(hour: number, minute: number): void; label: string }) {
  const { dark } = useTheme()
  const selection = new Date(2026, 0, 1, hour, minute, 0, 0)
  return (
    <Host matchContents colorScheme={dark ? 'dark' : 'light'}>
      <DatePicker modifiers={[labelsHidden()]} title={label} selection={selection} displayedComponents={['hourAndMinute']} onDateChange={(d) => onChange(d.getHours(), d.getMinutes())} />
    </Host>
  )
}

/** − value + with VoiceOver "adjustable" support. */
export function Stepper({ label, value, min, max, step = 1, format, onChange }: { label: string; value: number; min: number; max: number; step?: number; format?: (v: number) => string; onChange(v: number): void }) {
  const { c } = useTheme()
  const set = (v: number) => {
    const next = Math.min(max, Math.max(min, v))
    if (next !== value) {
      void Haptics.selectionAsync()
      onChange(next)
    }
  }
  const text = format ? format(value) : String(value)
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => set(value + (e.nativeEvent.actionName === 'increment' ? step : -step))}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
    >
      <IconButton label={`Less ${label}`} icon="minus" size="sm" variant="filled" disabled={value <= min} onPress={() => set(value - step)} importantForAccessibility="no" accessibilityElementsHidden />
      <AppText style={{ minWidth: 44, textAlign: 'center', fontVariant: ['tabular-nums'], color: c.text }}>{text}</AppText>
      <IconButton label={`More ${label}`} icon="plus" size="sm" variant="filled" disabled={value >= max} onPress={() => set(value + step)} importantForAccessibility="no" accessibilityElementsHidden />
    </View>
  )
}
