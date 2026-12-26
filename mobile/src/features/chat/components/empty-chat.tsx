import { router } from 'expo-router'
import { Keyboard, Pressable, ScrollView, View } from 'react-native'
import { Icon, type IconName } from '@/components/icon'
import { AppText } from '@/components/text'
import { alpha, radius, useTheme } from '@/theme'

/** Source search is a separate screen. Never send the draft as a search query. */
export function openSourceSearch() {
  Keyboard.dismiss()
  router.push('/sources')
}

function Shortcut({ icon, label, onPress }: { icon: IconName; label: string; onPress(): void }) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, paddingHorizontal: 14, paddingVertical: 8, gap: 7, maxWidth: '100%',
        flexDirection: 'row', alignItems: 'center', borderRadius: 22,
        backgroundColor: pressed ? c.surface2 : c.surface,
      })}
    >
      <Icon name={icon} size={17} color={c.muted} weight="medium" />
      <AppText variant="callout" weight="500" style={{ flexShrink: 1 }}>{label}</AppText>
    </Pressable>
  )
}

interface Props {
  incognito: boolean
  bottomInset: number
  keyboardVisible?: boolean
  onResearch?: () => void
  onAttach(): void
  onAssistant?: () => void
}

/** One prominent route to public sources plus shortcuts that leave the draft intact. */
export function EmptyChat({ incognito, bottomInset, keyboardVisible, onResearch, onAttach, onAssistant }: Props) {
  const { c } = useTheme()
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: keyboardVisible ? 'flex-start' : 'center', paddingBottom: bottomInset + 24, paddingTop: keyboardVisible ? 12 : 24 }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="never"
    >
      <View style={{ width: '100%', maxWidth: 540, alignSelf: 'center', gap: 22, paddingHorizontal: 22 }}>
        {!keyboardVisible ? (
          <View style={{ gap: 9 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <Icon name={incognito ? 'eye.slash' : 'sparkles'} size={17} color={c.accent} weight="medium" />
              <AppText variant="callout" weight="600" color="accent">{incognito ? 'Memory off' : 'PocketMind'}</AppText>
            </View>
            <AppText variant="title" accessibilityRole="header" style={{ fontSize: 30, lineHeight: 36, letterSpacing: -0.8 }}>
              What’s on your mind?
            </AppText>
            {incognito ? (
              <AppText variant="callout" color="muted">
                This chat skips memories and learning. Messages stay in your history until you delete them.
              </AppText>
            ) : null}
          </View>
        ) : null}
        <View style={{ gap: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search sources"
            accessibilityHint="Opens a separate web search with Exa"
            onPress={openSourceSearch}
            style={({ pressed }) => ({
              minHeight: 56, paddingHorizontal: 16, paddingVertical: 12, gap: 12,
              borderRadius: radius.lg, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center',
              backgroundColor: alpha(c.accent, pressed ? 0.2 : 0.1),
            })}
          >
            <Icon name="magnifyingglass" size={20} color={c.accent} weight="semibold" />
            <AppText weight="600" style={{ flex: 1 }}>Search sources</AppText>
            <Icon name="arrow.right" size={17} color={c.accent} weight="semibold" />
          </Pressable>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {onResearch ? <Shortcut icon="doc.text.magnifyingglass" label="Research" onPress={onResearch} /> : null}
            <Shortcut icon="paperclip" label="Add file" onPress={onAttach} />
            {onAssistant ? <Shortcut icon="person.crop.circle" label="Assistant" onPress={onAssistant} /> : null}
          </View>
        </View>
      </View>
    </ScrollView>
  )
}
