import { act, fireEvent, render, renderHook } from '@testing-library/react-native'
import { Alert, Linking } from 'react-native'
import { native, type DictationEvent } from '@/native/bridge'
import { Composer } from '../components/composer'
import { getDraft, setDraft } from '../composer-store'
import { stopReading } from '../read-aloud'
import { useDictation } from '../use-dictation'

jest.mock('@/native/bridge', () => ({
  native: {
    addListener: jest.fn(() => ({ remove: jest.fn() })),
    startDictation: jest.fn(),
    stopDictation: jest.fn(),
  },
}))
jest.mock('../read-aloud', () => ({ stopReading: jest.fn(async () => {}) }))
jest.mock('@/lib/diagnostics', () => ({ logDiagnostic: jest.fn() }))
jest.mock('@/components/toast', () => ({ toast: jest.fn() }))
jest.mock('expo-router', () => ({ router: {} }))
jest.mock('@/api/queries', () => ({ useAssistants: () => ({}), usePatchConversation: () => jest.fn() }))
jest.mock('@/state/connection', () => ({ useConnection: () => ({ features: [] }) }))
jest.mock('@/components/menu', () => ({ showMenu: jest.fn() }))
jest.mock('@/components/icon', () => ({ Icon: () => null }))
jest.mock('@/components/brain-image', () => ({ BrainImage: () => null }))
jest.mock('../attachments', () => ({}))

const bridge = jest.mocked(native!)

// Hold the native callback even after removal to simulate an event already in flight.
function session(index = 0) {
  const [id] = bridge.startDictation.mock.calls[index]!
  const [name, handler] = bridge.addListener.mock.calls[index]!
  expect(name).toBe('onDictation')
  const receive = handler as (event: DictationEvent) => void
  const remove = bridge.addListener.mock.results[index]!.value.remove
  return {
    id,
    remove,
    emit: async (state: DictationEvent['state'], text = '', eventId = id) => {
      await act(async () => { receive({ state, text, id: eventId }) })
    },
  }
}

async function begin(original = 'Typed text') {
  const commit = jest.fn()
  const hook = await renderHook((key: string) => useDictation(key, original, commit), { initialProps: 'current' })
  await act(() => hook.result.current.start())
  return { ...hook, commit, ...session() }
}

afterEach(() => {
  jest.restoreAllMocks()
  jest.clearAllMocks()
  setDraft('new', '')
})

it('replaces partial words in the actual composer and saves only a reviewed, editable draft before Send', async () => {
  const onSend = jest.fn()
  const ui = await render(<Composer convKey="new" busy={false} online onSend={onSend} onStop={jest.fn()} />)
  await fireEvent.changeText(ui.getByLabelText('Message'), 'Compare')
  await fireEvent.press(ui.getByLabelText('Dictate message'))
  const { emit, id, remove } = session()
  expect(jest.mocked(stopReading).mock.invocationCallOrder[0]).toBeLessThan(bridge.startDictation.mock.invocationCallOrder[0]!)
  await emit('listening')
  await emit('partial', 'plan')
  expect(ui.getByDisplayValue('Compare plan')).toBeTruthy()
  await emit('partial', 'plans for today')
  expect(ui.getByDisplayValue('Compare plans for today')).toBeTruthy()
  expect(getDraft('new')).toBe('Compare')
  expect(ui.queryByLabelText('Send')).toBeNull()
  await fireEvent.press(ui.getByLabelText('Finish dictation'))
  expect(bridge.stopDictation).toHaveBeenCalledWith(id, false)
  expect(getDraft('new')).toBe('Compare')
  await emit('done', 'plans for tomorrow.')
  expect(remove).toHaveBeenCalledTimes(1)
  expect(getDraft('new')).toBe('Compare plans for tomorrow.')
  expect(ui.getByDisplayValue('Compare plans for tomorrow.')).toBeTruthy()
  expect(onSend).not.toHaveBeenCalled()
  await fireEvent.changeText(ui.getByLabelText('Message'), 'Compare plans for Monday.')
  await fireEvent.press(ui.getByLabelText('Send'))
  expect(onSend).toHaveBeenCalledTimes(1)
  expect(onSend).toHaveBeenCalledWith('Compare plans for Monday.', [])
})

it('keeps the latest partial through finishing, even with an empty final callback, and commits once', async () => {
  const { result, emit, commit } = await begin('Notes:\n')
  await emit('partial', 'first phrase')
  await act(async () => { result.current.stop(false) })
  await emit('partial', ' updated phrase ')
  expect(result.current.phase).toBe('finishing')
  expect(commit).not.toHaveBeenCalled()
  await emit('done')
  await emit('done', 'late duplicate')
  expect(result.current.active).toBe(false)
  expect(commit).toHaveBeenCalledTimes(1)
  expect(commit).toHaveBeenCalledWith('Notes:\nupdated phrase')
})

it('cancels without committing and ignores late callbacks from the previous microphone session', async () => {
  const { result, emit, id, commit, remove } = await begin()
  await emit('partial', 'discard this')
  await act(async () => { result.current.stop(true) })
  expect(bridge.stopDictation).toHaveBeenCalledWith(id, true)
  expect(result.current.active).toBe(false)
  expect(remove).toHaveBeenCalledTimes(1)
  await act(() => result.current.start())
  const next = session(1)
  await emit('done', 'old result')
  await next.emit('done', 'wrong session', id)
  expect(commit).not.toHaveBeenCalled()
  expect(result.current.preview).toBe('Typed text')
  await next.emit('done', 'new result')
  expect(commit).toHaveBeenCalledTimes(1)
  expect(commit).toHaveBeenCalledWith('Typed text new result')
})

it('drops the microphone session when leaving a chat, including any queued native callbacks', async () => {
  const { result, rerender, emit, id, commit, remove } = await begin()
  await emit('partial', 'private draft')
  await rerender('next-chat')
  expect(remove).toHaveBeenCalledTimes(1)
  expect(bridge.stopDictation).toHaveBeenCalledWith(id, true)
  await emit('done', 'old draft')
  expect(result.current.active).toBe(false)
  expect(commit).not.toHaveBeenCalled()
})

it('keeps the draft unchanged on permission denial and offers Settings without opening it automatically', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined)
  const { emit, commit, result, remove } = await begin()
  await emit('denied')
  expect(result.current.active).toBe(false)
  expect(remove).toHaveBeenCalledTimes(1)
  expect(commit).not.toHaveBeenCalled()
  expect(alert).toHaveBeenCalledWith('Allow dictation', expect.stringMatching(/Microphone and Speech Recognition/), expect.any(Array))
  expect(settings).not.toHaveBeenCalled()
  alert.mock.calls[0]![2]!.find((button) => button.text === 'Open Settings')!.onPress?.()
  expect(settings).toHaveBeenCalledTimes(1)
})
