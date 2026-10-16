/**
 * @jest-environment node
 */
/**
 * Live check against a deployed Brain (skipped unless PM_BRAIN_URL and PM_BRAIN_TOKEN are set):
 *   PM_BRAIN_URL=https://… PM_BRAIN_TOKEN="$(security find-generic-password -s pocketmind-brain-token -w)" npx jest live
 * Uses the app's real HttpTransport + SSE parser + reducer. jest-expo swaps the global fetch for a stub of
 * expo/fetch, so node-fetch is adapted to the same streaming shape. Costs a fraction of a cent.
 */
import { BrainClient } from '../client'
import { newTurn, reduceEvents } from '../reducer'
import { HttpTransport } from '../transport'
import type { StreamEvent } from '../transport'

const url = process.env.PM_BRAIN_URL
const token = process.env.PM_BRAIN_TOKEN
const run = url && token ? describe : describe.skip

/* eslint-disable @typescript-eslint/no-require-imports */
const nodeFetch = jest.requireActual('node-fetch') as (url: string, init: unknown) => Promise<{
  ok: boolean
  status: number
  url: string
  headers: { get(n: string): string | null }
  text(): Promise<string>
  json(): Promise<unknown>
  body: AsyncIterable<Uint8Array> & { destroy(): void }
}>

async function streamingFetch(input: string, init: { method: string; headers: Record<string, string>; body?: unknown }) {
  const r = await nodeFetch(input, { ...init, body: init.body instanceof Uint8Array ? Buffer.from(init.body) : init.body })
  return {
    ok: r.ok,
    status: r.status,
    url: r.url,
    headers: r.headers,
    text: () => r.text(),
    json: () => r.json(),
    body: {
      getReader() {
        const it = r.body[Symbol.asyncIterator]()
        return {
          read: async () => {
            const { done, value } = await it.next()
            return { done: !!done, value: value ? new Uint8Array(value) : undefined }
          },
          cancel: async () => r.body.destroy(),
        }
      },
    },
  }
}

run('live Brain', () => {
  jest.setTimeout(90_000)
  const api = () => new BrainClient(new HttpTransport(url!, token!, { fetch: streamingFetch }))

  it('answers /me', async () => {
    const me = await api().me()
    console.log('me:', JSON.stringify({ version: me.version, protocol: me.protocol, features: me.features }))
    expect(me.protocol).toBe(1)
  })

  it('streams a chat, resumes it, and stores it', async () => {
    const client = api()
    const events: StreamEvent[] = []
    for await (const e of client.chat({ text: 'Reply with exactly: pocketmind mobile live check', clientRequestId: `live-${Date.now()}`, options: { effort: 'quick', incognito: true } })) events.push(e)
    const turn = reduceEvents(newTurn('x', 'y'), events)
    console.log('chat:', JSON.stringify({ events: events.length, types: [...new Set(events.map((e) => e.event.type))], text: turn.message.text.slice(0, 120), model: turn.message.model, cost: turn.message.usage?.costUsd, status: turn.message.status }))
    expect(turn.finished).toBe(true)
    expect(turn.message.status).toBe('complete')
    expect(turn.message.text.toLowerCase()).toContain('live check')

    // resume after seq 2 replays the rest of the same run
    const tail: StreamEvent[] = []
    for await (const e of client.runEvents(turn.runId!, 2)) tail.push(e)
    console.log('resume:', JSON.stringify({ replayed: tail.length, firstSeq: tail[0]?.seq, lastType: tail[tail.length - 1]?.event.type }))
    expect(tail[0]?.seq).toBe(3)

    const { messages } = await client.conversation(turn.conversationId)
    expect(messages.some((m) => m.id === turn.message.id)).toBe(true)
    await client.deleteConversation(turn.conversationId)
  })
})
