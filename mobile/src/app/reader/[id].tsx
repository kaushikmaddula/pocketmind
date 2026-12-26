import { useQuery } from '@tanstack/react-query'
import { Stack, useLocalSearchParams } from 'expo-router'
import { useDeferredValue, useMemo, useState } from 'react'
import { FlatList, View } from 'react-native'
import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { hostOf } from '@/features/chat/components/sources'
import { matchingParagraphs, paragraphs } from '@/features/library/reader'
import { openLink } from '@/features/markdown/markdown'
import { useClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

/** Open the saved copy. The original website is contacted only when the owner taps Open original. */
export default function LibraryReader() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { c } = useTheme()
  const client = useClient()
  const [filter, setFilter] = useState('')
  const query = useDeferredValue(filter)
  const doc = useQuery({
    queryKey: ['reader', id],
    queryFn: ({ signal }) => client.libraryItem(id, signal),
    gcTime: 0,
    refetchInterval: (q) => q.state.data?.item.status === 'processing' ? 3000 : false,
  })
  const item = doc.data?.item
  const parts = useMemo(() => paragraphs(doc.data?.text ?? ''), [doc.data?.text])
  const matches = useMemo(() => matchingParagraphs(parts, query), [parts, query])
  const source = item?.source && /^https?:\/\//i.test(item.source) ? item.source : undefined
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: 'Saved copy', headerBackButtonDisplayMode: 'minimal' }} />
      {!item ? (
        doc.error ? <ErrorState error={doc.error} onRetry={() => void doc.refetch()} /> : <LoadingState label="Opening saved copy" />
      ) : (
        <FlatList
          data={matches}
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 20, paddingBottom: 48, gap: 18 }}
          ListHeaderComponent={
            <View style={{ gap: 16 }}>
              <AppText variant="title" accessibilityRole="header" selectable>{item.title}</AppText>
              <AppText variant="caption" color="muted">Saved {new Date(item.createdAt).toLocaleDateString()}{source ? ' · ' + hostOf(source) : ''}</AppText>
              {source ? <Button label="Open original" variant="secondary" icon="safari" onPress={() => void openLink(source)} /> : null}
              {item.summary && item.summary !== doc.data?.text && !query.trim() ? (
                <View style={{ gap: 8, backgroundColor: c.surface, borderRadius: radius.lg, padding: 16 }}>
                  <AppText variant="label" color="muted">Summary</AppText>
                  <AppText selectable>{item.summary}</AppText>
                </View>
              ) : null}
              {parts.length > 0 ? (
                <TextField accessibilityLabel="Search saved text" placeholder="Find in saved text" autoCapitalize="none" autoCorrect={false} clearButtonMode="while-editing" value={filter} onChangeText={setFilter} leading={<Icon name="magnifyingglass" color={c.muted} />} />
              ) : null}
              {query.trim() ? <AppText variant="caption" color="muted" accessibilityLiveRegion="polite">{matches.length} matching {matches.length === 1 ? 'paragraph' : 'paragraphs'}</AppText> : null}
            </View>
          }
          renderItem={({ item: part }) => <AppText selectable style={{ fontSize: 17, lineHeight: 27 }}>{part}</AppText>}
          ListEmptyComponent={item.status === 'processing' && !doc.error ? <LoadingState label="Processing this item" />
            : doc.error ? <ErrorState error={doc.error} onRetry={() => void doc.refetch()} />
            : <AppText color={item.status === 'error' ? 'danger' : 'muted'}>{item.error ?? (query.trim() ? 'Try another word or clear the search.' : 'No saved text is available for this item.')}</AppText>}
        />
      )}
    </View>
  )
}
