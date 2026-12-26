import { fireEvent, render } from '@testing-library/react-native'
import { router } from 'expo-router'
import DeviceActionSheet from '@/app/device-action/[id]'
import { useDeviceActions } from '../store'

jest.mock('expo-router', () => ({
  router: { canGoBack: jest.fn(), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({ id: 'handled' }),
  useNavigation: () => ({ isFocused: () => true }),
}))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }))
jest.mock('@/state/connection', () => ({ getClient: jest.fn() }))
jest.mock('@/components/icon', () => ({ Icon: () => null }))
jest.mock('@/components/toast', () => ({ toast: jest.fn() }))
jest.mock('../executor', () => ({}))

beforeEach(() => {
  jest.clearAllMocks()
  useDeviceActions.getState().receive([{ id: 'handled', kind: 'copy', title: 'Copy text', params: {}, createdAt: 1, status: 'done' }])
})

it.each([true, false])('closes safely when a previous screen exists = %s', async (canGoBack) => {
  jest.mocked(router.canGoBack).mockReturnValue(canGoBack)
  const ui = await render(<DeviceActionSheet />)
  await fireEvent.press(ui.getByLabelText('Close'))
  expect(router.back).toHaveBeenCalledTimes(canGoBack ? 1 : 0)
  if (canGoBack) expect(router.replace).not.toHaveBeenCalled()
  else expect(router.replace).toHaveBeenCalledWith('/')
})
