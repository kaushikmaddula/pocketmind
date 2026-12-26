import { PROTOCOL_VERSION } from '@shared/protocol'
import * as Application from 'expo-application'
import { Stack } from 'expo-router'
import { ListGroup, ListRow } from '@/components/list'
import { Screen } from '@/components/screen'
import { AppText } from '@/components/text'
import { openLink } from '@/features/markdown/markdown'
import { useConnection } from '@/state/connection'

export default function AboutScreen() {
  const me = useConnection((s) => s.me)
  return (
    <Screen>
      <Stack.Screen options={{ title: 'About' }} />
      <ListGroup>
        <ListRow label="PocketMind" detail={`${Application.nativeApplicationVersion ?? '2.0.0'} (${Application.nativeBuildVersion ?? 'dev'})`} />
        <ListRow label="App protocol" detail={String(PROTOCOL_VERSION)} />
        <ListRow label="Brain" detail={me ? `${me.version} · protocol ${me.protocol}` : 'Not checked'} />
      </ListGroup>
      <ListGroup>
        <ListRow icon="safari" label="PocketMind on the web" onPress={() => openLink('https://pocketmind-omega.vercel.app')} />
      </ListGroup>
      <AppText variant="caption" color="muted" style={{ paddingHorizontal: 16 }}>
        A personal AI for one owner. Your chats, memory and account tokens live on your own Brain server; this iPhone keeps an offline copy of chats and the Brain token in the Keychain.
      </AppText>
    </Screen>
  )
}
