import { fireEvent, render } from '@testing-library/react-native'
import { router } from 'expo-router'
import { EmptyChat } from '../components/empty-chat'

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }))
jest.mock('@/components/icon', () => ({ Icon: () => null }))

it('opens source search even without research capability and never submits a chat', async () => {
  const attach = jest.fn()
  const ui = await render(<EmptyChat incognito bottomInset={150} onAttach={attach} />)
  expect(ui.getByText('Memory off')).toBeTruthy()
  await ui.rerender(<EmptyChat incognito keyboardVisible bottomInset={150} onAttach={attach} />)
  await fireEvent.press(ui.getByRole('button', { name: 'Search sources' }))
  expect(router.push).toHaveBeenCalledTimes(1)
  expect(router.push).toHaveBeenCalledWith('/sources')
  expect(attach).not.toHaveBeenCalled()
  expect(ui.queryByRole('button', { name: 'Research' })).toBeNull()
})
