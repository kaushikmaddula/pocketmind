import { Stack } from 'expo-router'
import { Screen } from '@/components/screen'
import { LibraryList } from '@/features/library/library-list'

export default function LibraryScreen() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Library' }} />
      <LibraryList />
    </Screen>
  )
}
