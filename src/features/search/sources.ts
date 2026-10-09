import { dedupeCitations } from '@/lib/providers/citations'
import type { Citation } from '@/lib/types'

export interface SourceChip {
  url: string
  domain: string
  title?: string
}

/** Collapsed source rows show this many chips before the "+N" chip. */
export const COLLAPSED_SOURCES = 4

export function sourceDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** De-duplicated http(s) sources with display domains; titles that only repeat the domain are dropped. */
export function toSourceChips(citations: Citation[]): SourceChip[] {
  return dedupeCitations(citations).map((c) => {
    const domain = sourceDomain(c.url)
    const title = c.title && c.title.toLowerCase().replace(/^www\./, '') !== domain.toLowerCase() ? c.title : undefined
    return title ? { url: c.url, domain, title } : { url: c.url, domain }
  })
}
