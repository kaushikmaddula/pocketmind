import type { SourceHit, SourceQuery } from '@shared/protocol'
import { useQueryClient } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Keyboard, Pressable, Share, View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { Screen } from '@/components/screen'
import { Segmented } from '@/components/segmented'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { hostOf } from '@/features/chat/components/sources'
import { openLink } from '@/features/markdown/markdown'
import { useClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

type Range = NonNullable<SourceQuery['recency']>
const ranges: { value: Range; label: string }[] = [
  { value: 'any', label: 'All time' }, { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' },
]

export default function SourcesScreen() {
  const { c } = useTheme()
  const client = useClient()
  const cache = useQueryClient()
  const [text, setText] = useState('')
  const [site, setSite] = useState('')
  const [range, setRange] = useState<Range>('any')
  const [result, setResult] = useState<{ query: string; results: SourceHit[] }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<Record<string, 'saving' | 'saved'>>({})
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort(); request.current = null }, [])
  const search = async () => {
    const query = text.trim()
    if (!query || request.current) return
    Keyboard.dismiss()
    const job = new AbortController()
    request.current = job
    setBusy(true)
    setError('')
    setResult(undefined)
    try {
      const response = await client.sources({ query, recency: range, site: site.trim() || undefined }, job.signal)
      if (!job.signal.aborted) setResult({ query, results: response.results })
    } catch (e) {
      if (!job.signal.aborted) setError(errorCopy(e))
    } finally {
      if (request.current === job) { request.current = null; setBusy(false) }
    }
  }
  const save = async (url: string) => {
    if (saved[url]) return
    setSaved((s) => ({ ...s, [url]: 'saving' }))
    try {
      await client.addLibraryItem({ kind: 'url', url })
      setSaved((s) => ({ ...s, [url]: 'saved' }))
      void cache.invalidateQueries({ queryKey: ['library'] })
      toast('Added to Library for processing', 'success')
    } catch (e) {
      setSaved((s) => { const next = { ...s }; delete next[url]; return next })
      toast(errorCopy(e), 'error')
    }
  }
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Search with Exa' }} />
      <View style={{ gap: 14 }}>
        <TextField placeholder="What are you looking for?" accessibilityLabel="Public query" value={text} onChangeText={setText} editable={!busy} maxLength={1000} returnKeyType="search" onSubmitEditing={() => void search()} leading={<Icon name="magnifyingglass" color={c.muted} />} />
        <TextField placeholder="Limit to a site (optional)" accessibilityLabel="Website domain" autoCapitalize="none" autoCorrect={false} keyboardType="url" value={site} editable={!busy} onChangeText={setSite} maxLength={200} returnKeyType="search" onSubmitEditing={() => void search()} />
        <Segmented label="Date published" options={ranges} value={range} onChange={(value) => { if (!busy) setRange(value) }} />
        <Button block label={busy ? 'Cancel search' : 'Find sources'} disabled={!busy && !text.trim()} onPress={() => {
          if (!busy) return void search()
          request.current?.abort()
          request.current = null
          setBusy(false)
        }} />
        <AppText variant="caption" color="muted">Exa receives your public query and filters. Searches use Exa credits and stay out of chat history. Saving a page can use OpenRouter for a summary.</AppText>
        {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
      </View>
      {result ? <View style={{ gap: 14 }}>
        <AppText variant="heading" accessibilityRole="header">{result.results.length ? 'Sources for “' + result.query + '”' : 'No matches. Try a wider date range or remove the site filter.'}</AppText>
        {result.results.map((hit) => (
          <View key={hit.url} style={{ backgroundColor: c.surface, borderRadius: radius.lg, borderCurve: 'continuous', padding: 16, gap: 12 }}>
            <Pressable accessibilityRole="link" accessibilityHint="Open the original page" onPress={() => void openLink(hit.url)} style={{ gap: 7 }}>
              <AppText variant="caption" color="accent">{hostOf(hit.url)}{hit.published ? ' · ' + hit.published.slice(0, 10) : ''}</AppText>
              <AppText variant="heading">{hit.title}</AppText>
              {hit.snippet ? <AppText variant="callout" color="muted" numberOfLines={5}>{hit.snippet}</AppText> : null}
            </Pressable>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button label={saved[hit.url] === 'saved' ? 'In Library' : 'Save to Library'} disabled={!!saved[hit.url]} loading={saved[hit.url] === 'saving'} icon="bookmark" variant="secondary" onPress={() => void save(hit.url)} />
              <Button label="Share" icon="square.and.arrow.up" variant="ghost" onPress={() => void Share.share({ url: hit.url }).catch(() => toast('Could not share the link', 'error'))} />
            </View>
          </View>
        ))}
      </View> : null}
    </Screen>
  )
}
