import { fireEvent, render, waitFor } from '@testing-library/react-native'
import TaskScreen from '@/app/tasks/[id]'
import TasksScreen from '@/app/tasks'

const mockClient = { taskEvents: jest.fn() }
const mockCache = { invalidateQueries: jest.fn() }
const mockTask = { id: 't', title: 'Check a source', prompt: 'Question', kind: 'research', status: 'running', steps: [], createdAt: 1, costUsd: 0 }
let mockFeatures: string[] = []

jest.mock('expo-router', () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => ({ id: 't' }) }))
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => mockCache,
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({ data: queryKey.length > 1 ? mockTask : [], isRefetching: false }),
}))
jest.mock('@/api/queries', () => ({ queryKeys: { tasks: ['tasks'], task: (id: string) => ['tasks', id] } }))
jest.mock('@/state/connection', () => ({
  getClient: () => mockClient,
  useConnection: (select: (s: unknown) => unknown) => select({ me: { features: mockFeatures } }),
}))
jest.mock('@/native/extensionAccess', () => ({ ACCESS_KEY: 'extensions' }))
jest.mock('@/native/liveActivity', () => ({ syncResearchActivity: jest.fn() }))
jest.mock('@/components/icon', () => ({ Icon: () => null }))
jest.mock('@/components/toast', () => ({ toast: jest.fn() }))
jest.mock('@/features/chat/components/action-cards', () => ({ ApprovalCard: () => null }))
jest.mock('@/features/chat/components/attachments-view', () => ({ ArtifactCard: () => null }))
jest.mock('@/features/chat/components/sources', () => ({ Sources: () => null }))
jest.mock('@/features/chat/components/steps-trace', () => ({ StepsTrace: () => null }))
jest.mock('@/features/markdown/markdown', () => ({ Markdown: () => null }))

it('offers background research only on a connected Brain with research enabled', async () => {
  mockFeatures = []
  const ui = await render(<TasksScreen />)
  expect(ui.queryByLabelText('New research task')).toBeNull()
  expect(ui.getByText(/does not have Exa research enabled/)).toBeTruthy()
  mockFeatures = ['research']
  await ui.rerender(<TasksScreen />)
  expect(ui.getByLabelText('New research task')).toBeTruthy()
})

it('reopens a broken task stream from its last received event on Retry', async () => {
  mockClient.taskEvents.mockImplementation(async function* () {
    yield { seq: 7, event: { type: 'text', delta: 'First part' } }
    throw new Error('Interrupted')
  })
  const ui = await render(<TaskScreen />)
  const retry = await ui.findByLabelText('Retry')
  expect(mockClient.taskEvents).toHaveBeenCalledTimes(1)
  await fireEvent.press(retry)
  await waitFor(() => expect(mockClient.taskEvents).toHaveBeenCalledTimes(2))
  expect(mockClient.taskEvents.mock.calls[1]?.slice(0, 2)).toEqual(['t', 7])
})
