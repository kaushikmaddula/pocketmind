import type { Connector } from '@shared/protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Linking from 'expo-linking'
import { Stack } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useState } from 'react'
import { ActivityIndicator, Alert, Pressable, View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { queryKeys } from '@/api/queries'
import { Button } from '@/components/button'
import { Icon, type IconName } from '@/components/icon'
import { confirm } from '@/components/menu'
import { Screen } from '@/components/screen'
import { QueryBoundary } from '@/components/states'
import { AppText } from '@/components/text'
import { toast } from '@/components/toast'
import { getClient } from '@/state/connection'
import { radius, useTheme } from '@/theme'

const ICON: Record<Connector['id'], IconName> = { github: 'chevron.left.forwardslash.chevron.right', vercel: 'triangle', google: 'envelope', notion: 'doc.text', telegram: 'paperplane', cloudflare: 'cloud', browser: 'safari', custom_mcp: 'puzzlepiece.extension' }

const TOKEN_HELP: Partial<Record<Connector['id'], string>> = {
  github: 'Create a fine-grained token at github.com → Settings → Developer settings.',
  vercel: 'Create a token at vercel.com/account/tokens.',
  notion: 'Create an internal integration at notion.so/my-integrations and share pages with it.',
  telegram: 'Talk to @BotFather, create a bot and paste its token.',
  cloudflare: 'Create an API token at dash.cloudflare.com/profile/api-tokens.',
}

function askSecret(title: string, message: string): Promise<string | null> {
  return new Promise((resolve) =>
    Alert.prompt(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      { text: 'Connect', onPress: (v?: string) => resolve(v?.trim() || null) },
    ], 'secure-text'),
  )
}

function askText(title: string, message: string): Promise<string | null> {
  return new Promise((resolve) =>
    Alert.prompt(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      { text: 'Next', onPress: (v?: string) => resolve(v?.trim() || null) },
    ], 'plain-text', 'https://'),
  )
}

/** Accounts the Brain can use: paste a token, sign in with OAuth, or disconnect. Tokens go straight to the Brain. */
export default function ConnectorsScreen() {
  const { c } = useTheme()
  const qc = useQueryClient()
  const connectors = useQuery({ queryKey: queryKeys.connectors, queryFn: async () => (await getClient().connectors()).connectors })
  const [busy, setBusy] = useState<string | null>(null)

  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.connectors })

  const connect = async (cn: Connector) => {
    try {
      if (cn.auth === 'oauth') {
        setBusy(cn.id)
        const returnUrl = Linking.createURL('settings/connectors')
        const url = await getClient().oauthStartUrl(cn.id, returnUrl)
        if (url) {
          const res = await WebBrowser.openAuthSessionAsync(url, returnUrl)
          if (res.type !== 'success' && res.type !== 'dismiss') return
        }
        await refresh()
        const now = qc.getQueryData<Connector[]>(queryKeys.connectors)?.find((x) => x.id === cn.id)
        toast(now?.status === 'connected' ? `${cn.name} connected` : `${cn.name} isn't connected yet`, now?.status === 'connected' ? 'success' : 'info')
        return
      }
      let url: string | undefined
      if (cn.id === 'custom_mcp') {
        url = (await askText('MCP server URL', 'The address of the MCP server.')) ?? undefined
        if (!url) return
      }
      const token = await askSecret(`${cn.name} token`, TOKEN_HELP[cn.id] ?? 'Paste the access token. It is sent to your Brain and stored encrypted there, never on this iPhone.')
      if (!token && cn.id !== 'custom_mcp') return
      setBusy(cn.id)
      const updated = await getClient().connect(cn.id, { token: token ?? undefined, url })
      qc.setQueryData<Connector[]>(queryKeys.connectors, (l) => l?.map((x) => (x.id === updated.id ? updated : x)))
      toast(updated.status === 'connected' ? `${cn.name} connected` : (updated.error ?? 'Not connected'), updated.status === 'connected' ? 'success' : 'error')
    } catch (err) {
      toast(errorCopy(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  const disconnect = (cn: Connector) =>
    confirm(`Disconnect ${cn.name}?`, 'The Brain forgets the token. Its tools stop working until you connect again.', 'Disconnect', async () => {
      setBusy(cn.id)
      try {
        await getClient().disconnect(cn.id)
        await refresh()
      } catch (err) {
        toast(errorCopy(err), 'error')
      } finally {
        setBusy(null)
      }
    })

  return (
    <Screen refreshing={connectors.isRefetching} onRefresh={() => void refresh()}>
      <Stack.Screen options={{ title: 'Connectors' }} />
      <AppText variant="callout" color="muted">
        Connected accounts let PocketMind read and act for you. Anything that sends, posts or changes something asks you first.
      </AppText>
      <QueryBoundary query={connectors} loadingLabel="Loading connectors">
        {(list) => (
          <View style={{ gap: 10 }}>
            {list.map((cn) => (
              <View key={cn.id} style={{ padding: 14, gap: 10, borderRadius: radius.lg, borderCurve: 'continuous', backgroundColor: c.surface }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Icon name={ICON[cn.id]} size={20} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText weight="600">{cn.name}</AppText>
                    <AppText variant="caption" color="muted">
                      {cn.description}
                    </AppText>
                  </View>
                  {busy === cn.id ? <ActivityIndicator color={c.muted} /> : null}
                </View>
                <AppText variant="small" style={{ color: cn.status === 'connected' ? c.success : cn.status === 'error' ? c.danger : c.muted }} accessibilityLiveRegion="polite">
                  {cn.status === 'connected' ? `Connected${cn.account ? ` as ${cn.account}` : ''}` : cn.status === 'error' ? `Problem: ${cn.error ?? 'reconnect it'}` : 'Not connected'}
                  {cn.tools.length ? ` · ${cn.tools.length} tools` : ''}
                </AppText>
                {cn.auth === 'none' ? null : cn.status === 'connected' ? (
                  <Pressable accessibilityRole="button" onPress={() => disconnect(cn)} hitSlop={8} style={{ alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' }}>
                    <AppText variant="callout" color="danger">
                      Disconnect
                    </AppText>
                  </Pressable>
                ) : (
                  <Button label={cn.auth === 'oauth' ? `Sign in with ${cn.name}` : cn.status === 'error' ? 'Reconnect' : 'Connect'} size="sm" disabled={!!busy} style={{ alignSelf: 'flex-start' }} onPress={() => void connect(cn)} />
                )}
              </View>
            ))}
          </View>
        )}
      </QueryBoundary>
    </Screen>
  )
}
