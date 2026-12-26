import type { Task } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useKv } from '@/lib/kv'
import { ACCESS_KEY } from '@/native/extensionAccess'
import { syncResearchActivity } from '@/native/liveActivity'
import { useEffect, useRef, useState } from 'react'
import { AppState, View } from 'react-native'
import { errorCopy, toBrainError } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { applyStreamEvent, newTurn, type Turn } from '@/api/reducer'
import { Button } from '@/components/button'
import { confirm } from '@/components/menu'
import { Screen } from '@/components/screen'
import { Banner, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { ApprovalCard } from '@/features/chat/components/action-cards'
import { ArtifactCard } from '@/features/chat/components/attachments-view'
import { Sources } from '@/features/chat/components/sources'
import { StepsTrace } from '@/features/chat/components/steps-trace'
import { useDeviceActions } from '@/features/device-actions/store'
import { Markdown } from '@/features/markdown/markdown'
import { ago, isActive, STATUS_LABEL, usd } from '@/features/tasks/format'
import { getClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

/** One task: its prompt, a live step trace while it runs, then the report with sources. */
export default function TaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return <TaskDetail key={id} id={id} />
}

function TaskDetail({ id }: { id: string }) {
  const { c } = useTheme()
  const qc = useQueryClient()
  const task = useQuery({ queryKey: queryKeys.task(id), queryFn: async () => (await getClient().task(id)).task })
  const [turn, setTurn] = useState<Turn | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [streamError, setStreamError] = useState<string>()
  const [cancelling, setCancelling] = useState(false)
  const seq = useRef(0)
  const active = task.data ? isActive(task.data) : false

  const [shareProgress] = useKv(ACCESS_KEY, false)
  useEffect(() => {
    const current = task.data
    if (shareProgress && current?.kind === 'research') {
      void syncResearchActivity({ ...current, steps: turn?.message.steps?.length ? turn.message.steps : current.steps }).catch(() => {})
    }
  }, [shareProgress, task.data, turn?.message.steps])

  // follow the live stream while the task runs; resume from the last seq after backgrounding
  useEffect(() => {
    if (!active) return
    let stopped = false
    let controller: AbortController | null = null
    const follow = async () => {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      let finished = false
      setStreamError(undefined)
      try {
        for await (const e of getClient().taskEvents(id, seq.current, signal)) {
          if (stopped || signal.aborted) return
          if (e.event.type === 'done' || e.event.type === 'error') finished = true
          seq.current = Math.max(seq.current, e.seq)
          setTurn((t) => applyStreamEvent(t ?? newTurn(id, `${id}-live`), e))
          if (e.event.type === 'device_action') useDeviceActions.getState().receive([e.event.action])
        }
        if (!finished && !stopped && !signal.aborted) setStreamError('The connection closed early.')
      } catch (err) {
        const be = toBrainError(err)
        if (be.code !== 'aborted' && !stopped && !signal.aborted) setStreamError(errorCopy(be))
      } finally {
        if (!stopped && !signal.aborted) {
          void qc.invalidateQueries({ queryKey: queryKeys.task(id) })
          void qc.invalidateQueries({ queryKey: queryKeys.tasks })
        }
      }
    }
    void follow()
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void follow())
    return () => {
      stopped = true
      controller?.abort()
      sub.remove()
    }
  }, [active, id, qc, attempt])

  if (!task.data) {
    if (task.error) return <ErrorState error={task.error} onRetry={() => void task.refetch()} />
    return <LoadingState label="Loading task" />
  }
  const t: Task = task.data
  const steps = active && turn?.message.steps?.length ? turn.message.steps : t.steps
  const result = t.result ?? (turn?.message.text || undefined)
  const citations = t.citations ?? turn?.message.citations ?? []
  const artifacts = t.artifacts ?? turn?.message.artifacts ?? []

  const cancel = () =>
    confirm('Cancel this task?', 'It stops now; what it found so far is kept.', 'Cancel task', async () => {
      setCancelling(true)
      try {
        await getClient().cancelTask(id)
        await qc.invalidateQueries({ queryKey: queryKeys.task(id) })
        void qc.invalidateQueries({ queryKey: queryKeys.tasks })
        toast('Task cancelled')
      } catch (err) {
        toast(errorCopy(err), 'error')
      } finally {
        setCancelling(false)
      }
    })

  return (
    <Screen refreshing={task.isRefetching} onRefresh={() => void task.refetch()}>
      <Stack.Screen options={{ title: STATUS_LABEL[t.status] }} />
      <View style={{ gap: 6 }}>
        <AppText variant="heading" accessibilityRole="header">
          {t.title}
        </AppText>
        <AppText variant="caption" color="muted">
          Started {ago(t.createdAt)} · {usd(turn?.message.usage?.costUsd ?? t.costUsd)}
          {t.finishedAt ? ` · finished ${ago(t.finishedAt)}` : ''}
        </AppText>
      </View>
      <View style={{ padding: 14, borderRadius: radius.lg, backgroundColor: c.surface, gap: 4 }}>
        <AppText variant="label" color="muted">
          Asked
        </AppText>
        <AppText selectable>{t.prompt}</AppText>
      </View>
      {streamError && active ? <Banner icon="wifi.exclamationmark" text={`Live updates paused: ${streamError}`} actionLabel="Retry" onAction={() => setAttempt((n) => n + 1)} /> : null}
      {steps.length ? <StepsTrace steps={steps} running={active} /> : null}
      {turn?.approvals.map((a) => <ApprovalCard key={a.id} approval={a} />)}
      {t.status === 'error' ? <Banner tone="danger" icon="exclamationmark.triangle" text={t.error ?? 'The task failed.'} /> : null}
      {result ? (
        <View style={{ gap: 4 }}>
          <Markdown text={result} streaming={active} />
          {artifacts.map((a) => (
            <ArtifactCard key={a.id} artifact={a} conversationId={t.conversationId} />
          ))}
          {!active ? <Sources citations={citations} /> : null}
        </View>
      ) : active ? (
        <AppText color="muted">Working on it — you can leave this screen; it keeps going.</AppText>
      ) : null}
      <View style={{ gap: 10 }}>
        {active ? <Button label="Cancel task" variant="danger" loading={cancelling} onPress={cancel} /> : null}
        {t.conversationId ? <Button label="Open the chat" variant="secondary" icon="bubble.left" onPress={() => router.navigate({ pathname: '/c/[id]', params: { id: t.conversationId! } })} /> : null}
      </View>
    </Screen>
  )
}
