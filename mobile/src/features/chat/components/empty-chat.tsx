import type { Assistant } from '@shared/protocol'
import { Pressable, ScrollView, View } from 'react-native'
import { Icon } from '@/components/icon'
import { AppText } from '@/components/text'
import { alpha, radius, useTheme } from '@/theme'

interface Suggestion {
  title: string
  hint: string
  prompt: string
}

/** v1 starter prompts, plus ones that show off what the Brain can now do. */
const SUGGESTIONS: Suggestion[] = [
  { title: 'Research something', hint: 'with sources, in the background', prompt: 'Research the best budget mesh Wi-Fi for a 3-floor house in India.' },
  { title: 'Remind me', hint: 'adds it to Reminders', prompt: 'Remind me to call the supplier tomorrow at 9.' },
  { title: 'Plan my week', hint: 'work, exercise and friends', prompt: 'Help me plan a balanced week with work, exercise and time with friends.' },
  { title: 'Write an email', hint: 'asking for a day off', prompt: 'Help me write a friendly email asking my manager for next Friday off.' },
  { title: 'Make a chart', hint: 'of my AI spend this week', prompt: 'Make a chart of my AI spend this week.' },
]

export function SuggestionRow({ onPick }: { onPick(prompt: string): void }) {
  const { c, dark } = useTheme()
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingTop: 4, paddingBottom: 6 }} accessibilityLabel="Suggestions">
      {SUGGESTIONS.map((s) => (
        <Pressable
          key={s.title}
          accessibilityRole="button"
          accessibilityLabel={`${s.title}, ${s.hint}`}
          accessibilityHint="Puts this prompt in the message box"
          onPress={() => onPick(s.prompt)}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 16,
            paddingVertical: 10,
            borderRadius: radius.lg,
            borderCurve: 'continuous',
            borderWidth: dark ? 0 : 1,
            borderColor: c.border,
            backgroundColor: pressed ? c.surface2 : dark ? c.surface : c.bg,
            transform: [{ scale: pressed ? 0.98 : 1 }],
          })}
        >
          <AppText variant="callout" weight="500" maxFontSizeMultiplier={1.6}>
            {s.title}
          </AppText>
          <AppText variant="caption" color="muted" maxFontSizeMultiplier={1.6}>
            {s.hint}
          </AppText>
        </Pressable>
      ))}
    </ScrollView>
  )
}

/** "What can I help with?" + assistant picker (v1 EmptyState). */
export function EmptyChat({
  incognito,
  assistants,
  selectedAssistantId,
  onPickAssistant,
  bottomInset,
}: {
  incognito: boolean
  assistants: Assistant[]
  selectedAssistantId?: string
  onPickAssistant(id: string): void
  bottomInset: number
}) {
  const { c } = useTheme()
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: bottomInset, paddingTop: 24, gap: 22 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
      {incognito ? (
        <View style={{ alignItems: 'center', gap: 8, paddingHorizontal: 32 }}>
          <Icon name="eye.slash" size={26} color={c.muted} />
          <AppText variant="title" center accessibilityRole="header">
            Incognito chat
          </AppText>
          <AppText variant="callout" color="muted" center>
            Memory isn’t read or updated, and this chat isn’t used for learning.
          </AppText>
        </View>
      ) : (
        <AppText variant="title" center accessibilityRole="header" style={{ paddingHorizontal: 20 }}>
          What can I help with?
        </AppText>
      )}
      {assistants.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }} style={{ alignSelf: 'stretch', flexGrow: 0 }} keyboardShouldPersistTaps="handled">
          {assistants.map((a) => {
            const selected = a.id === selectedAssistantId
            return (
              <Pressable
                key={a.id}
                accessibilityRole="button"
                accessibilityLabel={`${a.name}${a.description ? `, ${a.description}` : ''}`}
                accessibilityState={{ selected }}
                onPress={() => onPickAssistant(a.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: selected ? alpha(c.accent, 0.16) : c.surface }}
              >
                <AppText maxFontSizeMultiplier={1.4}>{a.emoji}</AppText>
                <AppText variant="callout" weight="500" style={{ color: selected ? c.accent : c.text }} maxFontSizeMultiplier={1.6}>
                  {a.name}
                </AppText>
              </Pressable>
            )
          })}
        </ScrollView>
      ) : null}
    </ScrollView>
  )
}
