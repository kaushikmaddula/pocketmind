import { router, Stack } from 'expo-router'
import { FlatList, RefreshControl, View } from 'react-native'
import { useAssistants } from '@/api/queries'
import { Button, IconButton } from '@/components/button'
import { ListRow } from '@/components/list'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { radius, useTheme } from '@/theme'

/** Assistants: agents with their own instructions, model, tools and memory setting. */
export default function AssistantsScreen() {
  const { c } = useTheme()
  const assistants = useAssistants()
  return (
    <>
      <Stack.Screen options={{ title: 'Assistants', headerRight: () => <IconButton label="New assistant" icon="plus" onPress={() => router.push({ pathname: '/assistants/[id]', params: { id: 'new' } })} /> }} />
      {assistants.data === undefined ? (
        assistants.error ? (
          <ErrorState error={assistants.error} onRetry={() => void assistants.refetch()} />
        ) : (
          <LoadingState />
        )
      ) : (
        <FlatList
          data={assistants.data}
          keyExtractor={(a) => a.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, gap: 8, paddingBottom: 48 }}
          refreshControl={<RefreshControl refreshing={assistants.isRefetching} onRefresh={() => void assistants.refetch()} tintColor={c.muted} />}
          ListEmptyComponent={<EmptyState icon="person.2" title="No assistants yet" text="Make one for a job you do often — a researcher, a coder, a shopper." action={<Button label="New assistant" icon="plus" onPress={() => router.push({ pathname: '/assistants/[id]', params: { id: 'new' } })} />} />}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.surface, borderRadius: radius.lg, borderCurve: 'continuous', overflow: 'hidden', flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <ListRow
                  emoji={item.emoji}
                  label={item.name}
                  description={item.description || (item.builtIn ? 'Built-in assistant' : 'Custom assistant')}
                  onPress={() => router.push({ pathname: '/assistants/[id]', params: { id: item.id } })}
                  accessibilityHint="Opens the assistant to edit"
                  chevron={false}
                />
              </View>
              <Button label="Chat" size="sm" variant="secondary" style={{ marginRight: 12 }} onPress={() => router.navigate({ pathname: '/c/[id]', params: { id: 'new', assistantId: item.id } })} accessibilityHint={`Starts a chat with ${item.name}`} />
            </View>
          )}
        />
      )}
    </>
  )
}
