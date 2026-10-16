import { useQueryClient } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { FlatList, RefreshControl } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys, useConversations, useProjects } from '@/api/queries'
import { Button, IconButton } from '@/components/button'
import { ListGroup, ListRow } from '@/components/list'
import { prompt } from '@/components/menu'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { toast } from '@/components/toast'
import { getClient } from '@/state/connection'
import { useTheme } from '@/theme'

/** Projects group chats and library items, with their own instructions. */
export default function ProjectsScreen() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const projects = useProjects()
  const { data: conversations } = useConversations()

  const create = () =>
    prompt('New project', '', async (name) => {
      try {
        const p = await getClient().createProject({ name, emoji: '📁' })
        await qc.invalidateQueries({ queryKey: queryKeys.projects })
        router.push({ pathname: '/projects/[id]', params: { id: p.id } })
      } catch (err) {
        toast(errorCopy(err), 'error')
      }
    }, { actionLabel: 'Create', placeholder: 'Project name' })

  return (
    <>
      <Stack.Screen options={{ title: 'Projects', headerRight: () => <IconButton label="New project" icon="plus" onPress={create} /> }} />
      {projects.data === undefined ? (
        projects.error ? (
          <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
        ) : (
          <LoadingState />
        )
      ) : (
        <FlatList
          data={projects.data.length ? [projects.data] : []}
          keyExtractor={() => 'all'}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
          refreshControl={<RefreshControl refreshing={projects.isRefetching} onRefresh={() => void projects.refetch()} tintColor={c.muted} />}
          ListEmptyComponent={<EmptyState icon="folder" title="No projects yet" text="Keep related chats, files and instructions together." action={<Button label="New project" icon="plus" onPress={create} />} />}
          renderItem={({ item }) => (
            <ListGroup>
              {item.map((p) => {
                const count = (conversations ?? []).filter((cv) => cv.projectId === p.id).length
                return <ListRow key={p.id} emoji={p.emoji ?? '📁'} label={p.name} description={p.instructions ? p.instructions.slice(0, 80) : undefined} detail={count ? `${count} ${count === 1 ? 'chat' : 'chats'}` : undefined} onPress={() => router.push({ pathname: '/projects/[id]', params: { id: p.id } })} />
              })}
            </ListGroup>
          )}
        />
      )}
    </>
  )
}
