import type { Citation } from '@shared/protocol'
import * as Clipboard from 'expo-clipboard'
import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { IconButton } from '@/components/button'
import { toast } from '@/components/toast'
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
  const [expanded, setExpanded] = useState(false)
  const listed = citations.flatMap((citation, i) => {
    try {
      const url = new URL(citation.url)
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return []
      return [{ ...citation, index: i + 1 }]
    } catch {
      return []
    }
  })
  if (!listed.length) return null
  const copyAll = () =>
    void Clipboard.setStringAsync(listed.map((c) => `[${c.index}] ${c.title || hostOf(c.url)}\n${c.url}`).join('\n\n'))
      .then(() => toast('Source links copied'))
      .catch(() => toast('Unable to copy links', 'error'))
  return (
    <View style={{ marginTop: 10, gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <AppText variant="label" color="muted" accessibilityRole="header" style={{ flex: 1 }}>
          {listed.length === 1 ? '1 source' : `${listed.length} sources`}
        </AppText>
        <IconButton label="Copy source links" icon="doc.on.doc" iconSize={16} onPress={copyAll} />
        <IconButton label={expanded ? 'Show compact sources' : 'Show full sources'} icon={expanded ? 'rectangle.compress.vertical' : 'list.bullet'} iconSize={18} accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" horizontal={!expanded} scrollEnabled={!expanded} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
        {listed.map((cit) => {
          const host = hostOf(cit.url)
          return (
            <Pressable
              key={cit.index}
              accessibilityRole="link"
              accessibilityLabel={`Source ${cit.index}: ${cit.title ?? host}, ${host}`}
              accessibilityHint="Opens the page"
              onPress={() => openLink(cit.url)}
              style={({ pressed }) => ({
                width: expanded ? '100%' : 200,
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
                  {cit.index}. {host}
                </AppText>
              </View>
              <AppText variant="caption" numberOfLines={expanded ? undefined : 2} weight="500" maxFontSizeMultiplier={1.6}>
                {cit.title ?? cit.url}
              </AppText>
              {cit.snippet ? (
                <AppText variant="small" color="muted" numberOfLines={expanded ? undefined : 2} maxFontSizeMultiplier={1.6}>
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
