import { fireEvent, render } from '@testing-library/react-native'
import { logDiagnostic } from '@/lib/diagnostics'
import { ChartView } from '../chart-view'

jest.mock('@/lib/diagnostics', () => ({ logDiagnostic: jest.fn() }))
jest.mock('@/components/icon', () => ({ Icon: () => null }))
jest.mock('react-native-webview', () => {
  const { View } = jest.requireActual('react-native')
  return { WebView: (props: object) => <View testID="chart-web" {...props} /> }
})

const config = JSON.stringify({ type: 'bar', title: 'Monthly', series: [{ name: 'Sales', data: [{ x: 'Jan', y: 120 }] }] })
beforeEach(() => jest.clearAllMocks())

it('opens charts with scripts and navigation disabled, without logging the artifact', async () => {
  const ui = await render(<ChartView config={config} />)
  const viewer = ui.getByTestId('chart-web')
  expect(viewer.props.javaScriptEnabled).toBe(false)
  expect(viewer.props.allowFileAccess).toBe(false)
  expect(viewer.props.onShouldStartLoadWithRequest({ url: 'https://bad.example' })).toBe(false)
  expect(viewer.props.onShouldStartLoadWithRequest({ url: 'about:blank' })).toBe(true)
  await ui.rerender(<ChartView config={config} />)
  expect(jest.mocked(logDiagnostic).mock.calls).toEqual([['chart_open']])
})

it('reports invalid data once and keeps it out of the WebView', async () => {
  const ui = await render(<ChartView config="invalid chart" />)
  expect(ui.queryByTestId('chart-web')).toBeNull()
  expect(ui.getByText('Chart unavailable')).toBeTruthy()
  expect(jest.mocked(logDiagnostic).mock.calls).toEqual([['chart_open'], ['chart_invalid']])
})

it.each(['error', 'contentProcessDidTerminate', 'renderProcessGone'])('falls back to native rows after %s', async (event) => {
  const ui = await render(<ChartView config={config} />)
  await fireEvent(ui.getByTestId('chart-web'), event)
  expect(ui.queryByTestId('chart-web')).toBeNull()
  expect(ui.getByLabelText('Sales, Category Jan, Value 120')).toBeTruthy()
  expect(jest.mocked(logDiagnostic).mock.calls).toEqual([['chart_open'], ['chart_render_failed']])
})
