import { useQueryClient } from '@tanstack/react-query'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys, useConversations, useProjects } from '@/api/queries'
import { Button, IconButton } from '@/components/button'
import { ListGroup, ListRow } from '@/components/list'
import { confirm, prompt, showMenu } from '@/components/menu'
import { Screen } from '@/components/screen'
import { ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { LibraryList } from '@/features/library/library-list'
import { getClient, useConnection } from '@/state/connection'

/** One project: its instructions, its chats (start a new one inside it) and its library. */
export default function ProjectScreen() {
  const qc = useQueryClient()
  const { id } = useLocalSearchParams<{ id: string }>()
  const scoped = useConnection((s) => s.me?.features.includes('project_memory'))
  const projects = useProjects()
  const { data: conversations } = useConversations()
  const project = projects.data?.find((p) => p.id === id)
  const [instructionsState, setInstructions] = useState<string | null>(null)
  const instructions = instructionsState ?? project?.instructions ?? ''
  const [saving, setSaving] = useState(false)

  if (!project) {
    if (projects.error) return <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
    if (projects.data) return <ErrorState error={new Error('That project no longer exists.')} />
    return <LoadingState />
  }

  const chats = (conversations ?? []).filter((cv) => cv.projectId === id)
  const patch = async (p: { name?: string; emoji?: string; instructions?: string }) => {
    try {
      await getClient().updateProject(id, p)
      await qc.invalidateQueries({ queryKey: queryKeys.projects })
      return true
    } catch (err) {
      toast(errorCopy(err), 'error')
      return false
    }
  }

  const menu = () =>
    showMenu([
      { label: 'Rename', onPress: () => prompt('Rename project', project.name, (name) => void patch({ name })) },
      { label: 'Change emoji', onPress: () => prompt('Project emoji', project.emoji ?? '📁', (emoji) => void patch({ emoji: [...emoji][0] ?? '📁' })) },
      {
        label: 'Delete project',
        destructive: true,
        onPress: () =>
          confirm('Delete this project?', 'Its chats and library items stay, just without a project.', 'Delete', async () => {
            try {
              await getClient().deleteProject(id)
              await qc.invalidateQueries({ queryKey: queryKeys.projects })
              void qc.invalidateQueries({ queryKey: queryKeys.conversations })
              router.back()
            } catch (err) {
              toast(errorCopy(err), 'error')
            }
          }),
      },
    ])

  const dirty = instructions !== (project.instructions ?? '')

  return (
    <Screen>
      <Stack.Screen options={{ title: `${project.emoji ?? '📁'} ${project.name}`, headerRight: () => <IconButton label="Project options" icon="ellipsis" onPress={menu} /> }} />
      <Button label="New chat in this project" icon="square.and.pencil" onPress={() => router.navigate({ pathname: '/c/[id]', params: { id: 'new', projectId: id } })} />
      <View style={{ gap: 8 }}>
        <TextField label="Project instructions" value={instructions} onChangeText={setInstructions} lines={4} placeholder="Context every chat in this project should know" />
        {dirty ? (
          <Button
            label="Save instructions"
            size="sm"
            loading={saving}
            style={{ alignSelf: 'flex-end' }}
            onPress={async () => {
              setSaving(true)
              if (await patch({ instructions })) {
                setInstructions(null)
                toast('Saved', 'success')
              }
              setSaving(false)
            }}
          />
        ) : null}
      </View>
      {scoped ? <ListGroup><ListRow icon="brain.head.profile" label="Project memory" description="Review and save details just for this project." onPress={() => router.push({ pathname: '/memory', params: { projectId: id } })} /></ListGroup> : null}
      <ListGroup title={`Chats · ${chats.length}`}>
        {chats.length ? (
          chats.map((cv) => <ListRow key={cv.id} icon="bubble.left" label={cv.title} description={cv.preview?.slice(0, 80)} onPress={() => router.navigate({ pathname: '/c/[id]', params: { id: cv.id } })} />)
        ) : (
          <ListRow label="No chats yet" description="Start one above, or move a chat here from its ⋯ menu." />
        )}
      </ListGroup>
      <LibraryList
        projectId={id}
        header={
          <AppText variant="label" color="muted" style={{ paddingHorizontal: 16 }} accessibilityRole="header">
            Library
          </AppText>
        }
      />
    </Screen>
  )
}
