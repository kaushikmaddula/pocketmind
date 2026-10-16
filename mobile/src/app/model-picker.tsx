import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { FlatList, Pressable, ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useModels } from '@/api/queries'
import { Button, Chip } from '@/components/button'
import { Icon } from '@/components/icon'
import { ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { FILTERS, filterModels, formatContext, formatPrice, toggleSelection, type ModelFilter } from '@/features/models/filter'
import { currentPickerRequest, finishPicker } from '@/features/models/picker-bridge'
import { alpha, radius, useTheme } from '@/theme'

/** Model catalog from /v1/models: search, capability filters, single or multi (Council) select. */
export default function ModelPicker() {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const request = currentPickerRequest()
  const models = useModels()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<ModelFilter>(request?.filter === 'image' ? 'image' : 'all')
  const [selected, setSelected] = useState<string[]>(request?.selected.filter((s) => s !== 'auto') ?? [])
  const multi = request?.multi

  useEffect(() => () => finishPicker(null), [])

  const list = useMemo(() => filterModels(models.data ?? [], query, filter), [models.data, query, filter])

  const choose = (id: string) => {
    void Haptics.selectionAsync()
    if (multi) return setSelected((s) => toggleSelection(s, id, multi.max))
    finishPicker([id])
    router.back()
  }

  if (!request) {
    return (
      <View style={{ flex: 1, padding: 24 }}>
        <AppText color="muted">Open the model picker from a chat or settings.</AppText>
      </View>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.surface }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 20, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <AppText variant="heading" accessibilityRole="header" style={{ flex: 1 }}>
            {request.title}
          </AppText>
          {multi ? (
            <Button
              label={`Done${selected.length ? ` (${selected.length})` : ''}`}
              size="sm"
              disabled={selected.length > 0 && selected.length < multi.min}
              onPress={() => {
                finishPicker(selected.length >= multi.min ? selected : [])
                router.back()
              }}
            />
          ) : (
            <Button label="Close" size="sm" variant="secondary" onPress={() => router.back()} />
          )}
        </View>
        {multi ? (
          <AppText variant="caption" color="muted">
            Pick {multi.min}–{multi.max} models. They answer in parallel and a judge merges the best parts. Choose none to turn Council off.
          </AppText>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: c.surface2 }}>
          <Icon name="magnifyingglass" size={16} color={c.muted} />
          <TextInput value={query} onChangeText={setQuery} placeholder="Search models" placeholderTextColor={c.muted} accessibilityLabel="Search models" autoCorrect={false} autoCapitalize="none" selectionColor={c.accent} style={{ flex: 1, color: c.text, fontSize: 16 }} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
          {FILTERS.map((f) => (
            <Chip key={f.value} label={f.label} selected={filter === f.value} onPress={() => setFilter(f.value)} />
          ))}
        </ScrollView>
      </View>
      {models.data === undefined ? (
        models.error ? <ErrorState error={models.error} onRetry={() => void models.refetch()} /> : <LoadingState label="Loading models" />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(m) => m.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ padding: 12, paddingBottom: insets.bottom + 24, gap: 4 }}
          ListHeaderComponent={
            request.allowAuto && !multi && !query && filter === 'all' ? (
              <Row title="Auto" subtitle="The Brain picks the best model for each message" selected={request.selected[0] === 'auto'} onPress={() => choose('auto')} icon />
            ) : undefined
          }
          ListEmptyComponent={
            <View style={{ padding: 32, alignItems: 'center', gap: 8 }}>
              <AppText weight="600">No models match</AppText>
              <Button label="Clear filters" variant="secondary" size="sm" onPress={() => (setQuery(''), setFilter('all'))} />
            </View>
          }
          renderItem={({ item }) => (
            <Row
              title={item.name}
              subtitle={`${item.provider} · ${formatContext(item.contextLength)} · ${formatPrice(item)}`}
              tags={[item.supportsReasoning && 'Reasoning', item.inputModalities.includes('image') && 'Vision', item.outputModalities.includes('image') && 'Images'].filter(Boolean) as string[]}
              selected={selected.includes(item.id) || (!multi && request.selected[0] === item.id)}
              onPress={() => choose(item.id)}
            />
          )}
        />
      )}
    </View>
  )

  function Row({ title, subtitle, tags, selected: isOn, onPress, icon }: { title: string; subtitle: string; tags?: string[]; selected: boolean; onPress(): void; icon?: boolean }) {
    return (
      <Pressable
        accessibilityRole={multi ? 'checkbox' : 'button'}
        accessibilityLabel={`${title}. ${subtitle}${tags?.length ? `. ${tags.join(', ')}` : ''}`}
        accessibilityState={multi ? { checked: isOn } : { selected: isOn }}
        onPress={onPress}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.md, backgroundColor: isOn ? alpha(c.accent, 0.12) : pressed ? c.surface2 : 'transparent' })}
      >
        {icon ? <Icon name="sparkles" size={18} color={c.accent} /> : null}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <AppText weight="500">{title}</AppText>
          <AppText variant="caption" color="muted">
            {subtitle}
          </AppText>
          {tags?.length ? (
            <AppText variant="small" color="muted">
              {tags.join(' · ')}
            </AppText>
          ) : null}
        </View>
        {isOn ? <Icon name={multi ? 'checkmark.circle.fill' : 'checkmark'} size={18} color={c.accent} /> : multi ? <Icon name="circle" size={18} color={c.muted} /> : null}
      </Pressable>
    )
  }
}
