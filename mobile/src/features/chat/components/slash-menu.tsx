import { Pressable, ScrollView, View } from 'react-native'
import { Icon } from '@/components/icon'
import { AppText } from '@/components/text'
import { alpha, radius, useTheme } from '@/theme'
import type { SlashCommand } from '../slash-commands'

const unavailable: Record<string, string> = {
  retry: 'Retry needs an existing reply and an online connection.',
  voice: 'Spoken replies are off in a chat with memory off.',
  research: 'Connect a Brain with research enabled to use this command.',
  agent: 'Wait for this chat to be ready before choosing an assistant.',
}

interface Props {
  commands: SlashCommand[]
  query: string
  maxHeight: number
  onChoose: (command: SlashCommand) => void
  onKeepText: () => void
}

export function SlashMenu({ commands, query, maxHeight, onChoose, onKeepText }: Props) {
  const { c } = useTheme()
  return (
    <View style={{ borderRadius: radius.lg, marginBottom: 6, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, overflow: 'hidden' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 15, minHeight: 38 }}>
        <AppText variant="label" color="muted" style={{ flex: 1 }} accessibilityRole="header" accessibilityLiveRegion="polite">
          {commands.length ? 'Commands' : 'No matching commands'}
        </AppText>
        <Pressable accessibilityRole="button" accessibilityLabel="Use as text" onPress={onKeepText} style={{ minHeight: 44, paddingHorizontal: 14, justifyContent: 'center' }}>
          <AppText variant="label" color="accent">Use as text</AppText>
        </Pressable>
      </View>
      {!commands.length && Object.hasOwn(unavailable, query) ? (
        <AppText variant="caption" color="muted" style={{ paddingHorizontal: 15, paddingBottom: 12 }}>{unavailable[query]}</AppText>
      ) : null}
      {commands.length ? (
        <ScrollView key={query} keyboardShouldPersistTaps="always" style={{ maxHeight }} contentContainerStyle={{ paddingHorizontal: 6, paddingBottom: 5 }}>
          {commands.map((item) => (
            <Pressable
              key={item.name}
              accessibilityRole="button"
              accessibilityLabel={'/' + item.name}
              accessibilityHint={item.title}
              onPress={() => onChoose(item)}
              style={({ pressed }) => ({
                flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 10,
                minHeight: 46, gap: 10, borderRadius: radius.md,
                backgroundColor: pressed || item.name === query ? alpha(c.accent, 0.12) : 'transparent',
              })}
            >
              <Icon name={item.icon} color={c.accent} size={18} />
              <AppText variant="callout" weight="600" maxFontSizeMultiplier={1.4}>/{item.name}</AppText>
              <AppText variant="caption" color="muted" style={{ flex: 1, textAlign: 'right' }} maxFontSizeMultiplier={1.5}>{item.title}</AppText>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  )
}
