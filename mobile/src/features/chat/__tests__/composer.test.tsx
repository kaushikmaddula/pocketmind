import { fireEvent, render } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { Composer, type ComposerProps } from '../components/composer'
import { setDraft, useComposer } from '../composer-store'

jest.mock('@/state/connection', () => ({ useConnection: () => ({ features: ['research', 'web_search'] }) }))
jest.mock('@/components/icon', () => ({ Icon: () => null }))
jest.mock('@/components/brain-image', () => ({ BrainImage: () => null }))
jest.mock('@/components/toast', () => ({ toast: jest.fn() }))
jest.mock('../attachments', () => ({ formatBytes: (x: number) => String(x), takePhoto: jest.fn() }))

const props = (): ComposerProps => ({ convKey: 'new', busy: false, online: true, onSend: jest.fn(), onStop: jest.fn() })

afterEach(() => {
  jest.restoreAllMocks()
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
