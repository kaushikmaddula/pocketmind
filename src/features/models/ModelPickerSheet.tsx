import { startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'wouter'
import { CircleX, KeyRound, Search, SearchX } from 'lucide-react'
import { Button, Sheet, Spinner, TextField } from '@/components/ui'
import { useModels } from '@/lib/catalog'
import { cn } from '@/lib/cn'
import { configuredProviders, toggleFavoriteModel, useSettings } from '@/lib/settings'
import { PROVIDERS, type ModelInfo, type ProviderId } from '@/lib/types'
import { buildSections, limitRows, MODEL_FILTERS, type ModelFilter } from './filters'
import { CAPABILITY_ICONS, ModelRow } from './ModelRow'

export interface ModelPickerSheetProps {
  open: boolean
  onClose(): void
  selectedKey?: string
  onSelect(model: ModelInfo): void
  /** sheet title, default "Choose a model" */
  title?: string
}

const NO_KEYS: string[] = []
const FIRST_PAINT_ROWS = 30

export function ModelPickerSheet({ open, onClose, selectedKey, onSelect, title = 'Choose a model' }: ModelPickerSheetProps) {
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<ModelFilter[]>([])

  useEffect(() => {
    if (open) setQuery('')
  }, [open])

  // Stable handlers: memoized rows skip re-renders, and Sheet (whose effect depends on onClose) won't steal focus
  // from the search field when the parent re-renders with an inline callback.
  const latest = useRef({ onSelect, onClose })
  useLayoutEffect(() => {
    latest.current = { onSelect, onClose }
  })
  const handleSelect = useCallback((m: ModelInfo) => {
    latest.current.onSelect(m)
    latest.current.onClose()
  }, [])
  const handleClose = useCallback(() => latest.current.onClose(), [])

  const toggleFilter = useCallback(
    (f: ModelFilter) => setFilters((prev) => (prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f])),
    [],
  )
  const clearSearch = useCallback(() => {
    setQuery('')
    setFilters([])
  }, [])

  return (
    <Sheet
      open={open}
      onClose={handleClose}
      title={title}
      size="full"
      header={<PickerHeader query={query} onQuery={setQuery} filters={filters} onToggle={toggleFilter} />}
    >
      <PickerList
        query={query}
        filters={filters}
        selectedKey={selectedKey}
        onSelect={handleSelect}
        onClose={handleClose}
        onClearSearch={clearSearch}
      />
    </Sheet>
  )
}

function PickerHeader({
  query,
  onQuery,
  filters,
  onToggle,
}: {
  query: string
  onQuery(q: string): void
  filters: ModelFilter[]
  onToggle(f: ModelFilter): void
}) {
  return (
    <div className="flex flex-col">
      <TextField
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder="Search models"
        aria-label="Search models"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        leading={<Search className="size-4 shrink-0 text-muted" />}
        trailing={
          query ? (
            <button type="button" aria-label="Clear search" className="-mr-3 flex size-11 shrink-0 items-center justify-center text-muted" onClick={() => onQuery('')}>
              <CircleX className="size-[18px]" />
            </button>
          ) : undefined
        }
      />
      <div role="group" aria-label="Filters" className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {MODEL_FILTERS.map((f) => {
          const active = filters.includes(f.id)
          const Icon = CAPABILITY_ICONS[f.id]?.icon
          return (
            <button key={f.id} type="button" aria-pressed={active} onClick={() => onToggle(f.id)} className="flex h-11 shrink-0 items-center">
              <span
                className={cn(
                  'flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition',
                  active ? 'border-transparent bg-accent text-accent-fg' : 'border-border bg-surface-2 text-text',
                )}
              >
                {Icon && <Icon className="size-3.5" />}
                {f.label}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function PickerList({
  query,
  filters,
  selectedKey,
  onSelect,
  onClose,
  onClearSearch,
}: {
  query: string
  filters: ModelFilter[]
  selectedKey?: string
  onSelect(m: ModelInfo): void
  onClose(): void
  onClearSearch(): void
}) {
  const { models, loading, errors, refresh } = useModels()
  const settings = useSettings()
  const [, navigate] = useLocation()
  const deferredQuery = useDeferredValue(query)
  const deferredFilters = useDeferredValue(filters)
  const favoriteKeys = settings?.favoriteModelKeys ?? NO_KEYS
  const recentKeys = settings?.recentModelKeys ?? NO_KEYS
  const [expanded, setExpanded] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [fullList, setFullList] = useState(false)

  // Paint the first screenful with the opening animation, then fill in the rest as an interruptible transition.
  useEffect(() => {
    const t = setTimeout(() => startTransition(() => setFullList(true)), 60)
    return () => clearTimeout(t)
  }, [])

  const allSections = useMemo(
    () => buildSections({ models, query: deferredQuery, filters: deferredFilters, favoriteKeys, recentKeys }),
    [models, deferredQuery, deferredFilters, favoriteKeys, recentKeys],
  )
  const sections = useMemo(() => (fullList ? allSections : limitRows(allSections, FIRST_PAINT_ROWS)), [allSections, fullList])
  const favoriteSet = useMemo(() => new Set(favoriteKeys), [favoriteKeys])
  const toggleInfo = useCallback((id: string) => setExpanded((cur) => (cur === id ? null : id)), [])
  const toggleFavorite = useCallback((key: string) => void toggleFavoriteModel(key), [])

  const retry = async () => {
    setRetrying(true)
    try {
      await refresh()
    } finally {
      setRetrying(false)
    }
  }

  if (settings && configuredProviders(settings).length === 0) {
    return (
      <EmptyState icon={<KeyRound className="size-8" />} text="Add an API key to see models.">
        <Button
          onClick={() => {
            onClose()
            navigate('/settings')
          }}
        >
          Open Settings
        </Button>
      </EmptyState>
    )
  }

  const errorEntries = Object.entries(errors).filter((e): e is [ProviderId, string] => !!e[1])
  const stale = query !== deferredQuery || filters !== deferredFilters

  return (
    <div className="pb-4">
      {errorEntries.length > 0 && (
        <div className="flex flex-col gap-2 px-4 pb-2">
          {errorEntries.map(([p, message]) => (
            <div key={p} role="alert" className="flex items-center gap-3 rounded-xl bg-danger/10 py-1 pr-1 pl-3 text-[14px] text-danger">
              <p className="min-w-0 flex-1">
                <b>{PROVIDERS[p]?.name ?? p}:</b> {message}
              </p>
              <Button variant="ghost" size="sm" loading={retrying} onClick={retry}>
                Retry
              </Button>
            </div>
          ))}
        </div>
      )}

      {models.length === 0 ? (
        loading || retrying ? (
          <EmptyState icon={<Spinner className="size-7 text-accent" />} text="Loading models…" />
        ) : (
          errorEntries.length === 0 && (
            <EmptyState icon={<SearchX className="size-8" />} text="No models available yet.">
              <Button variant="secondary" loading={retrying} onClick={retry}>
                Retry
              </Button>
            </EmptyState>
          )
        )
      ) : sections.length === 0 ? (
        <EmptyState icon={<SearchX className="size-8" />} text={query.trim() ? `No models match “${query.trim()}”.` : 'No models match these filters.'}>
          <Button variant="secondary" onClick={onClearSearch}>
            Clear search
          </Button>
        </EmptyState>
      ) : (
        <div className={cn('transition-opacity duration-150', stale && 'opacity-60')}>
          {loading && (
            <p className="flex items-center gap-2 px-4 pb-2 text-[13px] text-muted">
              <Spinner className="size-3.5" /> Updating model list…
            </p>
          )}
          {sections.map((s) => (
            <section key={s.id} aria-label={s.title}>
              <h3 className="sticky top-0 z-10 flex items-baseline justify-between bg-surface/95 px-4 py-1.5 text-[13px] font-medium tracking-wide text-muted uppercase backdrop-blur">
                {s.title}
                <span className="text-[12px] font-normal tracking-normal normal-case">{s.total ?? s.models.length}</span>
              </h3>
              <ul className="divide-y divide-border/60">
                {s.models.map((m) => {
                  const rowId = `${s.id}/${m.key}`
                  return (
                    <ModelRow
                      key={rowId}
                      rowId={rowId}
                      model={m}
                      selected={m.key === selectedKey}
                      favorite={favoriteSet.has(m.key)}
                      expanded={expanded === rowId}
                      onSelect={onSelect}
                      onToggleFavorite={toggleFavorite}
                      onToggleInfo={toggleInfo}
                    />
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

function EmptyState({ icon, text, children }: { icon: ReactNode; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="text-muted">{icon}</span>
      <p className="text-[15px] text-muted">{text}</p>
      {children}
    </div>
  )
}
