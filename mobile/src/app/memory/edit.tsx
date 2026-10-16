import type { Memory, MemoryKind } from '@shared/protocol'
import { useQueryClient } from '@tanstack/react-query'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Button, Chip } from '@/components/button'
import { ListGroup, SwitchRow } from '@/components/list'
import { confirm } from '@/components/menu'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { MEMORY_KINDS } from '@/features/memory/kinds'
import { getClient } from '@/state/connection'
import { useTheme } from '@/theme'

/** Add or edit one memory. The draft stays if saving fails. */
export default function EditMemory() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const { id } = useLocalSearchParams<{ id?: string }>()
  const existing = qc.getQueryData<Memory[]>(queryKeys.memories())?.find((m) => m.id === id)
  const [text, setText] = useState(existing?.text ?? '')
  const [kind, setKind] = useState<MemoryKind>(existing?.kind ?? 'fact')
  const [pinned, setPinned] = useState(!!existing?.pinned)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const save = async () => {
    setSaving(true)
    setError(undefined)
    try {
      if (existing) await getClient().updateMemory(existing.id, { text: text.trim(), kind, pinned })
      else await getClient().addMemory({ text: text.trim(), kind, pinned })
      await qc.invalidateQueries({ queryKey: queryKeys.memories() })
      toast(existing ? 'Memory updated' : 'Memory added', 'success')
      router.back()
    } catch (err) {
      setError(errorCopy(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.surface }} contentContainerStyle={{ padding: 16, gap: 20, paddingBottom: 48 }} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets>
      <Stack.Screen options={{ title: existing ? 'Edit memory' : 'New memory', headerRight: () => <Button label="Save" size="sm" loading={saving} disabled={!text.trim()} onPress={() => void save()} /> }} />
      <TextField label="What should PocketMind remember?" value={text} onChangeText={setText} lines={4} autoFocus={!existing} placeholder="e.g. I'm vegetarian" error={error} />
      <View style={{ gap: 8 }}>
        <AppText variant="label" color="muted" style={{ paddingHorizontal: 4 }}>
          Kind
        </AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityRole="radiogroup">
          {MEMORY_KINDS.map((k) => (
            <Chip key={k.value} label={k.label} icon={k.icon} selected={kind === k.value} onPress={() => setKind(k.value)} />
          ))}
        </View>
      </View>
      <ListGroup footer="Pinned memories are always included in every chat.">
        <SwitchRow label="Pinned" value={pinned} onValueChange={setPinned} icon="pin" />
      </ListGroup>
      {existing ? (
        <Button
          label="Forget this"
          variant="danger"
          onPress={() =>
            confirm('Forget this?', existing.text.slice(0, 80), 'Forget', async () => {
              try {
                await getClient().deleteMemory(existing.id)
                await qc.invalidateQueries({ queryKey: queryKeys.memories() })
                router.back()
              } catch (err) {
                setError(errorCopy(err))
              }
            })
          }
        />
      ) : null}
    </ScrollView>
  )
}
