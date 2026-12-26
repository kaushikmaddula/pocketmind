import { useQueryClient } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { dailyCounts } from '@/lib/diagnostics'
import { useKv } from '@/lib/kv'
import { ACCESS_KEY, disconnectExtensions, enableExtensions } from '@/native/extensionAccess'
import { registerForPush } from '@/native/push'
import { Button } from '@/components/button'
import { ListGroup, ListRow, SwitchRow } from '@/components/list'
import { confirm } from '@/components/menu'
import { Screen } from '@/components/screen'
import { Banner } from '@/components/states'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { useChatRuntime } from '@/features/chat/runtime'
import { PairForm } from '@/features/pairing/pair-form'
import { MOCK_URL, useConnection } from '@/state/connection'
import { useOnline } from '@/state/network'

/** Which Brain this iPhone talks to, whether it's reachable, and switching or disconnecting. */
export default function ConnectionScreen() {
  const qc = useQueryClient()
  const online = useOnline()
  const url = useConnection((s) => s.url)
  const me = useConnection((s) => s.me)
  const meError = useConnection((s) => s.meError)
  const client = useConnection((s) => s.client)
  const [access] = useKv(ACCESS_KEY, false)
  const [registering, setRegistering] = useState(false)
  const enableAlerts = async () => {
    if (!client) return
    setRegistering(true)
    try {
      const result = await registerForPush()
      if (result.status !== 'granted') return toast(result.reason, 'error')
      await client.registerDevice(result.registration)
      toast('This iPhone is registered for notifications.', 'success')
    } catch { toast('Could not register. Check your connection and retry.', 'error') }
    finally { setRegistering(false) }
  }
  const [journal, setJournal] = useState<string>()
  const [loadingLog, setLoadingLog] = useState(false)
  const inspectLog = async () => {
    if (!client || loadingLog) return
    setLoadingLog(true)
    try {
      const page = await client.transport.request<{events: { at: number; kind: string; event?: string; code?: string; cause?: string; status?: string | number; stage?: string }[]}>('GET', '/diagnostics/log', {query:{limit:100}})
      if (useConnection.getState().client !== client) return
      const issues = page.events.filter(e => e.cause || e.code || e.status === 'error' || Number(e.status) >= 400 || /failed|invalid|disconnect|rejected|unavailable/.test(e.event ?? ''))
      const rows = issues.slice(0,5).map(e => [new Date(e.at).toLocaleString(), e.stage ?? e.event ?? e.kind, e.cause ?? e.code ?? e.status].filter(Boolean).join(' · '))
      const local = Object.values(dailyCounts()).reduce((n, row) => n + (row.chat_disconnect ?? 0), 0)
      setJournal([rows.length ? 'Recent issues' : 'No issues in the latest ' + page.events.length + ' events.', ...rows, 'Disconnects on this phone in 31 days · ' + local].join('\n'))
    } catch { setJournal('Could not load the log. Check your connection.') }
    finally { setLoadingLog(false) }
  }
  const [provider, setProvider] = useState<string>()
  const [checking, setChecking] = useState(false)
  const [changing, setChanging] = useState(false)
  const isMock = url === MOCK_URL

  const check = async () => {
    setChecking(true)
    await useConnection.getState().refreshMe()
    const err = useConnection.getState().meError
    setProvider(undefined)
    if (client && !isMock && !err) {
      try {
        const { openrouter } = await client.transport.request<{openrouter: {ok: boolean; ms: number; error?: string}}>('GET', '/diagnostics')
        if (useConnection.getState().client === client) {
          setProvider(openrouter.ok ? 'Key accepted · ' + openrouter.ms + ' ms'
            : /401|403/.test(openrouter.error ?? '') ? 'Key rejected. Update the OpenRouter secret on your Brain.' : 'Unavailable. Check again later.')
        }
      } catch { setProvider('Unable to verify the provider.') }
    }
    setChecking(false)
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
      {!isMock ? (
        <ListGroup title="On your iPhone" footer="Siri and widgets use a shared Keychain token. Summaries and task titles may appear outside the app, including on the Lock Screen.">
          <SwitchRow label="Siri, widgets and Live Activities" value={access} onValueChange={async (enabled) => {
            if (!enabled) return disconnectExtensions()
            if (!url || !await enableExtensions(url)) toast('Could not connect extensions. Check your iPhone build.', 'error')
          }} />
          <ListRow icon="bell" label={registering ? 'Registering…' : 'Enable notifications'} disabled={registering} description="Ask iOS for alerts about approvals and tasks." onPress={() => void enableAlerts()} />
        </ListGroup>
      ) : null}
      {!isMock ? <ListGroup title="Cloud model provider">
        <ListRow icon="key" label="OpenRouter" description={provider ?? 'Use Check connection to validate the server key.'} />
      </ListGroup> : null}
      <Button label="Check connection" variant="secondary" icon="arrow.clockwise" loading={checking} onPress={() => void check()} />
      {!isMock && me?.features.includes('diagnostic_log') ? (
        <ListGroup title="Diagnostics" footer="The Brain keeps 31 days of timing, status, error categories and token counts. The diagnostic log excludes message text, audio and keys.">
          <ListRow icon="list.bullet.clipboard" label={loadingLog ? 'Checking…' : 'Check recent issues'} onPress={() => void inspectLog()} disabled={loadingLog} />
          {journal ? <AppText variant="caption" selectable style={{ padding: 14 }}>{journal}</AppText> : null}
        </ListGroup>
      ) : null}
      {changing ? (
        <View style={{ gap: 12 }}>
          <AppText variant="heading" accessibilityRole="header">
            Connect a different Brain
          </AppText>
          <PairForm
            initialUrl={isMock ? undefined : url}
            submitLabel="Switch Brain"
            onPaired={() => {
              useChatRuntime.getState().reset()
              qc.clear()
              setProvider(undefined)
              setJournal(undefined)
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
