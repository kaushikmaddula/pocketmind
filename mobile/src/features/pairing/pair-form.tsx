import { useState } from 'react'
import { View } from 'react-native'
import { errorCopy } from '@/api/errors'
import { Button } from '@/components/button'
import { IconButton } from '@/components/button'
import { TextField } from '@/components/text-field'
import { AppText } from '@/components/text'
import { MOCK_URL, useConnection } from '@/state/connection'

/** Brain URL + owner token, validated with GET /v1/me before anything is saved. */
export function PairForm({ initialUrl = '', initialToken = '', onPaired, submitLabel = 'Connect' }: { initialUrl?: string; initialToken?: string; onPaired?(): void; submitLabel?: string }) {
  const [url, setUrl] = useState(initialUrl === MOCK_URL ? '' : initialUrl)
  const [token, setToken] = useState(initialToken)
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState<'real' | 'demo' | null>(null)
  const [error, setError] = useState<string>()

  const connect = async (demo: boolean) => {
    setBusy(demo ? 'demo' : 'real')
    setError(undefined)
    try {
      await useConnection.getState().pair(demo ? MOCK_URL : url, demo ? '' : token)
      onPaired?.()
    } catch (err) {
      setError(errorCopy(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <TextField
        label="Brain URL"
        value={url}
        onChangeText={setUrl}
        placeholder="pocketmind-brain.you.workers.dev"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        textContentType="URL"
        returnKeyType="next"
      />
      <TextField
        label="Owner token"
        value={token}
        onChangeText={setToken}
        placeholder="Paste the token from your Brain"
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry={!show}
        textContentType="password"
        hint="Stored only in this iPhone's Keychain."
        trailing={<IconButton label={show ? 'Hide token' : 'Show token'} icon={show ? 'eye.slash' : 'eye'} size="sm" onPress={() => setShow((v) => !v)} />}
        returnKeyType="go"
        onSubmitEditing={() => void connect(false)}
      />
      {error ? (
        <AppText variant="callout" color="danger" accessibilityRole="alert" selectable>
          {error}
        </AppText>
      ) : null}
      <Button label={submitLabel} size="lg" block loading={busy === 'real'} disabled={!!busy || !url.trim() || !token.trim()} onPress={() => void connect(false)} />
      <Button label="Try the demo Brain" variant="secondary" size="lg" block loading={busy === 'demo'} disabled={!!busy} onPress={() => void connect(true)} />
      <AppText variant="caption" color="muted" center>
        The demo runs inside the app with sample chats, so you can look around before your Brain is deployed.
      </AppText>
    </View>
  )
}
