import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { memo, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { Icon } from '@/components/icon'
import { AppText } from '@/components/text'
import { alpha, radius, useTheme } from '@/theme'
import { highlight } from './highlight'

/** v1 code block: language header with Copy, horizontally scrolling highlighted code. */
export const CodeBlock = memo(function CodeBlock({ code, language }: { code: string; language?: string }) {
  const { c, dark } = useTheme()
  const [copied, setCopied] = useState(false)
  const spans = useMemo(() => highlight(code.replace(/\n$/, ''), language, c.hl), [code, language, c.hl])
  const copy = async () => {
    await Clipboard.setStringAsync(code.replace(/\n$/, ''))
    void Haptics.selectionAsync()
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }
  return (
    <View style={{ backgroundColor: c.surface, borderRadius: radius.md, borderCurve: 'continuous', overflow: 'hidden', borderWidth: dark ? 0 : 1, borderColor: c.border }}>
      <View style={{ height: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 14, paddingRight: 4, backgroundColor: alpha(c.text, 0.04) }}>
        <AppText variant="small" color="muted" weight="500" numberOfLines={1} maxFontSizeMultiplier={1.4}>
          {(language || 'code').toLowerCase()}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : 'Copy code'}
          onPress={copy}
          hitSlop={6}
          style={({ pressed }) => ({ height: 32, minWidth: 44, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 8, backgroundColor: pressed ? c.surface2 : 'transparent' })}
        >
          <Icon name={copied ? 'checkmark' : 'doc.on.doc'} size={13} color={c.muted} />
          <AppText variant="small" color="muted" weight="500" maxFontSizeMultiplier={1.4}>
            {copied ? 'Copied' : 'Copy'}
          </AppText>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 14 }}>
        <Text
          selectable
          accessibilityLabel={`${language || 'Code'}: ${code}`}
          maxFontSizeMultiplier={1.8}
          style={{ fontFamily: 'Menlo', fontSize: 13, lineHeight: 20, color: c.text }}
        >
          {spans.map((s, i) => (
            <Text key={i} style={{ color: s.color, backgroundColor: s.bg, fontStyle: s.italic ? 'italic' : undefined, fontWeight: s.bold ? '600' : undefined }}>
              {s.text}
            </Text>
          ))}
        </Text>
      </ScrollView>
    </View>
  )
})
