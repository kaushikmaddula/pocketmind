import type { Effort } from '@shared/protocol'
import { router, Stack } from 'expo-router'
import { View } from 'react-native'
import { ListGroup, ListRow, SwitchRow } from '@/components/list'
import { showMenu } from '@/components/menu'
import { Screen } from '@/components/screen'
import { Segmented } from '@/components/segmented'
import { Banner } from '@/components/states'
import { AppText } from '@/components/text'
import { errorCopy } from '@/api/errors'
import { EFFORT_HINTS, EFFORT_LABELS } from '@/features/chat/composer-store'
import { FLASH_LABEL } from '@/features/models/flash'
import { useSettings } from '@/features/settings/use-settings'
import { useKv } from '@/lib/kv'
import { useConnection } from '@/state/connection'
import { LOCK_TIMEOUTS, useLock } from '@/state/lock'
import { getThemePref, setThemePref, type ThemePref } from '@/theme'


/** Settings home: Brain, answers, personal context, agents, money, app. */
export default function SettingsScreen() {
  const { settings, patch, query } = useSettings()
  const label = useConnection((s) => s.client?.label)
  const meError = useConnection((s) => s.meError)
  const [theme] = useKv<ThemePref>('pm.theme', getThemePref())
  const lock = useLock()

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Settings' }} />
      {query.error && !settings ? <Banner tone="danger" icon="exclamationmark.triangle" text={`Brain settings unavailable: ${errorCopy(query.error)}`} actionLabel="Retry" onAction={() => void query.refetch()} /> : null}

      <ListGroup title="Brain">
        <ListRow icon="server.rack" label="Brain connection" description={meError ? "Can’t reach your Brain" : label} onPress={() => router.push('/settings/connection')} />
        <ListRow icon="iphone" label="On this iPhone" description="Private writing with Apple Intelligence" onPress={() => router.push('/local')} />
        <ListRow icon="powerplug" label="Connectors" description="GitHub, Google, Vercel, Notion…" onPress={() => router.push('/settings/connectors')} />
      </ListGroup>

      <ListGroup title="Answers" footer="Exa receives search terms for online questions. Turn it off for private topics. Search and model calls use your budget.">
        <ListRow icon="cpu" label={FLASH_LABEL} description="V4.1 Flash 1214 via OpenRouter for chat, research and tasks" />
        <SwitchRow label="Search with Exa" icon="globe" disabled={!settings} value={settings?.webSearchDefault !== 'off'} onValueChange={(on) => void patch({ webSearchDefault: on ? 'on' : 'off' })} />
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
        <ListRow icon="hand.raised" label="Auto-approve" detail={settings ? String(settings.autoApproveTools.length) : '…'} description="Actions that don't ask first" onPress={() => router.push('/settings/tools')} />
      </ListGroup>

      <ListGroup title="About you">
        <ListRow icon="person.text.rectangle" label="Profile" onPress={() => router.push('/profile')} />
        <ListRow icon="textformat" label="Style card" onPress={() => router.push('/style')} />
        <ListRow icon="brain.head.profile" label="Memory" onPress={() => router.push('/memory')} />
        <SwitchRow label="Use memory" description="Recall relevant notes in your current space" value={settings?.memoryEnabled ?? true} disabled={!settings} onValueChange={(v) => void patch({ memoryEnabled: v })} />
        <SwitchRow label="Learn from chats" description="Add new memories automatically" value={settings?.autoLearn ?? true} disabled={!settings || !settings.memoryEnabled} onValueChange={(v) => void patch({ autoLearn: v })} />
      </ListGroup>

      <ListGroup title="Agents">
        <ListRow icon="clock.arrow.circlepath" label="Schedules" onPress={() => router.push('/schedules')} />
        <ListRow icon="sun.horizon" label="Morning briefing" detail={settings ? (settings.briefing.enabled ? settings.briefing.time : 'Off') : '…'} onPress={() => router.push('/settings/briefing')} />
      </ListGroup>

      <ListGroup title="Usage and limits">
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
