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
  const [filters, setFilters] = useState(false)
  const [site, setSite] = useState('')
  const [range, setRange] = useState<Range>('any')
  const [result, setResult] = useState<{ query: string; results: SourceHit[] }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<Record<string, 'saving' | 'saved'>>({})
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort(); request.current = null }, [])
  const reset = () => { setResult(undefined); setError('') }
  const search = async (submitted = text) => {
    const query = submitted.trim()
    if (!query || request.current) return
    Keyboard.dismiss()
    const trimmed = site.trim()
    let domain: string | undefined
    if (trimmed) {
      try {
        const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : 'https://' + trimmed)
        if (!url.hostname.includes('.') || url.username || url.password) throw new Error()
        domain = url.hostname
        setSite(domain)
      } catch {
        setError('Enter a public domain such as apple.com.')
        setFilters(true)
        return
      }
    }
    const job = new AbortController()
    request.current = job
    setBusy(true)
    setError('')
    setResult(undefined)
    try {
      const response = await client.sources({ query, recency: range, site: domain }, job.signal)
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
      <View style={{ gap: 12 }}>
        <TextField autoFocus clearButtonMode="while-editing" autoCorrect={false} autoCapitalize="none" placeholder="Search the web" accessibilityLabel="Public query" defaultValue="" onChangeText={v => { setText(v); reset() }} editable={!busy} maxLength={1000} returnKeyType="search" onSubmitEditing={e => void search(e.nativeEvent.text)} leading={<Icon name="magnifyingglass" color={c.muted} />} />
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: filters }} onPress={() => { Keyboard.dismiss(); setFilters(v => !v) }} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Icon name="slider.horizontal.3" size={18} color={c.accent} />
          <AppText variant="callout" weight="500" numberOfLines={1} style={{ flex: 1 }}>{[site.trim(), ranges.find(r => r.value === range)?.label ?? 'All time'].filter(Boolean).join(' · ')}</AppText>
          <AppText variant="callout" color="accent">{filters ? 'Hide filters' : 'Filters'}</AppText>
          <Icon name={filters ? 'chevron.up' : 'chevron.down'} size={12} color={c.accent} />
        </Pressable>
        {filters ? <>
        <TextField placeholder="Limit to a site (optional)" accessibilityLabel="Website domain" autoCapitalize="none" autoCorrect={false} keyboardType="url" value={site} editable={!busy} onChangeText={v => { setSite(v); reset() }} maxLength={200} returnKeyType="search" onSubmitEditing={() => void search()} />
        <Segmented label="Date published" options={ranges} value={range} onChange={(value) => { if (!busy) { setRange(value); reset() } }} />
        </> : null}
        <Button block icon={busy ? 'xmark' : 'magnifyingglass'} label={busy ? 'Cancel search' : 'Find sources'} disabled={!busy && !text.trim()} onPress={() => {
          if (!busy) return void search()
          request.current?.abort()
          request.current = null
          setBusy(false)
        }} />
        <AppText variant="caption" color="muted">{busy ? 'Searching Exa…' : 'Your query and filters go to Exa. This search uses credits and stays out of chats.'}</AppText>
        {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
      </View>
      {result ? <View style={{ gap: 14 }}>
        <AppText variant="heading" accessibilityRole="header" accessibilityLiveRegion="polite">{result.results.length ? 'Sources for “' + result.query + '”' : 'No matches. Try a wider date range or remove the site filter.'}</AppText>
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
