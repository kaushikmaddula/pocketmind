/**
 * Live trace of what the Brain is doing: route → tools → subagents (their tools nested) → check.
 * Expanded while running; collapses to one summary line when the answer is done (tap to reopen).
 */
import type { Step } from '@shared/protocol'
import { useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import { stepTree, traceSummary, type StepNode } from '@/api/reducer'
import { Icon, type IconName } from '@/components/icon'
import { Pulse } from '@/components/motion'
import { AppText } from '@/components/text'
import { FLASH_MODEL, FLASH_LABEL } from '@/features/models/flash'
import { shortModelName } from '@/features/models/picker-bridge'
import { useTheme } from '@/theme'

const KIND_ICON: Record<Step['kind'], IconName> = {
  route: 'arrow.triangle.branch',
  plan: 'list.bullet.clipboard',
  tool: 'wrench.and.screwdriver',
  agent: 'person.2',
  check: 'checkmark.seal',
  memory: 'brain',
  approval: 'hand.raised',
  think: 'lightbulb',
}

function duration(step: Step): string {
  if (!step.endedAt) return ''
  const s = (step.endedAt - step.startedAt) / 1000
  return s < 1 ? '' : s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`
}

function StatusIcon({ step }: { step: Step }) {
  const { c } = useTheme()
  if (step.status === 'running') return <ActivityIndicator size="small" color={c.muted} style={{ width: 16, height: 16, transform: [{ scale: 0.7 }] }} />
  if (step.status === 'error') return <Icon name="xmark.circle.fill" size={15} color={c.danger} />
  if (step.status === 'waiting') return <Icon name="clock" size={15} color={c.accent} />
  if (step.status === 'skipped') return <Icon name="minus.circle" size={15} color={c.muted} />
  return <Icon name={KIND_ICON[step.kind]} size={14} color={c.muted} />
}

function StepRow({ node, depth }: { node: StepNode; depth: number }) {
  const { c } = useTheme()
  const [open, setOpen] = useState(false)
  const { step } = node
  const model = step.model === FLASH_MODEL ? FLASH_LABEL : step.model ? shortModelName(step.model) : ''
  const title = step.kind === 'route' && step.model === FLASH_MODEL ? 'DeepSeek Flash' : step.title
  const meta = [title === model ? '' : model, duration(step)].filter(Boolean).join(' · ')
  const hasDetail = !!step.detail
  return (
    <View>
      <Pressable
        disabled={!hasDetail}
        onPress={() => setOpen((v) => !v)}
        accessibilityRole={hasDetail ? 'button' : 'text'}
        accessibilityLabel={`${title}, ${step.status}${meta ? `, ${meta}` : ''}`}
        accessibilityState={hasDetail ? { expanded: open } : undefined}
        style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 4, paddingLeft: depth * 18 }}
      >
        <View style={{ width: 16, height: 20, alignItems: 'center', justifyContent: 'center' }}>
          <StatusIcon step={step} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText variant="caption" style={{ color: step.status === 'error' ? c.danger : c.text }} numberOfLines={open ? undefined : 2}>
            {title}
          </AppText>
          {meta ? (
            <AppText variant="small" color="muted">
              {meta}
            </AppText>
          ) : null}
          {open && step.detail ? (
            <AppText variant="small" color="muted" style={{ marginTop: 2, fontFamily: step.detail.includes('```') ? 'Menlo' : undefined }} selectable>
              {step.detail.replace(/```\w*\n?/g, '')}
            </AppText>
          ) : null}
        </View>
      </Pressable>
      {node.children.map((child) => (
        <StepRow key={child.step.id} node={child} depth={depth + 1} />
      ))}
    </View>
  )
}

/** `idleLabel` says what is happening between steps. */
export function StepsTrace({ steps, running, idleLabel = 'Working' }: { steps: Step[]; running: boolean; idleLabel?: string }) {
  const { c } = useTheme()
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const open = userOpen ?? running
  const tree = stepTree(steps)
  const active = [...steps].reverse().find((s) => (s.status === 'running' || s.status === 'waiting') && s.kind !== 'route')
  const label = running ? (active?.title ?? idleLabel) : traceSummary(steps)
  return (
    <View style={{ marginBottom: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={running ? `Working: ${label}` : `Steps: ${label}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setUserOpen(!open)}
        hitSlop={8}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, alignSelf: 'flex-start', maxWidth: '100%' }}
      >
        <Icon name={running ? 'gearshape.2' : 'checklist'} size={14} color={c.muted} />
        <Pulse active={running} style={{ flexShrink: 1 }}>
          <AppText variant="callout" color="muted" numberOfLines={1} weight={running ? '500' : '400'}>
            {label}
          </AppText>
        </Pulse>
        <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
          <Icon name="chevron.right" size={12} color={c.muted} weight="semibold" />
        </View>
      </Pressable>
      {open && tree.length ? (
        <View style={{ marginTop: 2, marginLeft: 2, paddingLeft: 10, borderLeftWidth: 2, borderColor: c.border }}>
          {tree.map((node) => (
            <StepRow key={node.step.id} node={node} depth={0} />
          ))}
        </View>
      ) : null}
    </View>
  )
}
