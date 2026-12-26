import { useQuery } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { View } from 'react-native'
import { queryKeys } from '@/api/queries'
import { Button, IconButton } from '@/components/button'
import { Screen } from '@/components/screen'
import { EmptyState, QueryBoundary } from '@/components/states'
import { AppText } from '@/components/text'
import { Markdown } from '@/features/markdown/markdown'
import { getClient } from '@/state/connection'
import { toBrainError } from '@/api/errors'

/** The latest morning briefing. */
export default function BriefingScreen() {
  const briefing = useQuery({ queryKey: queryKeys.briefing, queryFn: () => getClient().briefing() })
  const none = briefing.error && toBrainError(briefing.error).code === 'not_found' && !/no route/i.test(toBrainError(briefing.error).message)
  return (
    <Screen refreshing={briefing.isRefetching} onRefresh={() => void briefing.refetch()}>
      <Stack.Screen options={{ title: 'Briefing', headerRight: () => <IconButton label="Briefing settings" icon="slider.horizontal.3" onPress={() => router.push('/settings/briefing')} /> }} />
      {none ? (
        <EmptyState icon="sun.horizon" title="No briefing yet" text="Enable a morning briefing and choose what you want to see each day." action={<Button label="Briefing settings" variant="secondary" onPress={() => router.push('/settings/briefing')} />} />
      ) : (
        <QueryBoundary query={briefing} loadingLabel="Loading briefing">
          {(b) => (
            <View style={{ gap: 8 }}>
              <AppText variant="caption" color="muted">
                {new Date(b.createdAt).toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}
              </AppText>
              <Markdown text={b.markdown} />
            </View>
          )}
        </QueryBoundary>
      )}
    </Screen>
  )
}
