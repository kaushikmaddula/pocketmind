import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useLocation } from 'wouter'
import { ChartColumn, ChevronLeft } from 'lucide-react'
import { Button, IconButton, Screen, ScreenBody, Spinner, TopBar } from '@/components/ui'
import { db } from '@/lib/db'
import { formatCost, formatTokens } from '@/lib/format'
import { useSettings } from '@/lib/settings'
import { PROVIDERS, type ProviderId } from '@/lib/types'
import { SegmentedControl, type SegmentedOption } from '@/features/settings/SegmentedControl'
import { aggregateUsage, modelIdOfKey, toUsageRecord, type UsageRange, type UsageRecord, type UsageTotals } from './aggregate'
import { BreakdownList } from './BreakdownList'
import { CostChart } from './CostChart'
import { OpenRouterCredit } from './OpenRouterCredit'
import { plural } from './text'

const RANGES: SegmentedOption<UsageRange>[] = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'all', label: 'All' },
]

const TOP_MODELS = 10

/** Only the fields aggregation needs, so attachment blobs aren't kept around. */
function useUsageRecords(): UsageRecord[] | undefined {
  return useLiveQuery(async () => {
    const records: UsageRecord[] = []
    await db.messages.each((m) => {
      const r = toUsageRecord(m)
      if (r) records.push(r)
    })
    return records
  }, [])
}

function useModelNames(): Map<string, string> | undefined {
  return useLiveQuery(async () => new Map((await db.models.toArray()).map((m) => [m.key, m.name])), [])
}

function providerName(key: string): string {
  return key in PROVIDERS ? PROVIDERS[key as ProviderId].name : 'Other'
}

export function UsageScreen() {
  const [, navigate] = useLocation()
  const settings = useSettings()
  const records = useUsageRecords()
  const names = useModelNames()
  const [range, setRange] = useState<UsageRange>('30d')
  const summary = useMemo(() => (records ? aggregateUsage(records, range) : undefined), [records, range])

  const goBack = () => {
    if (window.history.length > 1) window.history.back()
    else navigate('/', { replace: true })
  }
  const modelName = (key: string) => (key === 'unknown' ? 'Unknown model' : (names?.get(key) ?? modelIdOfKey(key)))
  const openRouterKey = settings?.keys.openrouter
  const hiddenModels = summary ? summary.models.length - TOP_MODELS : 0

  return (
    <Screen>
      <TopBar left={<IconButton label="Back" icon={<ChevronLeft className="size-6" />} onClick={goBack} />} title="Usage" />
      <ScreenBody className="pb-safe">
        <div className="mx-auto flex max-w-xl flex-col gap-6 px-4 pt-2 pb-10">
          <SegmentedControl<UsageRange> label="Range" options={RANGES} value={range} onChange={setRange} />

          {!summary ? (
            <div className="flex justify-center py-10">
              <Spinner className="text-muted" />
            </div>
          ) : summary.totals.messages === 0 ? (
            <EmptyState hasOlder={(records?.length ?? 0) > 0 && range !== 'all'} onShowAll={() => setRange('all')} />
          ) : (
            <>
              <Totals totals={summary.totals} />
              <CostChart key={range} buckets={summary.buckets} bucketSize={summary.bucketSize} />
              <BreakdownList
                title="By model"
                items={summary.models.slice(0, TOP_MODELS)}
                nameOf={modelName}
                footer={hiddenModels > 0 ? `+${plural(hiddenModels, 'more model')}` : undefined}
              />
              <BreakdownList title="By provider" items={summary.providers} nameOf={providerName} />
            </>
          )}

          {openRouterKey && <OpenRouterCredit apiKey={openRouterKey} />}
          {summary && summary.totals.messages > 0 && (
            <p className="px-4 text-[13px] text-muted">Costs are estimates from each provider’s reported usage and list prices.</p>
          )}
        </div>
      </ScreenBody>
    </Screen>
  )
}

function Totals({ totals }: { totals: UsageTotals }) {
  const stats = [
    { label: 'Total cost', value: formatCost(totals.costUsd) },
    { label: 'Messages', value: totals.messages.toLocaleString() },
    { label: 'Input tokens', value: formatTokens(totals.inputTokens) },
    { label: 'Output tokens', value: formatTokens(totals.outputTokens) },
  ]
  return (
    <dl className="grid grid-cols-2 gap-3">
      {stats.map((s) => (
        <div key={s.label} className="flex min-w-0 flex-col gap-0.5 rounded-2xl bg-surface p-4">
          <dt className="text-[13px] text-muted">{s.label}</dt>
          <dd className="truncate text-[22px] leading-tight font-semibold tabular-nums">{s.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function EmptyState({ hasOlder, onShowAll }: { hasOlder: boolean; onShowAll(): void }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl bg-surface px-6 py-8 text-center">
      <span className="mb-1 flex size-12 items-center justify-center rounded-full bg-surface-2 text-accent">
        <ChartColumn className="size-6" aria-hidden />
      </span>
      <h2 className="text-[17px] font-semibold">{hasOlder ? 'No usage in this period' : 'No usage yet'}</h2>
      <p className="text-[15px] leading-snug text-muted">
        Cost and token counts show up here after you chat. Everything is counted on this device.
      </p>
      {hasOlder && (
        <Button variant="secondary" className="mt-2" onClick={onShowAll}>
          Show all time
        </Button>
      )}
    </div>
  )
}
