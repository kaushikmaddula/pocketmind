import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { Icon } from '@/components/icon'
import { Pulse } from '@/components/motion'
import { AppText } from '@/components/text'
import { Markdown } from '@/features/markdown/markdown'
import { useTheme } from '@/theme'

export function thoughtLabel(ms: number | undefined): string {
  if (ms === undefined) return 'Thought process'
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `Thought for ${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `Thought for ${minutes}m${rest ? ` ${rest}s` : ''}`
}

/** "Thinking" (pulsing) while reasoning streams, then a collapsed "Thought for Ns" row; tap to read it. */
export function ThinkingBlock({ text, thinking, durationMs }: { text: string; thinking: boolean; durationMs?: number }) {
  const { c } = useTheme()
  const [open, setOpen] = useState(false)
  const label = thinking ? 'Thinking' : thoughtLabel(durationMs)
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={open ? 'Hides the reasoning' : 'Shows the reasoning'}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        hitSlop={8}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32, alignSelf: 'flex-start' }}
      >
        <Pulse active={thinking}>
          <AppText variant="callout" color="muted" weight={thinking ? '500' : '400'}>
            {label}
          </AppText>
        </Pulse>
        <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
          <Icon name="chevron.right" size={12} color={c.muted} weight="semibold" />
        </View>
      </Pressable>
      {open ? (
        <ScrollView style={{ maxHeight: thinking ? 200 : undefined, marginTop: 4, marginBottom: 8 }} nestedScrollEnabled>
          <View style={{ borderLeftWidth: 2, borderColor: c.border, paddingLeft: 14 }}>
            <Markdown text={text} streaming={thinking} size="sm" color={c.muted} />
          </View>
        </ScrollView>
      ) : null}
    </View>
  )
}
