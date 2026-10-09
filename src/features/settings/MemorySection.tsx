import { useLiveQuery } from 'dexie-react-hooks'
import { ListGroup, ListRow, Switch } from '@/components/ui'
import { db } from '@/lib/db'
import { updateSettings } from '@/lib/settings'
import type { Settings } from '@/lib/types'

export function MemorySection({ settings }: { settings: Settings }) {
  const count = useLiveQuery(() => db.memories.count(), [])
  return (
    <ListGroup title="Memory" footer="Memories are short facts about you, kept on this device and shared with the model you chat with.">
      <ListRow
        label="Memory"
        description="Use what PocketMind knows about you"
        trailing={<Switch label="Memory" checked={settings.memoryEnabled} onChange={(v) => void updateSettings({ memoryEnabled: v })} />}
      />
      <ListRow
        label="Learn automatically"
        description="Save new facts after each reply"
        className={settings.memoryEnabled ? undefined : 'opacity-60'}
        trailing={
          <Switch
            label="Learn automatically"
            checked={settings.autoMemory}
            disabled={!settings.memoryEnabled}
            onChange={(v) => void updateSettings({ autoMemory: v })}
          />
        }
      />
      <ListRow label="Manage memories" detail={count === undefined ? undefined : String(count)} href="/memory" />
    </ListGroup>
  )
}
