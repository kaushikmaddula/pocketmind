// Logic tests for the pure parts of src/native. Run: npm run test:native (node --test, no extra deps).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { links, redirectSystemPath, routeForLink } from '../links.ts'
import { routeForPush, isApprovalAction } from '../pushRouting.ts'
import { activityStateFromTask, buildWidgetSnapshot, currentStep, plainText, taskProgress } from '../snapshot.ts'

const step = (title: string, status: string, extra: Record<string, unknown> = {}) =>
  ({ id: title, kind: 'tool', title, status, startedAt: 0, ...extra }) as never

test('native links map to app routes', () => {
  assert.equal(routeForLink('pocketmind://chat/new'), '/c/new')
  assert.equal(routeForLink('pocketmind://chat/new?prompt=Draft%20a%20reply'), '/c/new?prompt=Draft%20a%20reply')
  assert.equal(routeForLink('pocketmind://ask?prompt=hi'), '/c/new?prompt=hi')
  assert.equal(routeForLink('pocketmind://chat/c_1'), '/c/c_1')
  assert.equal(routeForLink('pocketmind://tasks/t%2F1'), '/tasks/t%2F1')
  assert.equal(routeForLink('pocketmind://approvals/a1'), '/approvals/a1')
  assert.equal(routeForLink('pocketmind://inbox'), '/approvals')
  assert.equal(routeForLink('pocketmind://briefing'), '/briefing')
  assert.equal(routeForLink('pocketmind://camera'), '/c/new?camera=1')
  assert.equal(routeForLink('pocketmind://research/new?prompt=EV%20prices'), '/c/new?research=1&prompt=EV%20prices')
  assert.equal(routeForLink('pocketmind://share/s123-abc'), '/c/new?shareId=s123-abc')
  assert.equal(routeForLink('pocketmind://'), '/')
  assert.equal(routeForLink('pocketmind://pair?url=other&token=secret'), '/pair')
  assert.equal(routeForLink('pocketmind://tasks'), '/tasks')
  assert.equal(routeForLink('/tasks/9'), '/tasks/9')
  assert.equal(routeForLink('exp+pocketmind://expo-development-client/--/inbox'), '/approvals')
})

test('unknown app paths pass through; foreign URLs are rejected', () => {
  assert.equal(routeForLink('pocketmind://settings/models?x=1'), '/settings/models?x=1')
  assert.equal(routeForLink('https://example.com/a'), null)
  assert.equal(routeForLink(''), null)
  assert.equal(redirectSystemPath({ path: 'https://example.com/a', initial: true }), 'https://example.com/a')
  assert.equal(redirectSystemPath({ path: 'pocketmind://camera', initial: true }), '/c/new?camera=1')
})

test('JS link builders round-trip and match the Swift PMLink format', () => {
  assert.equal(links.newChat('a b'), 'pocketmind://chat/new?prompt=a%20b')
  assert.equal(links.task('t1'), 'pocketmind://tasks/t1')
  for (const link of [links.newChat(), links.chat('c'), links.approval('a'), links.inbox(), links.share('s'), links.research('x')]) {
    assert.ok(routeForLink(link)?.startsWith('/'), link)
  }
})

test('push data routes taps', () => {
  assert.equal(routeForPush({ kind: 'approval', approvalId: 'a1' }), '/approvals/a1')
  assert.equal(routeForPush({ kind: 'task', taskId: 't1' }), '/tasks/t1')
  assert.equal(routeForPush({ kind: 'briefing' }), '/briefing')
  assert.equal(routeForPush({ kind: 'chat', conversationId: 'c1' }), '/c/c1')
  assert.equal(routeForPush({ url: 'pocketmind://inbox', kind: 'task', taskId: 'x' }), '/approvals')
  assert.equal(routeForPush({ kind: 'refresh' }), null)
  assert.equal(routeForPush(null), null)
  assert.equal(isApprovalAction('pm_approve'), true)
  assert.equal(isApprovalAction('expo.modules.notifications.actions.DEFAULT'), false)
})

test('markdown becomes short plain text', () => {
  assert.equal(plainText('# Today\n\n- **3** meetings\n- [Rain](https://x.y) after 4pm'), 'Today\n\n• 3 meetings\n• Rain after 4pm')
  assert.equal(plainText('```js\ncode\n```\nDone'), 'Done')
  assert.equal(plainText('a'.repeat(20), 10), 'aaaaaaaaaa…')
})

test('widget snapshot keeps only active, recent, small data', () => {
  const now = 1_700_000_000_000
  const snapshot = buildWidgetSnapshot({
    now,
    approvals: [
      { id: 'a1', tool: 'gmail_send', title: 'Old', preview: '', risk: 'act', status: 'pending', createdAt: 1 },
      { id: 'a2', tool: 'gmail_send', title: 'New', preview: '', risk: 'act', status: 'pending', createdAt: 2 },
      { id: 'a3', tool: 'x', title: 'Done', preview: '', risk: 'act', status: 'approved', createdAt: 3 },
    ],
    tasks: [
      { id: 't1', kind: 'research', title: 'Running', status: 'running', prompt: '', steps: [step('Search', 'done'), step('Read 8 sources', 'running')], costUsd: 0, createdAt: 0, updatedAt: 5 },
      { id: 't2', kind: 'research', title: 'Finished', status: 'done', prompt: '', steps: [], costUsd: 0, createdAt: 0, updatedAt: 9 },
    ],
    conversations: [
      { id: 'c1', title: 'Secret', createdAt: 0, updatedAt: 9, incognito: true },
      { id: 'c2', title: 'Visible', createdAt: 0, updatedAt: 8 },
    ],
    briefing: { id: 'b', date: '2026-10-16', markdown: '## Hi\nRain later', createdAt: 1 },
    quickPrompts: ['a', '', 'b', 'c', 'd'],
  })
  assert.equal(snapshot.updatedAt, now)
  assert.equal(snapshot.pendingApprovals, 2)
  assert.deepEqual(snapshot.approvals.map((a) => a.id), ['a2', 'a1'])
  assert.equal(snapshot.runningTasks, 1)
  assert.equal(snapshot.tasks[0].step, 'Read 8 sources')
  assert.equal(snapshot.tasks[0].progress, 0.5)
  assert.deepEqual(snapshot.recentChats.map((c) => c.id), ['c2'])
  assert.equal(snapshot.briefing?.summary, 'Hi\nRain later')
  assert.deepEqual(snapshot.quickPrompts, ['a', 'b', 'c'])
  assert.ok(JSON.stringify(snapshot).length < 8000)
})

test('task progress and Live Activity state', () => {
  assert.equal(taskProgress({ status: 'running', steps: [step('a', 'done')] }), undefined)
  assert.equal(taskProgress({ status: 'running', steps: [step('a', 'done'), step('b', 'done')] }), 0.95)
  assert.equal(taskProgress({ status: 'done', steps: [] }), 1)
  assert.equal(currentStep({ steps: [step('a', 'done'), step('b', 'waiting')] }), 'b')
  assert.deepEqual(activityStateFromTask({ status: 'running', steps: [] }), { step: 'Starting', progress: undefined, status: 'running', detail: undefined })
  assert.equal(activityStateFromTask({ status: 'waiting', steps: [step('Send email', 'waiting')] }).detail, 'Waiting for your approval')
  const done = activityStateFromTask({ status: 'done', steps: [], result: '**Best pick:** iPhone 17' })
  assert.equal(done.status, 'done')
  assert.equal(done.detail, 'Best pick: iPhone 17')
  assert.equal(activityStateFromTask({ status: 'cancelled', steps: [] }).status, 'error')
})
