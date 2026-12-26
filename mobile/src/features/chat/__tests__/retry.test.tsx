import type { Message } from '@shared/protocol'
import { fireEvent, render } from '@testing-library/react-native'
import { AssistantMessage } from '../components/assistant-message'
import type { MessageActions } from '../message-actions'

jest.mock('expo-router', () => ({ router: {} }))
jest.mock('@/components/icon', () => ({ Icon: () => null }))
jest.mock('@/components/motion', () => ({ WaitingDot: () => null }))
jest.mock('react-native-reanimated', () => ({
  __esModule: true, default: { View: jest.requireActual('react-native').View }, FadeIn: { duration: () => undefined },
}))
jest.mock('@/features/markdown/markdown', () => ({
  Markdown: ({ text }: { text: string }) => {
    const Text = jest.requireActual('react-native').Text
    return <Text>{text}</Text>
  },
}))
jest.mock('@/features/models/picker-bridge', () => ({ shortModelName: () => 'DeepSeek Flash' }))
jest.mock('../message-extras', () => ({ useExtras: () => ({ approvals: [], deviceActions: [] }) }))
jest.mock('../read-aloud', () => ({ useReading: () => false }))
jest.mock('../components/action-cards', () => ({}))
jest.mock('../components/attachments-view', () => ({ GeneratedImages: () => null }))
jest.mock('../components/sources', () => ({ Sources: () => null }))
jest.mock('../components/steps-trace', () => ({ StepsTrace: () => null }))
jest.mock('../components/thinking-block', () => ({}))

const message: Message = {
  id: 'answer', parentId: 'question', conversationId: 'same', role: 'assistant', status: 'complete', createdAt: 0,
  text: '**Report incomplete.** Exa found 14 sources, but DeepSeek couldn’t finish the answer.',
  steps: [{ id: 'writer', kind: 'agent', title: 'Writing the cited answer', name: 'writer', status: 'error', startedAt: 0 }],
}
const setup = () => ({
  actions: { regenerate: jest.fn() } as unknown as MessageActions, modelNames: new Map<string, string>(),
  message, streaming: false, canRegenerate: true,
})

it('offers an explicit retry even for the legacy report saved as complete', async () => {
  const props = setup()
  const ui = await render(<AssistantMessage {...props} />)
  expect(ui.queryByText(/Report incomplete/)).toBeNull()
  expect(ui.getByText(/Sources saved/)).toBeTruthy()
  await fireEvent.press(ui.getByRole('button', { name: 'Retry research' }))
  expect(props.actions.regenerate).toHaveBeenCalledWith(message)
})

it('exposes one retry for a failed turn and hides it on old or in-progress turns', async () => {
  const props = { ...setup(), message: { ...message, steps: [], status: 'error' as const, text: '' } }
  const ui = await render(<AssistantMessage {...props} />)
  await fireEvent.press(ui.getByRole('button', { name: 'Retry' }))
  expect(props.actions.regenerate).toHaveBeenCalledTimes(1)
  await ui.rerender(<AssistantMessage {...props} canRegenerate={false} />)
  expect(ui.queryByLabelText('Retry')).toBeNull()
  await ui.rerender(<AssistantMessage {...props} streaming />)
  expect(ui.queryByLabelText('Retry')).toBeNull()
})
