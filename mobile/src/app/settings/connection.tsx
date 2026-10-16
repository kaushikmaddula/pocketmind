import { useQueryClient } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useDemoFamilies } from '@/api/hybrid-transport'
import { Button } from '@/components/button'
import { ListGroup, ListRow } from '@/components/list'
import { confirm } from '@/components/menu'
import { Screen } from '@/components/screen'
import { Banner } from '@/components/states'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { useChatRuntime } from '@/features/chat/runtime'
import { PairForm } from '@/features/pairing/pair-form'
import { MOCK_URL, useConnection } from '@/state/connection'
import { useOnline } from '@/state/network'

const FAMILY_LABEL: Record<string, string> = {
  memories: 'Memory',
  profile: 'Profile',
  style: 'Style card',
  library: 'Library',
  assistants: 'Assistants',
  projects: 'Projects',
  tasks: 'Tasks',
  schedules: 'Schedules',
  briefing: 'Briefing',
  connectors: 'Connectors',
}

/** Which Brain this iPhone talks to, whether it's reachable, and switching or disconnecting. */
export default function ConnectionScreen() {
  const qc = useQueryClient()
  const online = useOnline()
  const url = useConnection((s) => s.url)
  const me = useConnection((s) => s.me)
  const meError = useConnection((s) => s.meError)
  const client = useConnection((s) => s.client)
  const families = useDemoFamilies((s) => s.families)
  // families are dropped from this list as soon as the real Brain answers for them
  const demo = Object.keys(families).map((f) => FAMILY_LABEL[f] ?? f)
  const [checking, setChecking] = useState(false)
  const [changing, setChanging] = useState(false)
  const isMock = url === MOCK_URL

  const check = async () => {
    setChecking(true)
    await useConnection.getState().refreshMe()
    setChecking(false)
    const err = useConnection.getState().meError
    toast(err ? `Not reachable: ${err}` : 'Connected', err ? 'error' : 'success')
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Brain connection' }} />
      {!online ? <Banner icon="wifi.slash" text="This iPhone is offline. Saved chats still open; new messages wait." /> : meError ? <Banner tone="danger" icon="exclamationmark.triangle" text={`Can't reach your Brain: ${meError}`} /> : null}
      <ListGroup title="Connected to">
        <ListRow icon={isMock ? 'testtube.2' : 'server.rack'} label={client?.label ?? '—'} description={isMock ? 'Demo data inside the app; nothing leaves this iPhone.' : url} />
        {me ? <ListRow icon="number" label="Brain version" detail={`${me.version} · protocol ${me.protocol}`} /> : null}
        {me?.timezone ? <ListRow icon="globe.asia.australia" label="Timezone" detail={me.timezone} /> : null}
      </ListGroup>
      {me?.features.length ? (
        <AppText variant="caption" color="muted" style={{ paddingHorizontal: 16 }}>
          Features: {me.features.join(', ')}
        </AppText>
      ) : null}
      {demo.length && !isMock ? <Banner icon="testtube.2" tone="accent" text={`Not on your Brain yet, showing demo data: ${demo.join(', ')}. They switch over automatically once deployed.`} /> : null}
      <Button label="Check connection" variant="secondary" icon="arrow.clockwise" loading={checking} onPress={() => void check()} />
      {changing ? (
        <View style={{ gap: 12 }}>
          <AppText variant="heading" accessibilityRole="header">
            Connect a different Brain
          </AppText>
          <PairForm
            initialUrl={isMock ? '' : url}
            submitLabel="Switch Brain"
            onPaired={() => {
              useChatRuntime.getState().reset()
              qc.clear()
              setChanging(false)
              toast('Switched', 'success')
              router.replace('/')
            }}
          />
          <Button label="Cancel" variant="ghost" onPress={() => setChanging(false)} />
        </View>
      ) : (
        <Button label="Change Brain or token" variant="secondary" icon="arrow.left.arrow.right" onPress={() => setChanging(true)} />
      )}
      <Button
        label="Disconnect this iPhone"
        variant="danger"
        onPress={() =>
          confirm('Disconnect?', 'The token is removed from this iPhone and saved chats are cleared here. Nothing is deleted on your Brain.', 'Disconnect', async () => {
            useChatRuntime.getState().reset()
            qc.clear()
            await useConnection.getState().unpair()
          })
        }
      />
    </Screen>
  )
}
