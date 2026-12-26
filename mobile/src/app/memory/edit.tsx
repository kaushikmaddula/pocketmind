import type { Memory, MemoryKind } from '@shared/protocol'
import { useQueryClient } from '@tanstack/react-query'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys, useProjects } from '@/api/queries'
import { Button, Chip } from '@/components/button'
import { ListGroup, SwitchRow } from '@/components/list'
import { confirm } from '@/components/menu'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { MEMORY_KINDS } from '@/features/memory/kinds'
import { getClient, useConnection } from '@/state/connection'
import { useTheme } from '@/theme'

/** Add or edit one memory. The draft stays if saving fails. */
export default function EditMemory() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const { id, projectId } = useLocalSearchParams<{ id?: string; projectId?: string }>()
  const projects = useProjects()
  const scoped = useConnection((s) => s.me?.features.includes('project_memory'))
  const existing = qc.getQueryData<Memory[]>(queryKeys.memories())?.find((m) => m.id === id)
  const [scope, setScope] = useState(existing?.projectId ?? projectId ?? '')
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
      else await getClient().addMemory({ text: text.trim(), kind, pinned, projectId: scope || undefined })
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
    <ScrollView style={{ flex: 1, backgroundColor: c.surface }} contentContainerStyle={{ padding: 16, gap: 20, paddingBottom: 48 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets>
      <Stack.Screen options={{ title: existing ? 'Edit memory' : 'New memory', headerLeft: () => <Button label="Cancel" size="sm" variant="ghost" disabled={saving} onPress={() => router.canGoBack() ? router.back() : router.replace('/memory')} />, headerRight: () => <Button label="Save" size="sm" loading={saving} disabled={!text.trim() || (!!id && !existing) || (!!scope && !scoped)} onPress={() => void save()} /> }} />
      <TextField label="What should PocketMind remember?" value={text} onChangeText={setText} lines={4} placeholder="e.g. I'm vegetarian" error={error} />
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
      {scoped ? (
        <View style={{ gap: 10 }}>
          <AppText variant="label" color="muted">Where it can be used</AppText>
          {existing ? <AppText>{scope ? projects.data?.find((p) => p.id === scope)?.name ?? 'Project only' : 'Personal'}</AppText> : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <Chip label="Personal" selected={!scope} onPress={() => setScope('')} />
              {projects.data?.map((p) => <Chip key={p.id} icon="folder" label={p.name} selected={scope === p.id} onPress={() => setScope(p.id)} />)}
            </View>
          )}
        </View>
      ) : null}
      {existing?.sourceConversationId ? <Button icon="bubble.left" variant="secondary" label="Open original conversation" onPress={() => router.replace({ pathname: '/c/[id]', params: { id: existing.sourceConversationId! } })} /> : null}
      <ListGroup footer={scope ? 'Pinned for chats in this project when memory is on.' : 'Pinned for chats that use personal memory.'}>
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
