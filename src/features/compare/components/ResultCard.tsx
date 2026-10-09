import { memo, useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'wouter'
import { Check, CircleAlert, Copy, KeyRound, MessageSquarePlus, PiggyBank, Play, RotateCcw, Zap, type LucideIcon } from 'lucide-react'
import { Button, IconButton, Spinner, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { PROVIDERS } from '@/lib/types'
import { Markdown } from '@/features/chat/components/LazyMarkdown'
import { errorCopy, MISSING_KEY_CODE } from '@/features/chat/errorCopy'
import { useCopy } from '@/features/chat/hooks/useCopy'
import { shortModelName } from '@/features/chat/modelSelection'
import type { Badge } from '../badges'
import { retrySlot, useBadges, useSlotResult } from '../compareStore'
import { continueInChat } from '../continuation'
import { metaItems } from '../meta'
import type { Slot, SlotResult } from '../types'
import { ThinkingDisclosure } from './ThinkingDisclosure'

interface ResultCardProps {
  slot: Slot
  index: number
  count: number
  prompt: string
  hasKey: boolean
}

const BADGES: Record<Badge, { label: string; icon: LucideIcon; className: string }> = {
  fastest: { label: 'Fastest', icon: Zap, className: 'bg-accent/15 text-accent' },
  cheapest: { label: 'Cheapest', icon: PiggyBank, className: 'bg-success/15 text-success' },
}

export const ResultCard = memo(function ResultCard({ slot, index, count, prompt, hasKey }: ResultCardProps) {
  const [, navigate] = useLocation()
  const result = useSlotResult(slot.id)
  const badges = useBadges(slot.id)
  const [copied, copy] = useCopy()
  const [continuing, setContinuing] = useState(false)
  const streaming = result?.status === 'streaming'
  const bodyRef = useStickToBottom(streaming)

  const name = shortModelName(slot.model, slot.model.key)
  const providerName = PROVIDERS[slot.model.provider].name
  const content = result?.content ?? ''
  const missingKey = !hasKey || result?.errorCode === MISSING_KEY_CODE
  const canContinue = result?.status === 'done' && !!content.trim()
  const meta = result && result.status !== 'error' ? metaItems(result) : []

  const onContinue = async () => {
    if (!result || !canContinue) return
    setContinuing(true)
    try {
      const id = await continueInChat({ prompt, model: slot.model, answer: result })
      navigate(`/c/${id}`)
    } catch {
      setContinuing(false)
      toast("Couldn't start the chat", { kind: 'error' })
    }
  }

  return (
    <article
      role="group"
      aria-roledescription="slide"
      aria-label={`${index + 1} of ${count}: ${name}`}
      className="flex w-[92%] shrink-0 snap-center flex-col overflow-hidden rounded-2xl border border-border bg-surface md:w-auto md:min-w-0"
    >
      <header className="shrink-0 border-b border-border px-4 pt-3 pb-2.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] leading-tight font-semibold">{name}</h2>
            <p className="truncate text-[12px] text-muted">{providerName}</p>
          </div>
          <StatusLabel result={result} />
        </div>
        {badges.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {badges.map((b) => {
              const { label, icon: Icon, className } = BADGES[b]
              return (
                <span key={b} className={cn('flex h-6 items-center gap-1 rounded-full px-2 text-[12px] font-medium', className)}>
                  <Icon className="size-3.5" aria-hidden />
                  {label}
                </span>
              )
            })}
          </div>
        )}
      </header>

      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        <div>
          {missingKey && <KeyNotice providerName={providerName} />}
          {result ? (
            <Answer result={result} providerName={providerName} />
          ) : (
            hasKey && <NotRun onRun={() => void retrySlot(slot.id)} />
          )}
        </div>
      </div>

      <footer className="shrink-0 border-t border-border">
        {meta.length > 0 && (
          <p className="flex flex-wrap gap-x-1.5 px-4 pt-2 text-[12px] text-muted tabular-nums">
            {meta.map((m, i) => (
              <span key={m.title} title={m.title} className="flex gap-1.5">
                {i > 0 && <span aria-hidden>·</span>}
                {m.text}
              </span>
            ))}
          </p>
        )}
        <div className="flex items-center gap-0.5 px-1.5 py-1">
          <IconButton
            label={copied ? 'Copied' : 'Copy'}
            disabled={!content}
            icon={copied ? <Check className="size-[18px] text-success" /> : <Copy className="size-[18px]" />}
            onClick={() => copy(content)}
          />
          <IconButton
            label="Retry"
            disabled={!result || streaming || !hasKey}
            icon={<RotateCcw className="size-[18px]" />}
            onClick={() => void retrySlot(slot.id)}
          />
          <Button
            className="ml-auto min-w-0"
            disabled={!canContinue}
            loading={continuing}
            icon={<MessageSquarePlus className="size-4 shrink-0" />}
            onClick={onContinue}
          >
            <span className="truncate">Continue in chat</span>
          </Button>
        </div>
      </footer>
    </article>
  )
})

function StatusLabel({ result }: { result: SlotResult | undefined }) {
  if (!result) return null
  const base = 'flex h-5 shrink-0 items-center gap-1 text-[12px]'
  switch (result.status) {
    case 'streaming':
      return (
        <span className={cn(base, 'text-muted')}>
          <Spinner className="size-3" />
          {result.reasoning && !result.content ? 'Thinking' : 'Writing'}
        </span>
      )
    case 'done':
      return (
        <span className={cn(base, 'text-success')}>
          <Check className="size-3.5" aria-hidden />
          Done
        </span>
      )
    case 'error':
      return (
        <span className={cn(base, 'text-danger')}>
          <CircleAlert className="size-3.5" aria-hidden />
          Error
        </span>
      )
    case 'stopped':
      return <span className={cn(base, 'text-muted')}>Stopped</span>
  }
}

function Answer({ result, providerName }: { result: SlotResult; providerName: string }) {
  const streaming = result.status === 'streaming'
  return (
    <>
      {result.reasoning && <ThinkingDisclosure text={result.reasoning} active={streaming && !result.content} />}
      {result.content ? (
        <Markdown text={result.content} streaming={streaming} />
      ) : streaming ? (
        !result.reasoning && <WaitingDots />
      ) : (
        result.status === 'done' && <p className="text-[15px] text-muted">No answer.</p>
      )}
      {result.status === 'error' && result.errorCode !== MISSING_KEY_CODE && (
        <ErrorBlock code={result.errorCode} message={result.error} providerName={providerName} />
      )}
    </>
  )
}

function WaitingDots() {
  return (
    <span className="flex h-6 items-center gap-1" aria-label="Waiting for the answer">
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-1.5 animate-pulse rounded-full bg-muted" style={{ animationDelay: `${i * 150}ms` }} />
      ))}
    </span>
  )
}

function ErrorBlock({ code, message, providerName }: { code?: string; message?: string; providerName: string }) {
  const copy = errorCopy(code, providerName, message)
  return (
    <div role="alert" className="mt-2 flex flex-col rounded-xl border border-danger/25 bg-danger/10 px-3 pt-2.5 pb-1">
      <p className="flex items-start gap-2 pb-1.5 text-[14px] leading-snug">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
        {copy.text}
      </p>
      {copy.openSettings && (
        <Link href="/settings" className="inline-flex min-h-11 w-fit items-center text-[14px] font-medium text-accent">
          Open Settings
        </Link>
      )}
    </div>
  )
}

function KeyNotice({ providerName }: { providerName: string }) {
  return (
    <div className="mb-2 flex flex-col rounded-xl bg-surface-2 px-3 pt-2.5">
      <p className="flex items-center gap-2 text-[14px] text-muted">
        <KeyRound className="size-4 shrink-0" aria-hidden />
        This model needs a {providerName} key.
      </p>
      <Link href="/settings" className="inline-flex min-h-11 w-fit items-center text-[15px] font-medium text-accent">
        Add your {providerName} key
      </Link>
    </div>
  )
}

function NotRun({ onRun }: { onRun(): void }) {
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center">
      <p className="text-[14px] text-muted">Not run for this prompt yet.</p>
      <Button variant="secondary" icon={<Play className="size-4" />} onClick={onRun}>
        Run
      </Button>
    </div>
  )
}

/** While `active`, keeps the card scrolled to the newest text unless the user scrolls up. */
function useStickToBottom(active: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    const content = el?.firstElementChild
    if (!el || !content || !active || typeof ResizeObserver === 'undefined') return
    let stick = true
    let lastTop = el.scrollTop
    const onScroll = () => {
      const top = el.scrollTop
      if (top < lastTop - 2) stick = false
      else if (el.scrollHeight - top - el.clientHeight < 40) stick = true
      lastTop = top
    }
    const observer = new ResizeObserver(() => {
      if (!stick) return
      el.scrollTop = el.scrollHeight
      lastTop = el.scrollTop
    })
    observer.observe(content)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
    }
  }, [active])
  return ref
}
