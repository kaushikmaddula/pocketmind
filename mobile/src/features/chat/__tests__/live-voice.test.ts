import * as Speech from 'expo-speech'
import { AppState } from 'react-native'
import { newTurn } from '@/api/reducer'
import { toast } from '@/components/toast'
import { muteLiveVoice, startLiveReply, useLiveVoice } from '../live-voice'
import { readAloud, stopReading, useReading } from '../read-aloud'
import type { LiveEntry } from '../runtime'
import { spokenSentences } from '../spoken-sentences'

jest.mock('expo-speech', () => ({
  maxSpeechInputLength: 4000,
  speak: jest.fn(),
  stop: jest.fn(async () => {}),
}))
jest.mock('@/components/toast', () => ({ toast: jest.fn() }))

const originalState = AppState.currentState
const setState = (value: typeof AppState.currentState) => Object.defineProperty(AppState, 'currentState', { configurable: true, value })
const flush = async () => { await new Promise<void>((resolve) => setImmediate(resolve)) }
const spoken = () => jest.mocked(Speech.speak).mock.calls.map(([text]) => text)
const done = (idx: number) => (jest.mocked(Speech.speak).mock.calls[idx]![1]?.onDone as () => void)()

function reply(text = '', finished = false): LiveEntry {
  const turn = newTurn('local-1', 'reply')
  turn.message.text = text
  turn.message.status = finished ? 'complete' : 'streaming'
  turn.finished = finished
  return {
    key: 'local-1',
    phase: finished ? 'done' : 'streaming',
    request: { clientRequestId: 'request-1', text: 'Question' },
    files: [],
    turn,
  }
}

beforeEach(() => {
  setState('active')
  useLiveVoice.getState().toggle()
})

afterEach(async () => {
  muteLiveVoice()
  await stopReading()
  setState(originalState)
  jest.clearAllMocks()
})

it('waits for stable sentence boundaries and skips code, links, and reference markers', () => {
  expect(spokenSentences('Dr. Roy measured 3.', false)).toEqual([])
  expect(spokenSentences('Dr. Roy measured 3.14 cm. Next', false)).toEqual(['Dr. Roy measured 3.14 cm.'])
  expect(spokenSentences('**Hello!** [2] ```js\nalert(1). ', false)).toEqual(['Hello!'])
  expect(spokenSentences('See [the manual](https://example.com/help). Last bit', true)).toEqual(['See the manual.', 'Last bit'])
  expect(spokenSentences('你好。再见！あと', false)).toEqual(['你好。', '再见！'])
})

it('binds only to an explicit send, adopts the server key and flushes the tail exactly once', async () => {
  const live = startLiveReply(false)!
  live.update(reply('Old chat.', true))
  live.bind(reply())
  live.update(reply('First'))
  await flush()
  expect(spoken()).toEqual([])
  const adopted = { ...reply('First sentence. Second'), key: 'server-id' }
  live.update(adopted)
  await flush()
  expect(spoken()).toEqual(['First sentence.'])
  live.update(adopted)
  live.update(reply('First sentence. Second! Final words', true))
  live.update(reply('First sentence. Second! Final words', true))
  await flush()
  expect(spoken()).toEqual(['First sentence.'])
  done(0)
  done(0)
  done(1)
  done(2)
  expect(spoken()).toEqual(['First sentence.', 'Second!', 'Final words'])
  expect(useReading.getState().id).toBeUndefined()
})

it('stops on mute and ignores late callbacks and further text even after re-enabling', async () => {
  const live = startLiveReply(false)!
  live.bind(reply('One. Two. '))
  await flush()
  useLiveVoice.getState().toggle()
  expect(startLiveReply(false)).toBeUndefined()
  await stopReading()
  done(0)
  useLiveVoice.getState().toggle()
  live.update(reply('One. Two. Three.', true))
  await flush()
  expect(spoken()).toEqual(['One.'])
  expect(Speech.stop).toHaveBeenCalledTimes(1)
})

it('lets manual playback interrupt streaming and a microphone interrupt manual playback', async () => {
  const live = startLiveReply(false)!
  live.bind(reply('One. Two. '))
  await flush()
  await readAloud('another', '**Manual** playback.')
  done(0)
  live.update(reply('One. Two. Three.', true))
  await flush()
  expect(useReading.getState().id).toEqual('another')
  expect(spoken()).toEqual(['One.', 'Manual playback.'])
  await stopReading()
  expect(useReading.getState().id).toBeUndefined()
  expect(Speech.stop).toHaveBeenCalledTimes(2)
})

it('never auto-reads private, queued, failed, background or unrelated replies', async () => {
  expect(startLiveReply(true)).toBeUndefined()
  const privateEntry = reply('Private.', true)
  privateEntry.request.options = { incognito: true }
  startLiveReply(false)!.bind(privateEntry)
  startLiveReply(false)!.bind({ ...reply('Queued.', true), phase: 'queued' })
  startLiveReply(false)!.bind({ ...reply('Failed.', true), phase: 'failed' })
  const live = startLiveReply(false)!
  live.bind(reply())
  live.update({ ...reply('Unrelated.', true), request: { text: '', clientRequestId: 'other' } })
  startLiveReply(false)!.bind(reply('Background.', true))
  setState('background')
  await flush()
  expect(startLiveReply(false)).toBeUndefined()
  expect(spoken()).toEqual([])
})

it('drops pending narration on interruption or speech error', async () => {
  startLiveReply(false)!.bind(reply('First. Second.', true))
  await flush()
  const first = jest.mocked(Speech.speak).mock.calls[0]![1]
  ;(first?.onStopped as () => void)()
  done(0)
  expect(spoken()).toEqual(['First.'])
  startLiveReply(false)!.bind(reply('Next. Never heard.', true))
  await flush()
  const next = jest.mocked(Speech.speak).mock.calls[1]![1]
  ;(next?.onError as () => void)()
  done(1)
  expect(spoken()).toEqual(['First.', 'Next.'])
  expect(toast).toHaveBeenCalledWith(expect.any(String), 'error')
})

it('drops a superseded draft on verification and stops immediately on cancel', async () => {
  const live = startLiveReply(false)!
  live.bind(reply('Draft. Stale answer. '))
  await flush()
  live.update(reply('Verified answer. More to come'))
  await flush()
  done(0)
  const cancelled = reply('Verified answer. This is unfinished', true)
  cancelled.turn.message.status = 'stopped'
  live.update(cancelled)
  await flush()
  done(1)
  expect(spoken()).toEqual(['Draft.', 'Verified answer.'])
  expect(Speech.stop).toHaveBeenCalledTimes(2)
  expect(useReading.getState().id).toBeUndefined()
})
