import { Image } from 'expo-image'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { AppText } from '@/components/text'
import { PairForm } from '@/features/pairing/pair-form'
import { onDeviceAvailability } from '@/native/onDevice'
import { useTheme } from '@/theme'

const highlights = [
  ['bubble.left.and.bubble.right', 'Ask a question', 'Chat with DeepSeek Flash through OpenRouter.'],
  ['doc.text.magnifyingglass', 'Check the sources', 'Research with Exa and open the original pages.'],
  ['brain.head.profile', 'Choose what stays', 'Save a preference, limit it to a project or turn memory off.'],
] as const

export default function PairScreen() {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const [connecting, setConnecting] = useState(false)
  const device = onDeviceAvailability()
  return (
    <KeyboardAwareScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingTop: insets.top + 22, paddingBottom: insets.bottom + 22 }}
      keyboardShouldPersistTaps="handled"
      bottomOffset={24}
    >
      <View style={{ width: '100%', maxWidth: 460, alignSelf: 'center', gap: 30 }}>
        <View style={{ gap: 14 }}>
          <Image source={require('@/assets/images/icon.png')} style={{ width: 64, height: 64, borderRadius: 16, borderCurve: 'continuous' }} accessibilityIgnoresInvertColors accessibilityElementsHidden />
          <AppText variant="title" style={{ fontSize: 34, lineHeight: 41, letterSpacing: -1 }} accessibilityRole="header">
            {connecting ? 'Pair your iPhone' : 'PocketMind'}
          </AppText>
          <AppText color="muted">{connecting ? 'Your Brain stores chats and memory. Confirm its address before entering the owner token.' : 'One place for your questions, research and projects.'}</AppText>
        </View>
        {connecting ? (
          <View style={{ gap: 10 }}>
            <PairForm />
            <Button label="Back" variant="ghost" onPress={() => setConnecting(false)} />
          </View>
        ) : (
          <>
            <View style={{ gap: 24 }}>
              {highlights.map(([name, title, hint]) => (
                <View key={title} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 16 }}>
                  <View style={{ paddingTop: 3 }}><Icon name={name} size={24} color={c.accent} /></View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <AppText variant="heading">{title}</AppText>
                    <AppText color="muted" variant="callout">{hint}</AppText>
                  </View>
                </View>
              ))}
            </View>
            <View style={{ gap: 12 }}>
              <Button label="Connect my Brain" icon="lock" size="lg" block onPress={() => setConnecting(true)} />
              {device.available ? <Button label="Write offline on this iPhone" variant="secondary" icon="iphone" size="lg" block onPress={() => router.push('/local')} /> : null}
              <AppText color="muted" variant="caption" center>Cloud chats use your own OpenRouter account. Your API key stays on the server.</AppText>
            </View>
          </>
        )}
      </View>
    </KeyboardAwareScrollView>
  )
}
