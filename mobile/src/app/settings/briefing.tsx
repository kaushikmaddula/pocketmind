import { Stack } from 'expo-router'
import { View } from 'react-native'
import { ListGroup, SwitchRow } from '@/components/list'
import { TimePicker } from '@/components/pickers'
import { Screen } from '@/components/screen'
import { QueryBoundary } from '@/components/states'
import { AppText } from '@/components/text'
import { useSettings } from '@/features/settings/use-settings'
import { radius, useTheme } from '@/theme'

const SECTIONS: { id: string; label: string }[] = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'email', label: 'Important email' },
  { id: 'projects', label: 'Projects & deploys' },
  { id: 'tasks', label: 'Tasks & approvals' },
  { id: 'weather', label: 'Weather' },
  { id: 'news', label: 'News I follow' },
  { id: 'spend', label: 'AI spend' },
]

/** Morning briefing: on/off, time and what goes in it. */
export default function BriefingSettings() {
  const { c } = useTheme()
  const { query, patch } = useSettings()
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Morning briefing' }} />
      <QueryBoundary query={query}>
        {(s) => {
          const [h, m] = s.briefing.time.split(':').map(Number) as [number, number]
          return (
            <>
              <ListGroup footer="It runs on your Brain, so it arrives even when your phone is asleep.">
                <SwitchRow label="Morning briefing" value={s.briefing.enabled} onValueChange={(enabled) => void patch({ briefing: { ...s.briefing, enabled } })} icon="sun.horizon" />
              </ListGroup>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderRadius: radius.lg, backgroundColor: c.surface, opacity: s.briefing.enabled ? 1 : 0.5 }} pointerEvents={s.briefing.enabled ? 'auto' : 'none'} accessibilityElementsHidden={!s.briefing.enabled}>
                <AppText>Time</AppText>
                <TimePicker
                  label="Briefing time"
                  hour={h || 0}
                  minute={m || 0}
                  onChange={(hour, minute) => void patch({ briefing: { ...s.briefing, time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` } })}
                />
              </View>
              <ListGroup title="Include">
                {SECTIONS.map((sec) => (
                  <SwitchRow
                    key={sec.id}
                    label={sec.label}
                    value={s.briefing.sections.includes(sec.id)}
                    disabled={!s.briefing.enabled}
                    onValueChange={(on) => void patch({ briefing: { ...s.briefing, sections: on ? [...s.briefing.sections, sec.id] : s.briefing.sections.filter((x) => x !== sec.id) } })}
                  />
                ))}
              </ListGroup>
            </>
          )
        }}
      </QueryBoundary>
    </Screen>
  )
}
