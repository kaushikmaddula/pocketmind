import { Image } from 'expo-image'
import { useLocalSearchParams } from 'expo-router'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { View } from 'react-native'
import { AppText } from '@/components/text'
import { PairForm } from '@/features/pairing/pair-form'
import { useTheme } from '@/theme'

/** First run: connect this iPhone to the owner's Brain (or open the demo). Deep link: pocketmind://pair?url=…&token=… */
export default function PairScreen() {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const { url, token } = useLocalSearchParams<{ url?: string; token?: string }>()
  return (
    <KeyboardAwareScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, gap: 28 }}
      keyboardShouldPersistTaps="handled"
      bottomOffset={24}
    >
      <View style={{ alignItems: 'center', gap: 12 }}>
        <Image source={require('@/assets/images/icon.png')} style={{ width: 76, height: 76, borderRadius: 18 }} accessibilityIgnoresInvertColors accessibilityElementsHidden />
        <AppText variant="title" center accessibilityRole="header">
          Connect your Brain
        </AppText>
        <AppText variant="callout" color="muted" center style={{ maxWidth: 340 }}>
          PocketMind talks to your private Brain server. Paste its address and your owner token.
        </AppText>
      </View>
      <View style={{ width: '100%', maxWidth: 480, alignSelf: 'center' }}>
        <PairForm initialUrl={url} initialToken={token} />
      </View>
    </KeyboardAwareScrollView>
  )
}
