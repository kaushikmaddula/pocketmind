import { render } from '@testing-library/react-native'
import { StepsTrace } from '../components/steps-trace'

jest.mock('@/components/icon', () => ({ Icon: () => null }))
jest.mock('@/components/motion', () => ({ Pulse: ({ children }: { children: React.ReactNode }) => children }))
jest.mock('@/features/models/picker-bridge', () => ({ shortModelName: () => 'DeepSeek Flash' }))

it('says what is happening before the first step, between steps and during one', async () => {
  const route = { id: 'r', kind: 'route' as const, title: 'DeepSeek Flash', status: 'running' as const, startedAt: 0 }
  const search = { id: 's', kind: 'tool' as const, title: 'Searching with Exa', status: 'running' as const, startedAt: 1 }
  const ui = await render(<StepsTrace steps={[]} running idleLabel="Thinking" />)
  expect(ui.getByLabelText('Working: Thinking')).toBeTruthy()
  await ui.rerender(<StepsTrace steps={[route]} running idleLabel="Writing" />)
  expect(ui.getByLabelText('Working: Writing')).toBeTruthy()
  await ui.rerender(<StepsTrace steps={[route, search]} running idleLabel="Thinking" />)
  expect(ui.getByLabelText('Working: Searching with Exa')).toBeTruthy()
})
