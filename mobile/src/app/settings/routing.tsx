import type { TaskType } from '@shared/protocol'
import { Stack } from 'expo-router'
import { useModels } from '@/api/queries'
import { ListGroup, ListRow } from '@/components/list'
import { Screen } from '@/components/screen'
import { QueryBoundary } from '@/components/states'
import { AppText } from '@/components/text'
import { openModelPicker, shortModelName } from '@/features/models/picker-bridge'
import { useSettings } from '@/features/settings/use-settings'

const JOBS: { type: TaskType; label: string; hint: string }[] = [
  { type: 'chat', label: 'Everyday chat', hint: 'Most questions' },
  { type: 'quick', label: 'Quick answers', hint: 'Short, simple asks' },
  { type: 'coding', label: 'Coding', hint: 'Code, bugs, scripts' },
  { type: 'research', label: 'Research', hint: 'Many sources, cited' },
  { type: 'writing', label: 'Writing', hint: 'Emails, posts, edits' },
  { type: 'analysis', label: 'Analysis', hint: 'Data, comparisons, CSVs' },
  { type: 'math', label: 'Maths', hint: 'Calculations and proofs' },
  { type: 'planning', label: 'Planning', hint: 'Breaking goals into steps' },
  { type: 'vision', label: 'Photos & screenshots', hint: 'Understanding images' },
  { type: 'image', label: 'Making images', hint: 'Image generation' },
]

/** Routing table: which model the Brain uses for each kind of job when the chat is on Auto. */
export default function RoutingScreen() {
  const { query, patch } = useSettings()
  const models = useModels()
  const names = new Map((models.data ?? []).map((m) => [m.id, m.name]))
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Model for each job' }} />
      <AppText variant="callout" color="muted">
        When a chat is on Auto, the Brain decides what kind of job a message is and uses this model for it.
      </AppText>
      <QueryBoundary query={query}>
        {(s) => (
          <ListGroup>
            {JOBS.map((j) => (
              <ListRow
                key={j.type}
                label={j.label}
                description={j.hint}
                detail={shortModelName(s.routing[j.type], names)}
                onPress={() =>
                  openModelPicker({
                    title: j.label,
                    selected: [s.routing[j.type]],
                    filter: j.type === 'image' ? 'image' : undefined,
                    onPick: ([m]) => m && void patch({ routing: { ...s.routing, [j.type]: m } }),
                  })
                }
              />
            ))}
          </ListGroup>
        )}
      </QueryBoundary>
    </Screen>
  )
}
