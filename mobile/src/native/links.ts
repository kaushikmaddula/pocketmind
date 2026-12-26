/**
 * Deep links used by every native surface (widgets, Siri, Control Center, Live Activity, share sheet, push,
 * quick actions). Native code builds `pocketmind://<path>` URLs (PMLink in targets/_shared/PMShared.swift);
 * Expo Router reads `pocketmind://chat/new` as the route `/chat/new`.
 *
 * If the app's routes are named differently, change ONLY `APP_ROUTES` below — every native entry point goes
 * through `routeForLink()`, including `redirectSystemPath` (wire it in src/app/+native-intent.tsx).
 *
 * Pure module (no React Native imports) so it runs under `node --test`.
 */

export const SCHEME = 'pocketmind'

type Params = Record<string, string | undefined>

/** Native link path → app route. Keys are the paths native code emits. */
export const APP_ROUTES = {
  newChat: (p: Params) => withQuery('/c/new', { prompt: p.prompt, shareId: p.shareId }),
  chat: (id: string) => `/c/${encodeURIComponent(id)}`,
  task: (id: string) => `/tasks/${encodeURIComponent(id)}`,
  approval: (id: string) => `/approvals/${encodeURIComponent(id)}`,
  inbox: () => '/approvals',
  briefing: () => '/briefing',
  camera: () => '/c/new?camera=1',
  research: (p: Params) => withQuery('/c/new', { research: '1', prompt: p.prompt }),
  library: () => '/library',
  /** share-sheet payload: the app reads it with getSharedPayload(id) */
  share: (id: string) => withQuery('/c/new', { shareId: id }),
  home: () => '/',
}

function withQuery(path: string, params: Params): string {
  const query = Object.entries(params)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
  return query ? `${path}?${query}` : path
}

/** Build a native-style link (same output as Swift PMLink), e.g. for Live Activity taps or local notifications. */
export const links = {
  newChat: (prompt?: string) => `${SCHEME}://` + withQuery('chat/new', { prompt }),
  chat: (id: string) => `${SCHEME}://chat/${encodeURIComponent(id)}`,
  task: (id: string) => `${SCHEME}://tasks/${encodeURIComponent(id)}`,
  approval: (id: string) => `${SCHEME}://approvals/${encodeURIComponent(id)}`,
  inbox: () => `${SCHEME}://inbox`,
  briefing: () => `${SCHEME}://briefing`,
  camera: () => `${SCHEME}://camera`,
  research: (prompt?: string) => `${SCHEME}://` + withQuery('research/new', { prompt }),
  library: () => `${SCHEME}://library`,
  share: (id: string) => `${SCHEME}://share/${encodeURIComponent(id)}`,
}

function parse(input: string): { segments: string[]; params: Params } | null {
  let rest = input.trim()
  if (!rest) return null
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest)
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase()
    // Only our own scheme (and expo dev-client URLs that wrap it) are app links.
    if (scheme !== SCHEME && !scheme.startsWith('exp')) return null
    rest = rest.slice(schemeMatch[0].length)
    if (scheme.startsWith('exp')) {
      const marker = rest.indexOf('/--/')
      rest = marker >= 0 ? rest.slice(marker + 4) : ''
    }
  }
  const [pathPart = '', queryPart = ''] = rest.split('?', 2)
  const segments = pathPart.split('/').filter(Boolean).map(safeDecode)
  const params: Params = {}
  for (const pair of queryPart.split('&')) {
    if (!pair) continue
    const [key = '', value = ''] = pair.split('=', 2)
    params[safeDecode(key)] = safeDecode(value.replace(/\+/g, ' '))
  }
  return { segments, params }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Map a native link (`pocketmind://tasks/abc`, `/tasks/abc`, `tasks/abc`) to an app route.
 * Unknown paths pass through unchanged so normal Expo Router links keep working; non-app URLs return null.
 */
export function routeForLink(input: string | null | undefined): string | null {
  if (!input) return null
  const parsed = parse(input)
  if (!parsed) return null
  const { segments, params } = parsed
  const [head, id] = segments
  switch (head) {
    case undefined:
      return APP_ROUTES.home()
    case 'pair':
      return '/pair' // never accept a credential or server override via a link
    case 'chat':
    case 'ask':
      return !id || id === 'new' ? APP_ROUTES.newChat(params) : APP_ROUTES.chat(id)
    case 'tasks':
      return id ? APP_ROUTES.task(id) : '/tasks'
    case 'approvals':
      return id ? APP_ROUTES.approval(id) : APP_ROUTES.inbox()
    case 'inbox':
      return APP_ROUTES.inbox()
    case 'briefing':
      return APP_ROUTES.briefing()
    case 'camera':
      return APP_ROUTES.camera()
    case 'research':
      return APP_ROUTES.research(params)
    case 'library':
      return APP_ROUTES.library()
    case 'share':
      return id ? APP_ROUTES.share(id) : APP_ROUTES.home()
    default: {
      const query = Object.keys(params).length ? withQuery('', params) : ''
      return '/' + segments.map(encodeURIComponent).join('/') + query
    }
  }
}

/**
 * Drop-in for Expo Router's native intent hook. In src/app/+native-intent.tsx:
 *   export { redirectSystemPath } from '@/native/links'
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return routeForLink(path) ?? path
}
