import { memo } from 'react'
import { Brain, Check, FileText, Image, Info, Palette, Star, type LucideIcon } from 'lucide-react'
import { IconButton } from '@/components/ui'
import { cn } from '@/lib/cn'
import { formatContext, formatPricing } from '@/lib/format'
import { PROVIDERS, type Modality, type ModelInfo } from '@/lib/types'
import type { ModelFilter } from './filters'

export const CAPABILITY_ICONS: Partial<Record<ModelFilter, { icon: LucideIcon; label: string; has(m: ModelInfo): boolean }>> = {
  imageIn: { icon: Image, label: 'Reads images', has: (m) => m.inputModalities.includes('image') },
  fileIn: { icon: FileText, label: 'Reads PDFs and files', has: (m) => m.inputModalities.includes('file') },
  reasoning: { icon: Brain, label: 'Reasoning', has: (m) => m.supportsReasoning },
  imageOut: { icon: Palette, label: 'Generates images', has: (m) => m.outputModalities.includes('image') },
}

const MODALITY_LABELS: Record<Modality, string> = {
  text: 'Text',
  image: 'Images',
  file: 'PDFs & files',
  audio: 'Audio',
  video: 'Video',
}

function CapabilityIcons({ model }: { model: ModelInfo }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {Object.values(CAPABILITY_ICONS).map(
        (c) =>
          c.has(model) && (
            <span key={c.label} role="img" aria-label={c.label} title={c.label}>
              <c.icon className="size-3.5" />
            </span>
          ),
      )}
    </span>
  )
}

function priceDetail(m: ModelInfo): string {
  const price = formatPricing(m.pricing, m)
  if (!price) return 'Unknown'
  if (price === 'Free' || price.endsWith('/ image')) return price
  return `${price} per 1M tokens (in / out)`
}

function ModelDetails({ model }: { model: ModelInfo }) {
  const features = [model.supportsReasoning && 'Reasoning', model.supportsTools && 'Tools', model.kind === 'image' && 'Image generation']
    .filter(Boolean)
    .join(' · ')
  const rows: [string, string][] = [
    ['ID', model.id],
    ['Input', model.inputModalities.map((m) => MODALITY_LABELS[m]).join(', ')],
    ['Output', model.outputModalities.map((m) => MODALITY_LABELS[m]).join(', ')],
    ['Context', model.contextLength ? `${formatContext(model.contextLength)} tokens` : 'Unknown'],
    ['Price', priceDetail(model)],
  ]
  if (features) rows.push(['Features', features])
  return (
    <div className="mx-4 mb-3 rounded-xl bg-surface-2 p-3 text-[13px] leading-relaxed">
      {model.description && <p className="mb-2 whitespace-pre-line text-text">{model.description}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className={cn('min-w-0', k === 'ID' && 'font-mono break-all')}>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export interface ModelRowProps {
  model: ModelInfo
  rowId: string
  selected: boolean
  favorite: boolean
  expanded: boolean
  onSelect(model: ModelInfo): void
  onToggleFavorite(key: string): void
  onToggleInfo(rowId: string): void
}

export const ModelRow = memo(function ModelRow({ model, rowId, selected, favorite, expanded, onSelect, onToggleFavorite, onToggleInfo }: ModelRowProps) {
  const meta = [PROVIDERS[model.provider].name, formatContext(model.contextLength), formatPricing(model.pricing, model)].filter(Boolean).join(' · ')
  return (
    <li className="[contain-intrinsic-size:auto_60px] [content-visibility:auto]">
      <div className="flex items-center pr-1">
        <button
          type="button"
          onClick={() => onSelect(model)}
          aria-current={selected || undefined}
          className="flex min-h-15 min-w-0 flex-1 flex-col justify-center py-2 pl-4 text-left transition active:opacity-60"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={cn('truncate text-[16px]', selected && 'font-semibold text-accent')}>{model.name}</span>
            {selected && <Check className="size-4 shrink-0 text-accent" aria-label="Selected" />}
          </span>
          <span className="flex min-w-0 items-center gap-2 text-[13px] text-muted">
            <span className="truncate">{meta}</span>
            <CapabilityIcons model={model} />
          </span>
        </button>
        <IconButton
          label={favorite ? 'Remove from favorites' : 'Add to favorites'}
          aria-pressed={favorite}
          icon={<Star className={cn('size-[18px]', favorite ? 'fill-current text-accent' : 'text-muted')} />}
          onClick={() => onToggleFavorite(model.key)}
        />
        <IconButton
          label="Model details"
          aria-expanded={expanded}
          icon={<Info className={cn('size-[18px]', expanded ? 'text-accent' : 'text-muted')} />}
          onClick={() => onToggleInfo(rowId)}
        />
      </div>
      {expanded && <ModelDetails model={model} />}
    </li>
  )
})
