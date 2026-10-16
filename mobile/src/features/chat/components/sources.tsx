import type { Citation } from '@shared/protocol'
import { Pressable, ScrollView, View } from 'react-native'
import { Icon } from '@/components/icon'
import { AppText } from '@/components/text'
import { openLink } from '@/features/markdown/markdown'
import { radius, useTheme } from '@/theme'

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Tappable source chips (no favicons: like v1, no third-party image requests) under an answer (opens the page in an in-app browser sheet). */
export function Sources({ citations }: { citations: Citation[] }) {
  const { c } = useTheme()
  if (!citations.length) return null
  return (
    <View style={{ marginTop: 10, gap: 6 }}>
      <AppText variant="label" color="muted" accessibilityRole="header">
        {citations.length === 1 ? '1 source' : `${citations.length} sources`}
      </AppText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
        {citations.map((cit, i) => {
          const host = hostOf(cit.url)
          return (
            <Pressable
              key={cit.url}
              accessibilityRole="link"
              accessibilityLabel={`Source ${i + 1}: ${cit.title ?? host}, ${host}`}
              accessibilityHint="Opens the page"
              onPress={() => openLink(cit.url)}
              style={({ pressed }) => ({
                width: 200,
                padding: 10,
                gap: 4,
                borderRadius: radius.md,
                borderCurve: 'continuous',
                backgroundColor: pressed ? c.surface2 : c.surface,
              })}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="globe" size={13} color={c.muted} />
                <AppText variant="small" color="muted" numberOfLines={1} style={{ flex: 1 }} maxFontSizeMultiplier={1.6}>
                  {i + 1}. {host}
                </AppText>
              </View>
              <AppText variant="caption" numberOfLines={2} weight="500" maxFontSizeMultiplier={1.6}>
                {cit.title ?? cit.url}
              </AppText>
              {cit.snippet ? (
                <AppText variant="small" color="muted" numberOfLines={2} maxFontSizeMultiplier={1.6}>
                  {cit.snippet}
                </AppText>
              ) : null}
            </Pressable>
          )
        })}
      </ScrollView>
    </View>
  )
}
