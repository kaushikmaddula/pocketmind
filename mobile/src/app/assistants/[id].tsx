import type { Assistant, Effort } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import type { AssistantInput } from '@/api/client'
import { errorCopy } from '@/api/errors'
import { queryKeys, useAssistants, useModels } from '@/api/queries'
import { Button } from '@/components/button'
import { ListGroup, ListRow, SwitchRow } from '@/components/list'
import { confirm } from '@/components/menu'
import { Segmented } from '@/components/segmented'
import { Banner, ErrorState, LoadingState } from '@/components/states'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { groupedTools } from '@/features/assistants/tools'
import { EFFORT_LABELS } from '@/features/chat/composer-store'
import { openModelPicker, shortModelName } from '@/features/models/picker-bridge'
import { getClient } from '@/state/connection'
import { useTheme } from '@/theme'

const BLANK: AssistantInput = { name: '', emoji: '🤖', description: '', instructions: '', model: 'auto', effort: 'auto', tools: [], memory: true }

function toInput(a: Assistant): AssistantInput {
  const { id: _id, createdAt: _c, updatedAt: _u, builtIn: _b, ...rest } = a
  return { ...BLANK, ...rest }
}

/** Create or edit an assistant: emoji, name, instructions, model, effort, tools, memory. */
export default function AssistantEditor() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const { id } = useLocalSearchParams<{ id: string }>()
  const isNew = id === 'new'
  const assistants = useAssistants()
  const models = useModels()
  const connectors = useQuery({ queryKey: queryKeys.connectors, queryFn: async () => (await getClient().connectors()).connectors })
  const existing = assistants.data?.find((a) => a.id === id)
  const [draftState, setDraft] = useState<AssistantInput | null>(isNew ? BLANK : null)
  const draft = draftState ?? (existing ? toInput(existing) : null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const names = new Map((models.data ?? []).map((m) => [m.id, m.name]))
  const set = (patch: Partial<AssistantInput>) => draft && setDraft({ ...draft, ...patch })
  const connectorTools = (connectors.data ?? []).filter((x) => x.status === 'connected').flatMap((x) => x.tools)

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setError(undefined)
    try {
      const body = { ...draft, name: draft.name.trim(), emoji: draft.emoji.trim() || '🤖' }
      const saved: Assistant = isNew ? await getClient().createAssistant(body) : await getClient().updateAssistant(id, body)
      await qc.invalidateQueries({ queryKey: queryKeys.assistants })
      toast(isNew ? 'Assistant created' : 'Saved', 'success')
      if (isNew) router.replace({ pathname: '/assistants/[id]', params: { id: saved.id } })
    } catch (err) {
      setError(errorCopy(err))
    } finally {
      setSaving(false)
    }
  }

  if (!draft) {
    if (assistants.error) return <ErrorState error={assistants.error} onRetry={() => void assistants.refetch()} />
    if (assistants.data && !existing) return <ErrorState error={new Error('That assistant no longer exists.')} />
    return <LoadingState />
  }

  return (
    <KeyboardAwareScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 64 }} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" bottomOffset={16}>
      <Stack.Screen options={{ title: isNew ? 'New assistant' : draft.name || 'Assistant', headerRight: () => <Button label="Save" size="sm" loading={saving} disabled={!draft.name.trim() || !draft.instructions.trim()} onPress={() => void save()} /> }} />
      {error ? <Banner tone="danger" icon="exclamationmark.triangle" text={error} /> : null}
      {existing?.builtIn ? <Banner icon="info.circle" text="A built-in assistant. Your changes are kept on your Brain." /> : null}
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ width: 72 }}>
          <TextField label="Emoji" value={draft.emoji} onChangeText={(v) => set({ emoji: [...v].slice(-1).join('') || v })} style={{ fontSize: 24, textAlign: 'center' }} maxLength={4} />
        </View>
        <View style={{ flex: 1 }}>
          <TextField label="Name" value={draft.name} onChangeText={(v) => set({ name: v })} placeholder="Researcher" />
        </View>
      </View>
      <TextField label="What it's for (optional)" value={draft.description ?? ''} onChangeText={(v) => set({ description: v })} placeholder="Finds sources and writes a cited summary" />
      <TextField label="Instructions" value={draft.instructions} onChangeText={(v) => set({ instructions: v })} lines={6} placeholder="How it should work and answer" hint="Added on top of your profile and style card." />
      <ListGroup title="Model">
        <ListRow
          icon="cpu"
          label="Model"
          detail={shortModelName(draft.model, names)}
          onPress={() => openModelPicker({ title: 'Assistant model', selected: [draft.model], allowAuto: true, onPick: ([m]) => set({ model: m ?? 'auto' }) })}
        />
      </ListGroup>
      <View style={{ gap: 8 }}>
        <Segmented
          label="Effort"
          value={draft.effort ?? 'auto'}
          onChange={(v: Effort) => set({ effort: v })}
          options={(['auto', 'quick', 'balanced', 'deep'] as Effort[]).map((e) => ({ value: e, label: EFFORT_LABELS[e] }))}
        />
      </View>
      <ListGroup footer="Memory on: it uses and learns from what PocketMind knows about you.">
        <SwitchRow label="Use memory" value={draft.memory} onValueChange={(v) => set({ memory: v })} icon="brain" />
      </ListGroup>
      {groupedTools(connectorTools).map(({ group, tools }) => (
        <ListGroup key={group} title={group === 'Look things up' ? `Tools — ${draft.tools.length ? `${draft.tools.length} chosen` : 'default set'}` : group} footer={group === 'Look things up' ? 'Choose none to use the default tool set.' : undefined}>
          {tools.map((t) => (
            <SwitchRow key={t.name} label={t.label} description={t.acts ? 'Asks you first' : undefined} value={draft.tools.includes(t.name)} onValueChange={(on) => set({ tools: on ? [...draft.tools, t.name] : draft.tools.filter((x) => x !== t.name) })} />
          ))}
        </ListGroup>
      ))}
      {!isNew ? (
        <View style={{ gap: 10 }}>
          <Button label="Start a chat" icon="bubble.left" onPress={() => router.navigate({ pathname: '/c/[id]', params: { id: 'new', assistantId: id } })} />
          {!existing?.builtIn ? (
            <Button
              label="Delete assistant"
              variant="danger"
              onPress={() =>
                confirm('Delete this assistant?', 'Chats with it stay.', 'Delete', async () => {
                  try {
                    await getClient().deleteAssistant(id)
                    await qc.invalidateQueries({ queryKey: queryKeys.assistants })
                    router.back()
                  } catch (err) {
                    setError(errorCopy(err))
                  }
                })
              }
            />
          ) : null}
        </View>
      ) : null}
    </KeyboardAwareScrollView>
  )
}
