import type { LibraryItem } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Button } from '@/components/button'
import { Icon, type IconName } from '@/components/icon'
import { confirm, prompt, showMenu } from '@/components/menu'
import { Banner, EmptyState, ErrorState, LoadingState } from '@/components/states'
import { AppText } from '@/components/text'
import { TextField } from '@/components/text-field'
import { toast } from '@/components/toast'
import { formatBytes, pickFiles } from '@/features/chat/attachments'
import { openLink } from '@/features/markdown/markdown'
import { getClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

const ICON: Record<LibraryItem['kind'], IconName> = { pdf: 'doc.richtext', url: 'link', youtube: 'play.rectangle', note: 'note.text', text: 'doc.plaintext', image: 'photo', file: 'doc' }

export function isYouTube(url: string): boolean {
  return /^(https?:\/\/)?(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(url)
}

/** Library items (optionally for one project): add links, YouTube, notes and files; see processing status. */
export function LibraryList({ projectId, header }: { projectId?: string; header?: React.ReactNode }) {
  const { c } = useTheme()
  const qc = useQueryClient()
  const key = queryKeys.library(projectId)
  const items = useQuery({
    queryKey: key,
    queryFn: async () => (await getClient().library(projectId)).items,
    // keep polling while something is still being read
    refetchInterval: (q) => ((q.state.data as LibraryItem[] | undefined)?.some((i) => i.status === 'processing') ? 3000 : false),
  })
  const [note, setNote] = useState<{ title: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const add = async (create: () => Promise<LibraryItem>) => {
    setBusy(true)
    try {
      const item = await create()
      qc.setQueryData<LibraryItem[]>(key, (l) => [item, ...(l ?? [])])
      void qc.invalidateQueries({ queryKey: ['library'] })
      toast(item.status === 'processing' ? 'Added — reading it now' : 'Added to library', 'success')
      return true
    } catch (err) {
      toast(errorCopy(err), 'error')
      return false
    } finally {
      setBusy(false)
    }
  }

  const addMenu = () =>
    showMenu([
      {
        label: 'Link or YouTube video',
        onPress: () =>
          prompt('Add a link', '', (url) => {
            const u = /^https?:\/\//i.test(url) ? url : `https://${url}`
            void add(() => getClient().addLibraryItem({ kind: isYouTube(u) ? 'youtube' : 'url', url: u, projectId }))
          }, { message: 'A web page or YouTube video to read and summarise.', placeholder: 'https://', actionLabel: 'Add' }),
      },
      { label: 'Note', onPress: () => setNote({ title: '', text: '' }) },
      {
        label: 'File (PDF, text…)',
        onPress: async () => {
          const { files, skipped } = await pickFiles()
          skipped.forEach((s) => toast(s, 'error'))
          for (const f of files) {
            await add(async () => {
              const att = await getClient().upload(f)
              return getClient().addLibraryItem({ kind: 'file', attachmentId: att.id, projectId })
            })
          }
        },
      },
    ])

  const remove = (item: LibraryItem) =>
    confirm('Remove from library?', item.title, 'Remove', async () => {
      qc.setQueryData<LibraryItem[]>(key, (l) => l?.filter((x) => x.id !== item.id))
      await getClient()
        .deleteLibraryItem(item.id)
        .catch((err: unknown) => {
          toast(errorCopy(err), 'error')
          void items.refetch()
        })
    })

  return (
    <View style={{ gap: 10 }}>
      {header}
      <Button label="Add to library" icon="plus" loading={busy} onPress={addMenu} />
      {note ? (
        <View style={{ padding: 12, gap: 10, borderRadius: radius.lg, backgroundColor: c.surface }}>
          <TextField label="Title" value={note.title} onChangeText={(v) => setNote({ ...note, title: v })} autoFocus />
          <TextField label="Note" value={note.text} onChangeText={(v) => setNote({ ...note, text: v })} lines={5} />
          <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
            <Button label="Cancel" variant="secondary" size="sm" onPress={() => setNote(null)} />
            <Button
              label="Save note"
              size="sm"
              disabled={!note.text.trim()}
              loading={busy}
              onPress={() => void add(() => getClient().addLibraryItem({ kind: 'note', title: note.title.trim() || note.text.slice(0, 40), text: note.text, projectId })).then((ok) => ok && setNote(null))}
            />
          </View>
        </View>
      ) : null}
      {items.data === undefined ? (
        items.error ? (
          <ErrorState error={items.error} onRetry={() => void items.refetch()} />
        ) : (
          <LoadingState />
        )
      ) : items.data.length === 0 ? (
        <EmptyState icon="books.vertical" title="Nothing in the library" text="Add pages, videos, PDFs and notes. PocketMind reads them and quotes them in answers." />
      ) : (
        <>
          {items.error ? <Banner text={`Couldn't refresh. ${errorCopy(items.error)}`} actionLabel="Retry" onAction={() => void items.refetch()} /> : null}
          {items.data.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}, ${item.kind}, ${item.status === 'processing' ? 'still reading' : item.status === 'error' ? `failed: ${item.error ?? ''}` : 'ready'}`}
              accessibilityHint={item.source ? 'Opens the source. Long-press to remove.' : 'Long-press to remove.'}
              accessibilityActions={[{ name: 'delete', label: 'Remove' }]}
              onAccessibilityAction={() => remove(item)}
              onPress={() => (item.source ? openLink(item.source) : undefined)}
              onLongPress={() => remove(item)}
              style={({ pressed }) => ({ flexDirection: 'row', gap: 12, padding: 14, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: pressed ? c.surface2 : c.surface })}
            >
              <Icon name={ICON[item.kind]} size={18} color={c.muted} />
              <View style={{ flex: 1, gap: 3 }}>
                <AppText weight="500" numberOfLines={2}>
                  {item.title}
                </AppText>
                {item.summary ? (
                  <AppText variant="caption" color="muted" numberOfLines={3}>
                    {item.summary}
                  </AppText>
                ) : null}
                <AppText variant="small" style={{ color: item.status === 'error' ? c.danger : c.muted }}>
                  {item.status === 'processing' ? 'Reading…' : item.status === 'error' ? (item.error ?? 'Failed') : [item.size ? formatBytes(item.size) : '', item.chunkCount ? `${item.chunkCount} parts` : ''].filter(Boolean).join(' · ') || 'Ready'}
                </AppText>
              </View>
              {item.status === 'processing' ? <ActivityIndicator size="small" color={c.muted} /> : null}
            </Pressable>
          ))}
        </>
      )}
    </View>
  )
}
