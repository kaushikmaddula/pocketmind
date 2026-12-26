import type { Assistant } from '@shared/protocol'
import { Pressable, ScrollView, View } from 'react-native'
import { Icon, type IconName } from '@/components/icon'
import { AppText } from '@/components/text'
import { alpha, radius, useTheme } from '@/theme'

function Shortcut({ icon, label, hint, onPress }: { icon: IconName; label: string; hint: string; onPress(): void }) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14,
        minHeight: 66, backgroundColor: pressed ? c.surface2 : c.surface,
      })}
    >
      <Icon name={icon} size={21} color={c.accent} weight="medium" />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText weight="500">{label}</AppText>
        <AppText variant="caption" color="muted">{hint}</AppText>
      </View>
      <Icon name="chevron.right" size={13} color={c.muted} weight="semibold" />
    </Pressable>
  )
}

interface Props {
  incognito: boolean
  assistants: Assistant[]
  selectedAssistantId?: string
  onPickAssistant(id: string): void
  bottomInset: number
  onSources?: () => void
  onResearch?: () => void
  onCouncil?: () => void
  onAttach(): void
  onUsage(): void
  onTasks(): void
  onMemory(): void
}

/** Shortcuts change modes or open a picker. They never submit a message or overwrite a draft. */
export function EmptyChat({ incognito, assistants, selectedAssistantId, onPickAssistant, bottomInset, onSources, onResearch, onCouncil, onAttach, onUsage, onTasks, onMemory }: Props) {
  const { c } = useTheme()
  const divider = <View style={{ height: 1, marginLeft: 51, backgroundColor: c.border }} />
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingBottom: bottomInset + 22, paddingTop: 22, gap: 22 }}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets
    >
      <View style={{ paddingHorizontal: 24, gap: 7 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name={incognito ? 'eye.slash' : 'sparkles'} size={16} color={c.accent} />
          <AppText color="accent" variant="callout" weight="600">{incognito ? 'Memory off' : 'PocketMind'}</AppText>
        </View>
        <AppText variant="title" accessibilityRole="header" style={{ fontSize: 31, lineHeight: 38, letterSpacing: -0.8 }}>
          What’s on your mind?
        </AppText>
        {incognito ? (
          <AppText variant="callout" color="muted">
            This chat skips saved memories and learning. Messages still appear in your history until you delete them.
          </AppText>
        ) : null}
      </View>
      <View style={{ marginHorizontal: 20, overflow: 'hidden', borderRadius: radius.xl, borderCurve: 'continuous', backgroundColor: c.surface }}>
        {onSources ? (
          <>
            <Shortcut icon="magnifyingglass" label="Find sources" hint="Search Exa directly without a model call" onPress={onSources} />
            {divider}
          </>
        ) : null}
        {onResearch ? (
          <>
            <Shortcut icon="globe" label="Deep research" hint="Search with Exa and compare sources" onPress={onResearch} />
            {divider}
          </>
        ) : null}
        {onCouncil ? (
          <>
            <Shortcut icon="person.3" label="Ask a council" hint="Combine answers from 2–4 models" onPress={onCouncil} />
            {divider}
          </>
        ) : null}
        <Shortcut icon="paperclip" label="Work with a file" hint="Choose a photo, PDF or document" onPress={onAttach} />
      </View>
      {assistants.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }} style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
          {assistants.map((a) => {
            const selected = a.id === selectedAssistantId
            return (
              <Pressable
                key={a.id} accessibilityRole="button"
                accessibilityLabel={`${a.name}${a.description ? `, ${a.description}` : ''}`}
                accessibilityState={{ selected }} onPress={() => onPickAssistant(a.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: selected ? alpha(c.accent, 0.16) : c.surface }}
              >
                <AppText maxFontSizeMultiplier={1.4}>{a.emoji}</AppText>
                <AppText variant="callout" weight="500" color={selected ? 'accent' : 'text'} maxFontSizeMultiplier={1.6}>{a.name}</AppText>
              </Pressable>
            )
          })}
        </ScrollView>
      ) : null}
      <View style={{ paddingHorizontal: 14, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}>
        {([
          ['Memory', 'brain.head.profile', onMemory],
          ['Tasks', 'checklist', onTasks],
          ['Usage', 'chart.bar', onUsage],
        ] as const).map(([label, icon, onPress]) => (
          <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, minHeight: 44, opacity: pressed ? 0.5 : 1 })}>
            <Icon name={icon} size={15} color={c.muted} />
            <AppText variant="label" color="muted">{label}</AppText>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  )
}
