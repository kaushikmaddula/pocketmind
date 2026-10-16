import { Stack } from 'expo-router'
import { ListGroup, SwitchRow } from '@/components/list'
import { Screen } from '@/components/screen'
import { QueryBoundary } from '@/components/states'
import { AppText } from '@/components/text'
import { TOOLS } from '@/features/assistants/tools'
import { useSettings } from '@/features/settings/use-settings'

/** Actions that run without asking. Reading is always allowed; this list is only for tools that act. */
export default function AutoApproveScreen() {
  const { query, patch } = useSettings()
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Auto-approve' }} />
      <AppText variant="callout" color="muted">
        Everything here runs without asking you first. Keep it short — money, deleting and messages to people should always ask.
      </AppText>
      <QueryBoundary query={query}>
        {(s) => {
          const extra = s.autoApproveTools.filter((t) => !TOOLS.some((x) => x.name === t))
          const acting = TOOLS.filter((t) => t.acts)
          const set = (name: string, on: boolean) => void patch({ autoApproveTools: on ? [...new Set([...s.autoApproveTools, name])] : s.autoApproveTools.filter((x) => x !== name) })
          return (
            <>
              <ListGroup title="Phone">
                {acting.filter((t) => t.group === 'Phone').map((t) => (
                  <SwitchRow key={t.name} label={t.label} description={t.name} value={s.autoApproveTools.includes(t.name)} onValueChange={(on) => set(t.name, on)} />
                ))}
              </ListGroup>
              <ListGroup title="Accounts">
                {[...acting.filter((t) => t.group === 'Accounts'), ...extra.map((name) => ({ name, label: name.replace(/_/g, ' ') }))].map((t) => (
                  <SwitchRow key={t.name} label={t.label} description={t.name} value={s.autoApproveTools.includes(t.name)} onValueChange={(on) => set(t.name, on)} />
                ))}
              </ListGroup>
            </>
          )
        }}
      </QueryBoundary>
    </Screen>
  )
}
