import { useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, View } from 'react-native'
import { WebView } from 'react-native-webview'
import { EmptyState } from '@/components/states'
import { AppText } from '@/components/text'
import { logDiagnostic } from '@/lib/diagnostics'
import { useTheme } from '@/theme'
import { chartRows, parseChart, type Chart } from './chart'
import { renderChart } from './chart-page'

/** A native, virtualized data view remains available if the WebView process stops. */
function DataTable({ chart }: { chart: Chart }) {
  const { c } = useTheme()
  const rows = useMemo(() => chartRows(chart), [chart])
  return (
    <FlatList
      data={rows}
      keyExtractor={(_, index) => String(index)}
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
      contentInsetAdjustmentBehavior="automatic"
      ListHeaderComponent={
        <View style={{ gap: 6, paddingBottom: 14 }}>
          <AppText variant="heading" accessibilityRole="header">{chart.title || 'Chart data'}</AppText>
          <AppText variant="callout" color="muted">The chart preview is unavailable. All values are listed below.</AppText>
          <AppText variant="label">{chart.xLabel} · {chart.yLabel}</AppText>
        </View>
      }
      renderItem={({ item }) => (
        <View accessible accessibilityLabel={`${item.series}, ${chart.xLabel} ${item.x}, ${chart.yLabel} ${item.y}`}
          style={{ flexDirection: 'row', paddingVertical: 12, borderTopWidth: 1, borderColor: c.border, gap: 12 }}>
          <View style={{ flex: 1 }}>
            <AppText>{item.x}</AppText>
            <AppText variant="caption" color="muted">{item.series}</AppText>
          </View>
          <AppText weight="600" style={{ flexShrink: 1, fontVariant: ['tabular-nums'] }}>{item.y}</AppText>
        </View>
      )}
    />
  )
}

export function ChartView({ config }: { config: string }) {
  const { c, dark } = useTheme()
  const parsed = useMemo(() => parseChart(config), [config])
  const source = useMemo(() => {
    if (!parsed.ok) return null
    try {
      return { html: renderChart(parsed.chart, { bg: c.bg, text: c.text, dark }), baseUrl: 'about:blank' }
    } catch {
      return null
    }
  }, [parsed, c.bg, c.text, dark])
  const [failed, setFailed] = useState(false)
  const opened = useRef(false)
  const reported = useRef(false)
  useEffect(() => {
    if (!opened.current) {
      opened.current = true
      logDiagnostic('chart_open')
    }
    if (!reported.current && (failed || !source)) {
      reported.current = true
      logDiagnostic(parsed.ok ? 'chart_render_failed' : 'chart_invalid')
    }
  }, [failed, source, parsed.ok])

  if (!parsed.ok) return <EmptyState icon="chart.bar" title="Chart unavailable" text={parsed.message} />
  if (failed || !source) return <DataTable chart={parsed.chart} />
  const showTable = () => setFailed(true)
  return (
    <WebView
      style={{ flex: 1, backgroundColor: c.bg }}
      source={source}
      javaScriptEnabled={false}
      domStorageEnabled={false}
      dataDetectorTypes="none"
      allowFileAccess={false}
      allowsLinkPreview={false}
      setSupportMultipleWindows={false}
      // Inline documents use the wildcard so every navigation reaches this deny-by-default handler.
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={(req) => req.url === 'about:blank'}
      onError={showTable}
      onHttpError={showTable}
      onContentProcessDidTerminate={showTable}
      onRenderProcessGone={showTable}
    />
  )
}
