import { act, fireEvent, render } from '@testing-library/react-native'
import { router } from 'expo-router'
import { showMenu } from '@/components/menu'
import { Alert } from 'react-native'
import { Composer, type ComposerProps } from '../components/composer'
import { setDraft, useComposer } from '../composer-store'

const mockPatch = jest.fn()
const mockVoiceToggle = jest.fn()
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }))
jest.mock('@/api/queries', () => ({
  useAssistants: () => ({ data: [{ id: 'a1', name: 'Editor' }] }),
  usePatchConversation: () => mockPatch,
}))
jest.mock('@/components/menu', () => ({ showMenu: jest.fn() }))
jest.mock('../live-voice', () => ({
  useLiveVoice: Object.assign(() => false, { getState: () => ({ toggle: mockVoiceToggle }) }),
}))
jest.mock('@/state/connection', () => ({ useConnection: () => ({ features: ['research', 'web_search'] }) }))
jest.mock('@/components/icon', () => ({ Icon: () => null }))
jest.mock('@/components/brain-image', () => ({ BrainImage: () => null }))
jest.mock('@/components/toast', () => ({ toast: jest.fn() }))
jest.mock('../attachments', () => ({ formatBytes: (x: number) => String(x), takePhoto: jest.fn() }))

const props = (): ComposerProps => ({ convKey: 'new', busy: false, online: true, onSend: jest.fn(), onStop: jest.fn() })

afterEach(() => {
  jest.restoreAllMocks()
  jest.clearAllMocks()
  useComposer.setState({ options: {} })
  setDraft('new', '')
})

it('reviews a shared file and research question without sending, including after lock and unlock', async () => {
  const base = props()
  const file = { uri: 'file:///note.txt', name: 'note.txt', mime: 'text/plain', size: 20 }
  const draft = { text: 'Compare sources', files: [file], research: true }
  const ui = await render(<Composer {...base} initialDraft={draft} />)
  expect(ui.getByDisplayValue(draft.text)).toBeTruthy()
  expect(ui.getByText(file.name)).toBeTruthy()
  expect(useComposer.getState().get('new').research).toBe(true)
  await fireEvent.changeText(ui.getByLabelText('Message'), 'Edited question')
  await ui.rerender(<Composer {...base} />)
  await ui.rerender(<Composer {...base} initialDraft={{ ...draft, files: [{ ...file }] }} />)
  expect(ui.getByDisplayValue('Edited question')).toBeTruthy()
  expect(ui.getAllByText(file.name)).toHaveLength(1)
  expect(base.onSend).not.toHaveBeenCalled()
  await fireEvent.press(ui.getByLabelText('Send'))
  expect(base.onSend).toHaveBeenCalledWith('Edited question', [file])
})

it('only prompts for camera access in a new chat', async () => {
  const ask = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const base = props()
  const draft = { text: '', files: [], camera: true }
  const ui = await render(<Composer {...base} convKey="chat" initialDraft={draft} />)
  expect(ask).not.toHaveBeenCalled()
  await ui.rerender(<Composer {...base} initialDraft={draft} />)
  expect(ask).toHaveBeenCalledTimes(1)
  expect(base.onSend).not.toHaveBeenCalled()
})

it('retains a typed draft while a previous send is queued', async () => {
  const base = props()
  const ui = await render(<Composer {...base} blocked="Queued" />)
  await fireEvent.changeText(ui.getByLabelText('Message'), 'Draft')
  await fireEvent.press(ui.getByLabelText('Send'))
  expect(base.onSend).not.toHaveBeenCalled()
  expect(ui.getByDisplayValue('Draft')).toBeTruthy()
})

it('discloses Exa and toggles browsing without sending or changing the question', async () => {
  const base = props()
  const ui = await render(<Composer {...base} />)
  await fireEvent.changeText(ui.getByLabelText('Message'), 'A draft')
  expect(ui.getByText('Search terms go to Exa')).toBeTruthy()
  await fireEvent.press(ui.getByRole('switch', { name: 'Exa web search' }))
  expect(ui.getByText('Exa off')).toBeTruthy()
  expect(useComposer.getState().get('new').webSearch).toBe('off')
  expect(ui.getByDisplayValue('A draft')).toBeTruthy()
  expect(base.onSend).not.toHaveBeenCalled()
})

it('respects saved opt-out and drops unsupported audio from a shared draft', async () => {
  const base = props()
  const draft = { text: '', files: [{ name: 'voice.m4a', mime: 'audio/mp4', size: 50, uri: 'file:///voice.m4a' }] }
  const ui = await render(<Composer {...base} searchDefault="off" initialDraft={draft} />)
  expect(ui.getByText('Exa off')).toBeTruthy()
  expect(ui.queryByText('voice.m4a')).toBeNull()
  await fireEvent.press(ui.getByLabelText('Send'))
  expect(base.onSend).not.toHaveBeenCalled()
})

it('opens, filters and closes commands without losing the existing draft or attachments', async () => {
  const base = props()
  const file = { uri: 'file:///note.txt', name: 'note.txt', mime: 'text/plain', size: 20 }
  const ui = await render(<Composer {...base} initialDraft={{ text: 'My draft', files: [file] }} />)
  await fireEvent.press(ui.getByLabelText('Slash commands'))
  expect(ui.getByLabelText('/briefing')).toBeTruthy()
  expect(ui.getByLabelText('/schedules')).toBeTruthy()
  expect(ui.getByLabelText('/approvals')).toBeTruthy()
  expect(ui.getByLabelText('/tasks')).toBeTruthy()
  expect(ui.getByLabelText('/assistants')).toBeTruthy()
  await fireEvent.changeText(ui.getByLabelText('Message'), 'My draft\n/sch')
  expect(ui.getByLabelText('/schedules')).toBeTruthy()
  expect(ui.queryByLabelText('/tasks')).toBeNull()
  await fireEvent.press(ui.getByLabelText('Close commands'))
  expect(ui.getByDisplayValue('My draft')).toBeTruthy()
  expect(ui.getByText(file.name)).toBeTruthy()
  await fireEvent.press(ui.getByLabelText('Slash commands'))
  await fireEvent.press(ui.getByLabelText('/approvals'))
  expect(router.push).toHaveBeenCalledWith('/approvals')
  expect(ui.getByDisplayValue('My draft')).toBeTruthy()
  expect(ui.getByText(file.name)).toBeTruthy()
  expect(base.onSend).not.toHaveBeenCalled()
})

it('runs exact commands via the keyboard and the action button without submitting any chat', async () => {
  const base = props()
  const ui = await render(<Composer {...base} online={false} />)
  const field = ui.getByLabelText('Message')
  await fireEvent.changeText(field, '/Research this question')
  await fireEvent(field, 'submitEditing', { nativeEvent: { text: '/Research this question' } })
  expect(useComposer.getState().get('new').research).toBe(true)
  expect(ui.getByDisplayValue('this question')).toBeTruthy()
  await fireEvent.changeText(field, '/tasks')
  await fireEvent.press(ui.getByLabelText('Run /tasks'))
  expect(router.push).toHaveBeenCalledWith('/tasks')
  await fireEvent.changeText(field, '/nonexistent')
  expect(ui.getByText('No matching commands')).toBeTruthy()
  expect(ui.queryByLabelText('Queue message')).toBeNull()
  await fireEvent.press(ui.getByLabelText('Use as text'))
  expect(ui.getByLabelText('Queue message')).toBeTruthy()
  expect(base.onSend).not.toHaveBeenCalled()
})

it('activates an existing agent in a saved chat and offers the assistant editor', async () => {
  const base = props()
  const ui = await render(<Composer {...base} convKey="chat" />)
  const open = async () => {
    await fireEvent.changeText(ui.getByLabelText('Message'), '/agent')
    await fireEvent.press(ui.getByLabelText('/agent'))
    return jest.mocked(showMenu).mock.calls.at(-1)![0]
  }
  const menu = await open()
  await act(async () => { menu.find((a) => a.label === 'Editor')!.onPress() })
  expect(mockPatch).toHaveBeenCalledWith('chat', { assistantId: 'a1' })
  expect(useComposer.getState().get('chat').assistantId).toBe('a1')
  const updated = await open()
  await act(async () => { updated.find((a) => a.label === 'No assistant')!.onPress() })
  expect(mockPatch).toHaveBeenLastCalledWith('chat', { assistantId: '' })
  expect(useComposer.getState().get('chat').assistantId).toBeUndefined()
  const third = await open()
  third.find((a) => a.label === 'New assistant')!.onPress()
  expect(router.push).toHaveBeenCalledWith({ pathname: '/assistants/[id]', params: { id: 'new' } })
  expect(base.onSend).not.toHaveBeenCalled()
})

it('guards voice in private chats and exposes retry only with a retry action', async () => {
  const base = props()
  const retry = jest.fn()
  const ui = await render(<Composer {...base} memoryOff />)
  await fireEvent.changeText(ui.getByLabelText('Message'), '/')
  expect(ui.queryByLabelText('/voice')).toBeNull()
  expect(ui.queryByLabelText('/retry')).toBeNull()
  await ui.rerender(<Composer {...base} onRetry={retry} />)
  await fireEvent.press(ui.getByLabelText('/voice'))
  expect(mockVoiceToggle).toHaveBeenCalledTimes(1)
  await fireEvent.changeText(ui.getByLabelText('Message'), '/retry')
  await fireEvent.press(ui.getByLabelText('Run /retry'))
  expect(retry).toHaveBeenCalledTimes(1)
  expect(base.onSend).not.toHaveBeenCalled()
})
