/**
 * Which Brain the app talks to. Paired = a URL in preferences + the token in the Keychain.
 * `mock://` selects the in-app demo Brain (no token needed).
 */
import type { MeResponse } from '@shared/protocol'
import { create } from 'zustand'
import { BrainClient } from '@/api/client'
import { BrainError, toBrainError } from '@/api/errors'
import { HybridTransport } from '@/api/hybrid-transport'
import { HttpTransport, normaliseBaseUrl, type Transport } from '@/api/transport'
import { getCache } from '@/cache/db'
import { kv } from '@/lib/kv'
import { clearToken, getToken, setToken } from '@/lib/secrets'

const URL_KEY = 'pm.brain.url'
const ME_KEY = 'pm.brain.me'
export const MOCK_URL = 'mock://'

export type ConnectionStatus = 'booting' | 'unpaired' | 'ready'

interface ConnectionState {
  status: ConnectionStatus
  url?: string
  client?: BrainClient
  me?: MeResponse
  /** last /me check failed (offline or Brain down); cached data is shown meanwhile */
  meError?: string
  boot(): Promise<void>
  /** validates with GET /v1/me before saving anything */
  pair(url: string, token: string): Promise<MeResponse>
  unpair(): Promise<void>
  refreshMe(): Promise<void>
}

function makeTransport(url: string, token: string | null): Transport {
  if (url === MOCK_URL) {
    const { MockTransport } = require('@/api/mock/mock-transport') as typeof import('@/api/mock/mock-transport')
    return new MockTransport()
  }
  // real Brain, with the demo Brain filling in route families that aren't deployed yet
  let demo: Transport | null = null
  return new HybridTransport(new HttpTransport(url, token ?? ''), () => {
    if (!demo) {
      const { MockTransport } = require('@/api/mock/mock-transport') as typeof import('@/api/mock/mock-transport')
      demo = new MockTransport()
    }
    return demo
  })
}

export const useConnection = create<ConnectionState>((set, get) => ({
  status: 'booting',

  async boot() {
    const url = kv.get<string | null>(URL_KEY, null)
    if (!url) return set({ status: 'unpaired' })
    const token = url === MOCK_URL ? null : await getToken()
    if (url !== MOCK_URL && !token) return set({ status: 'unpaired' })
    const client = new BrainClient(makeTransport(url, token))
    set({ status: 'ready', url, client, me: kv.get<MeResponse | undefined>(ME_KEY, undefined) })
    void get().refreshMe()
  },

  async pair(rawUrl, rawToken) {
    const url = normaliseBaseUrl(rawUrl)
    const token = rawToken.trim()
    if (!url) throw new BrainError('bad_request', 'Enter your Brain URL')
    if (url !== MOCK_URL && !/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.)/.test(url)) {
      throw new BrainError('bad_request', 'Use an https:// address (http is only allowed on your own network)')
    }
    if (url !== MOCK_URL && !token) throw new BrainError('bad_request', 'Paste your owner token')
    const client = new BrainClient(makeTransport(url, token))
    let me: MeResponse
    try {
      me = await client.me()
    } catch (err) {
      const e = toBrainError(err)
      if (e.code === 'unauthorized') throw new BrainError('unauthorized', 'The Brain rejected that token')
      if (e.code === 'network') throw new BrainError('network', `Couldn't reach ${url}. Check the address and your connection.`)
      throw e
    }
    const previous = get().url
    if (previous && previous !== url) await getCache().clear()
    if (url === MOCK_URL) await clearToken().catch(() => {})
    else await setToken(token)
    kv.set(URL_KEY, url)
    kv.set(ME_KEY, me)
    set({ status: 'ready', url, client, me, meError: undefined })
    return me
  },

  async unpair() {
    await clearToken().catch(() => {})
    kv.remove(URL_KEY)
    kv.remove(ME_KEY)
    await getCache().clear().catch(() => {})
    set({ status: 'unpaired', url: undefined, client: undefined, me: undefined, meError: undefined })
  },

  async refreshMe() {
    const client = get().client
    if (!client) return
    try {
      const me = await client.me()
      kv.set(ME_KEY, me)
      set({ me, meError: undefined })
    } catch (err) {
      set({ meError: toBrainError(err).message })
    }
  },
}))

/** The active client. Screens under the paired stack can rely on it being set. */
export function useClient(): BrainClient {
  const client = useConnection((s) => s.client)
  if (!client) throw new BrainError('unauthorized', 'Not paired with a Brain')
  return client
}

export function getClient(): BrainClient {
  const client = useConnection.getState().client
  if (!client) throw new BrainError('unauthorized', 'Not paired with a Brain')
  return client
}
