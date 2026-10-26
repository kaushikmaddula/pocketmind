// TEMPORARY native test harness (mobile-native agent). Not committed — restored with git checkout.
import { useEffect, useState } from 'react'
import { ScrollView, Text } from 'react-native'

import * as N from '@/native'

const MOCK = process.env.EXPO_PUBLIC_PM_BRAIN_URL ?? 'http://127.0.0.1:8799'
const TOKEN = process.env.EXPO_PUBLIC_PM_BRAIN_TOKEN ?? 'test-owner-token'

export default function Harness() {
  const [lines, setLines] = useState<string[]>([])

  useEffect(() => {
    const log = (label: string, value: unknown) => {
      const line = `[PMN] ${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`
      console.log(line)
      setLines((l) => [...l, line])
    }
    ;(async () => {
      try {
        log('setBrainConfig', N.setBrainConfig(MOCK, TOKEN))
        log('status', N.getBrainConfigStatus())
        const now = Date.now()
        log(
          'updateWidgets',
          N.updateWidgets({
            ownerName: 'Kaushik',
            approvals: [{ id: 'appr_1', tool: 'gmail_send', title: 'Send email to Priya', preview: '', risk: 'act', status: 'pending', createdAt: now }],
            tasks: [{ id: 'task_1', kind: 'research', title: 'Compare iPhone 17 prices', status: 'running', prompt: '', steps: [], costUsd: 0, createdAt: now, updatedAt: now }],
            briefing: { id: 'b0', date: 'Fri 16 Oct', markdown: '## Morning\n- 3 meetings\n- Rain after 4 pm', createdAt: now },
            quickPrompts: ['Plan my evening', 'Draft a reply to Priya', 'Explain this simply'],
          }),
        )
        log('readWidgets', N.readWidgets())
        log('refreshWidgetsFromBrain', await N.refreshWidgetsFromBrain())
        log('readWidgets after refresh', N.readWidgets())
        log('testNativeConnection', await N.testNativeConnection('In one short sentence: what is the capital of France?'))
        log('onDeviceAvailability', N.onDeviceAvailability())
        if (false && N.isOnDeviceModelAvailable()) {
          log('onDeviceGenerate', await N.generateOnDevice('Reply with exactly three words: hello from device'))
          const stream = N.streamOnDevice('Count from 1 to 5 separated by spaces.', {}, () => {})
          log('onDeviceStream', await stream.done)
          log('onDeviceTitle', await N.onDeviceTitle('How do I renew my Indian passport from Bangalore?'))
        }
        log('liveActivitiesEnabled', N.areLiveActivitiesEnabled())
        const id = await N.startResearchActivity({ id: 'task_1', title: 'Compare iPhone 17 prices', status: 'running', steps: [] })
        log('startResearchActivity', id)
        await N.updateResearchActivity('task_1', { step: 'Reading 8 sources', progress: 0.4, status: 'running' })
        log('activities', N.listResearchActivities())
        log('sharedPayloads', N.listSharedPayloads())
        log('push', await N.registerForPush('Simulator'))
      } catch (error) {
        log('ERROR', String(error))
      }
    })()
  }, [])

  return (
    <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 80 }}>
      <Text style={{ fontSize: 18, fontWeight: '600' }}>Native harness</Text>
      {lines.map((line, i) => (
        <Text key={i} style={{ fontSize: 11, marginTop: 6 }} selectable>
          {line}
        </Text>
      ))}
    </ScrollView>
  )
}
