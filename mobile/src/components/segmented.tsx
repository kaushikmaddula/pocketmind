import * as Haptics from 'expo-haptics'
import { Pressable, View } from 'react-native'
import { radius, useTheme } from '@/theme'
import { AppText } from './text'

/** v1 SegmentedControl: surface track, raised pill on the selected option. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  const { c, dark } = useTheme()
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', padding: 3, borderRadius: radius.md, borderCurve: 'continuous', backgroundColor: c.surface2, gap: 2 }}>
      {options.map((o) => {
        const selected = o.value === value
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ selected, checked: selected }}
            onPress={() => {
              if (selected) return
              void Haptics.selectionAsync()
              onChange(o.value)
            }}
            style={{
              flex: 1,
              minHeight: 44,
              paddingHorizontal: 3,
              borderRadius: 9,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: selected ? (dark ? c.border : c.bg) : 'transparent',
              boxShadow: selected && !dark ? '0 1px 3px rgba(0,0,0,0.12)' : undefined,
            }}
          >
            <AppText variant="callout" weight={selected ? '600' : '400'} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.85} maxFontSizeMultiplier={1.5} style={{ textAlign: 'center', color: selected ? c.text : c.muted }}>
              {o.label}
            </AppText>
          </Pressable>
        )
      })}
    </View>
  )
}
