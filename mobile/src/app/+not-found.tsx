import { router, Stack } from 'expo-router'
import { View } from 'react-native'
import { Button } from '@/components/button'
import { EmptyState } from '@/components/states'
import { useTheme } from '@/theme'

export default function NotFound() {
  const { c } = useTheme()
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, justifyContent: 'center' }}>
      <Stack.Screen options={{ title: 'Not found' }} />
      <EmptyState icon="questionmark.circle" title="That page doesn't exist" text="The link may be old." action={<Button label="Go to chat" onPress={() => router.replace('/')} />} />
    </View>
  )
}
