import { useEffect, useRef, useState } from 'react'

/** Object URLs for blobs, keyed by item id. Created incrementally; revoked when items go away or on unmount. */
export function useObjectUrls(items: readonly { id: string; blob: Blob }[] | undefined): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const cache = useRef(new Map<string, string>())
  const latest = useRef(items)
  latest.current = items
  const key = (items ?? []).map((i) => i.id).join(',')

  useEffect(() => {
    const map = cache.current
    const current = latest.current ?? []
    const ids = new Set(current.map((i) => i.id))
    for (const [id, url] of map) {
      if (!ids.has(id)) {
        URL.revokeObjectURL(url)
        map.delete(id)
      }
    }
    for (const item of current) if (!map.has(item.id)) map.set(item.id, URL.createObjectURL(item.blob))
    setUrls(Object.fromEntries(map))
  }, [key])

  useEffect(() => {
    const map = cache.current
    return () => {
      for (const url of map.values()) URL.revokeObjectURL(url)
      map.clear()
    }
  }, [])

  return urls
}
