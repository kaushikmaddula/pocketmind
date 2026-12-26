import type { ImportResult } from '@shared/protocol'
import { useQueryClient } from '@tanstack/react-query'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { Stack } from 'expo-router'
import { useState } from 'react'
import { errorCopy } from '@/api/errors'
import { Button } from '@/components/button'
import { ListGroup, ListRow } from '@/components/list'
import { Screen } from '@/components/screen'
import { Banner } from '@/components/states'
import { AppText } from '@/components/text'
import { getClient } from '@/state/connection'

/** Bring a v1 web backup (Settings → Data → Export in the web app) into the Brain. */
export default function ImportScreen() {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [error, setError] = useState<string>()

  const pick = async () => {
    setError(undefined)
    setResult(null)
    const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'public.json', '*/*'], copyToCacheDirectory: true })
    if (res.canceled || !res.assets[0]) return
    setBusy(true)
    try {
      const text = await new File(res.assets[0].uri).text()
      let backup: unknown
      try {
        backup = JSON.parse(text)
      } catch {
        throw new Error("That file isn't JSON. Pick the pocketmind-backup-….json file from the web app.")
      }
      if (!backup || typeof backup !== 'object' || !Array.isArray((backup as { conversations?: unknown }).conversations)) {
        throw new Error("That doesn't look like a PocketMind web backup.")
      }
      const r = await getClient().importWebBackup(backup)
      setResult(r)
      void qc.invalidateQueries()
    } catch (err) {
      setError(err instanceof Error && !('code' in err) ? err.message : errorCopy(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Import from the web app' }} />
      <AppText variant="callout" color="muted">
        In the web app open Settings → Data → Export backup, save the file to Files (or AirDrop it), then pick it here. Chats, memories and assistants are copied to your Brain; nothing is deleted.
      </AppText>
      <Button label="Choose backup file" icon="doc.badge.plus" size="lg" loading={busy} onPress={() => void pick()} />
      {error ? <Banner tone="danger" icon="exclamationmark.triangle" text={error} /> : null}
      {result ? (
        <ListGroup title="Imported">
          <ListRow icon="bubble.left.and.bubble.right" label="Chats" detail={String(result.conversations)} />
          <ListRow icon="text.bubble" label="Messages" detail={String(result.messages)} />
          <ListRow icon="brain" label="Memories" detail={String(result.memories)} />
          <ListRow icon="person.2" label="Assistants" detail={String(result.assistants)} />
        </ListGroup>
      ) : null}
    </Screen>
  )
}
