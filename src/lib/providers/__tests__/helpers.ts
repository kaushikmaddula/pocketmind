import { vi } from 'vitest'
import type { ModelInfo } from '@/lib/types'

export function sseResponse(chunks: string[], init: ResponseInit = {}): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c))
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' }, ...init })
}

export function sseData(objects: unknown[], done = true): string[] {
  const out = objects.map((o) => `data: ${JSON.stringify(o)}\n\n`)
  if (done) out.push('data: [DONE]\n\n')
  return out
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

export interface FetchCall {
  url: string
  init: RequestInit
  body: Record<string, unknown> | undefined
}

/** Stubs global fetch with a handler; records calls with parsed JSON bodies. */
export function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: FetchCall[] = []
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    calls.push({ url, init, body })
    return handler(url, init)
  })
  vi.stubGlobal('fetch', fn)
  return calls
}

export function model(overrides: Partial<ModelInfo> & Pick<ModelInfo, 'provider' | 'id'>): ModelInfo {
  return {
    key: `${overrides.provider}:${overrides.id}`,
    name: overrides.id,
    inputModalities: ['text'],
    outputModalities: ['text'],
    supportsReasoning: false,
    supportsTools: true,
    kind: 'chat',
    ...overrides,
  }
}
