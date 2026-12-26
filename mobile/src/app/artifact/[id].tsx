import type { Artifact } from '@shared/protocol'
import * as Clipboard from 'expo-clipboard'
import { Stack, useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useMemo } from 'react'
import { ScrollView, Share, View } from 'react-native'
import { WebView } from 'react-native-webview'
import { useConversation } from '@/api/queries'
import { BrainImage } from '@/components/brain-image'
import { IconButton } from '@/components/button'
import { EmptyState } from '@/components/states'
import { toast } from '@/components/toast'
import { ChartView } from '@/features/artifacts/chart-view'
import { csvToMarkdown, mermaidPage, prettyJson, svgPage } from '@/features/artifacts/render'
import { useViewer } from '@/features/chat/viewer-store'
import { CodeBlock } from '@/features/markdown/code-block'
import { Markdown } from '@/features/markdown/markdown'
import { useTheme } from '@/theme'

/** Full-screen artifact: live HTML, diagrams and charts in a sandboxed WebView; code/JSON/CSV/Markdown natively. */
export default function ArtifactScreen() {
  const { c, dark } = useTheme()
  const { id, conversationId } = useLocalSearchParams<{ id: string; conversationId?: string }>()
  const handed = useViewer((s) => (id ? s.artifacts[id] : undefined))
  const { data } = useConversation(handed ? undefined : conversationId)
  const artifact: Artifact | undefined = handed ?? data?.messages.flatMap((m) => m.artifacts ?? []).find((a) => a.id === id)
  const colors = { bg: c.bg, text: c.text, dark }

  const html = useMemo(() => {
    if (!artifact?.content) return null
    switch (artifact.kind) {
      case 'html':
        return artifact.content
      case 'mermaid':
        return mermaidPage(artifact.content, colors)
      case 'svg':
        return svgPage(artifact.content, colors)
      default:
        return null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifact?.content, artifact?.kind, dark])

  const header = (
    <Stack.Screen
      options={{
        title: artifact?.title ?? 'Artifact',
        headerRight: artifact?.content
          ? () => (
              <View style={{ flexDirection: 'row' }}>
                <IconButton
                  label="Copy"
                  icon="doc.on.doc"
                  onPress={() => {
                    void Clipboard.setStringAsync(artifact.content ?? '')
                    toast('Copied')
                  }}
                />
                <IconButton label="Share" icon="square.and.arrow.up" onPress={() => void Share.share({ message: artifact.content ?? '', title: artifact.title })} />
              </View>
            )
          : undefined,
      }}
    />
  )

  if (!artifact) {
    return (
      <>
        {header}
        <EmptyState icon="doc.questionmark" title="Artifact not available" text="Open it again from the chat it was made in." />
      </>
    )
  }

  if (artifact.kind === 'chart') {
    return (
      <>
        {header}
        <ChartView key={`${artifact.id}:${artifact.version}`} config={artifact.content ?? ''} />
      </>
    )
  }

  if (html !== null) {
    return (
      <>
        {header}
        <WebView
          style={{ flex: 1, backgroundColor: c.bg }}
          originWhitelist={['about:*', 'data:*']}
          source={{ html, baseUrl: 'about:blank' }}
          javaScriptEnabled
          domStorageEnabled={false}
          allowsInlineMediaPlayback
          setSupportMultipleWindows={false}
          // links inside an artifact open in the in-app browser, never inside the sandbox
          onShouldStartLoadWithRequest={(req) => {
            if (req.url === 'about:blank' || req.url.startsWith('data:') || req.navigationType === 'other') return true
            if (/^https?:/i.test(req.url)) void WebBrowser.openBrowserAsync(req.url)
            return false
          }}
          accessibilityLabel={`${artifact.title}, interactive ${artifact.kind}`}
        />
      </>
    )
  }

  return (
    <>
      {header}
      <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 48 }} contentInsetAdjustmentBehavior="automatic">
        {artifact.kind === 'image' && artifact.url ? (
          <BrainImage url={artifact.url} contentFit="contain" style={{ width: '100%', aspectRatio: 1 }} accessibilityLabel={artifact.title} />
        ) : artifact.kind === 'markdown' ? (
          <Markdown text={artifact.content ?? ''} />
        ) : artifact.kind === 'csv' ? (
          <Markdown text={csvToMarkdown(artifact.content ?? '')} />
        ) : (
          <CodeBlock code={artifact.kind === 'json' ? prettyJson(artifact.content ?? '') : (artifact.content ?? '')} language={artifact.kind === 'json' ? 'json' : artifact.language} />
        )}
      </ScrollView>
    </>
  )
}
