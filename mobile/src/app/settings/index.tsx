import type { Effort } from '@shared/protocol'
import { router, Stack } from 'expo-router'
import { View } from 'react-native'
import { useModels } from '@/api/queries'
import { ListGroup, ListRow, SwitchRow } from '@/components/list'
import { showMenu } from '@/components/menu'
import { Screen } from '@/components/screen'
import { Segmented } from '@/components/segmented'
import { Banner } from '@/components/states'
import { AppText } from '@/components/text'
import { errorCopy } from '@/api/errors'
import { EFFORT_HINTS, EFFORT_LABELS } from '@/features/chat/composer-store'
import { openModelPicker, shortModelName } from '@/features/models/picker-bridge'
import { useSettings } from '@/features/settings/use-settings'
import { useKv } from '@/lib/kv'
import { useConnection } from '@/state/connection'
import { LOCK_TIMEOUTS, useLock } from '@/state/lock'
import { getThemePref, setThemePref, type ThemePref } from '@/theme'

const SEARCH_LABEL = { auto: 'Auto', on: 'Always', off: 'Never' } as const

/** Settings home: Brain, answers, personal context, agents, money, app. */
export default function SettingsScreen() {
  const { settings, patch, query } = useSettings()
  const models = useModels()
  const names = new Map((models.data ?? []).map((m) => [m.id, m.name]))
  const label = useConnection((s) => s.client?.label)
  const meError = useConnection((s) => s.meError)
  const [theme] = useKv<ThemePref>('pm.theme', getThemePref())
  const lock = useLock()

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Settings' }} />
      {query.error && !settings ? <Banner tone="danger" icon="exclamationmark.triangle" text={`Brain settings unavailable: ${errorCopy(query.error)}`} actionLabel="Retry" onAction={() => void query.refetch()} /> : null}

      <ListGroup title="Brain">
        <ListRow icon="server.rack" label="Brain connection" detail={label} description={meError ? `Can't reach it right now` : undefined} onPress={() => router.push('/settings/connection')} />
        <ListRow icon="iphone" label="On this iPhone" description="Private writing with Apple Intelligence" onPress={() => router.push('/local')} />
        <ListRow icon="powerplug" label="Connectors" description="GitHub, Google, Vercel, Notion…" onPress={() => router.push('/settings/connectors')} />
      </ListGroup>

      <ListGroup title="Answers" footer="Cloud answers use OpenRouter. Auto selects a model for each message. Web search sends search terms to Exa.">
        <ListRow
          icon="brain"
          label="Default effort"
          detail={settings ? EFFORT_LABELS[settings.defaultEffort] : '…'}
          disabled={!settings}
          onPress={() =>
            showMenu(
              (['auto', 'quick', 'balanced', 'deep'] as Effort[]).map((e) => ({ label: `${EFFORT_LABELS[e]} — ${EFFORT_HINTS[e]}`, onPress: () => void patch({ defaultEffort: e }) })),
              { title: 'Default effort' },
            )
          }
        />
        <ListRow
          icon="globe"
          label="Exa web search"
          detail={settings ? SEARCH_LABEL[settings.webSearchDefault] : '…'}
          disabled={!settings}
          onPress={() => showMenu((['auto', 'on', 'off'] as const).map((v) => ({ label: SEARCH_LABEL[v], onPress: () => void patch({ webSearchDefault: v }) })), { title: 'Search the web' })}
        />
        <ListRow icon="arrow.triangle.branch" label="Model for each job" description="Routing table" onPress={() => router.push('/settings/routing')} />
        <ListRow icon="wand.and.stars" label="Helper model" detail={settings ? shortModelName(settings.helperModel, names) : '…'} description="Titles, memory, routing" disabled={!settings} onPress={() => openModelPicker({ title: 'Helper model', selected: [settings!.helperModel], onPick: ([m]) => m && void patch({ helperModel: m }) })} />
        <ListRow icon="checkmark.seal" label="Checker model" detail={settings ? shortModelName(settings.criticModel, names) : '…'} description="Verifies answers" disabled={!settings} onPress={() => openModelPicker({ title: 'Checker model', selected: [settings!.criticModel], onPick: ([m]) => m && void patch({ criticModel: m }) })} />
        <ListRow icon="hand.raised" label="Auto-approve" detail={settings ? String(settings.autoApproveTools.length) : '…'} description="Actions that don't ask first" onPress={() => router.push('/settings/tools')} />
      </ListGroup>

      <ListGroup title="About you">
        <ListRow icon="person.text.rectangle" label="Profile" onPress={() => router.push('/profile')} />
        <ListRow icon="textformat" label="Style card" onPress={() => router.push('/style')} />
        <ListRow icon="brain.head.profile" label="Memory" onPress={() => router.push('/memory')} />
        <SwitchRow label="Use memory" description="Read what it knows about you in every chat" value={settings?.memoryEnabled ?? true} disabled={!settings} onValueChange={(v) => void patch({ memoryEnabled: v })} />
        <SwitchRow label="Learn from chats" description="Add new memories automatically" value={settings?.autoLearn ?? true} disabled={!settings || !settings.memoryEnabled} onValueChange={(v) => void patch({ autoLearn: v })} />
      </ListGroup>

      <ListGroup title="Agents">
        <ListRow icon="clock.arrow.circlepath" label="Schedules" onPress={() => router.push('/schedules')} />
        <ListRow icon="sun.horizon" label="Morning briefing" detail={settings ? (settings.briefing.enabled ? settings.briefing.time : 'Off') : '…'} onPress={() => router.push('/settings/briefing')} />
      </ListGroup>

      <ListGroup title="Money">
        <ListRow icon="dollarsign.circle" label="Budget" detail={settings ? `$${settings.budget.dailyUsd}/day` : '…'} onPress={() => router.push('/settings/budget')} />
        <ListRow icon="chart.bar" label="Usage" onPress={() => router.push('/settings/usage')} />
      </ListGroup>

      <View style={{ gap: 8 }}>
        <AppText variant="label" color="muted" style={{ paddingHorizontal: 16 }} accessibilityRole="header">
          Appearance
        </AppText>
        <Segmented
          label="Theme"
          value={theme}
          onChange={setThemePref}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      </View>

      <ListGroup title="Privacy" footer={lock.error ?? 'Asks for Face ID (or your passcode) when you open PocketMind.'}>
        <SwitchRow label="Face ID lock" value={lock.enabled} onValueChange={(v) => void lock.setEnabled(v)} icon="faceid" />
        <ListRow
          icon="timer"
          label="Lock after"
          detail={lock.timeoutMin === 0 ? 'Immediately' : `${lock.timeoutMin} min`}
          disabled={!lock.enabled}
          onPress={() => showMenu(LOCK_TIMEOUTS.map((m) => ({ label: m === 0 ? 'Immediately' : `${m} minute${m === 1 ? '' : 's'} away`, onPress: () => lock.setTimeoutMin(m) })), { title: 'Lock again after' })}
        />
      </ListGroup>

      <ListGroup title="Data">
        <ListRow icon="square.and.arrow.down" label="Import from the web app" description="Bring chats and memories from a v1 backup" onPress={() => router.push('/settings/import')} />
        <ListRow icon="info.circle" label="About" onPress={() => router.push('/settings/about')} />
      </ListGroup>
    </Screen>
  )
}
