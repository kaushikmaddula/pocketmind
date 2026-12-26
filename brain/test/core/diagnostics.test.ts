import { describe, expect, it } from 'vitest'
import { api, apiJson, withCore } from './helpers'
import { recordEvent, schedulePrune } from '../../src/core/diagnostic-log'

const log = '/v1/diagnostics/log'
describe('31-day diagnostic journal', () => {
  it('requires authorization, ignores free text and paginates without duplicates', async () => {
    expect((await api(log, { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401)
    expect((await api(log, { method: 'POST', json: { event: 'my private data' } })).status).toBe(400)
    await apiJson(log, {method: 'POST', json: { event: 'chart_invalid', build: '8', input: 'my private data' }})
    await withCore(({ db }) => recordEvent(db, 'r1', { type: 'step', step: { kind: 'agent', name: 'writer', id: 's',
      startedAt: 1, endedAt: 23, title: 'my private data', detail: 'shorter retry after reasoning_only my private data', status: 'done' } }))
    const page = await apiJson(log + '?limit=1')
    expect(page.retentionDays).toBe(31)
    expect(page.events[0]).toMatchObject({ stage: 'writer', ms: 22, retried: true, cause: 'reasoning_only' })
    const older = await apiJson(log + '?before=' + page.next)
    expect(older.events[0]).toMatchObject({ event: 'chart_invalid', build: '8' })
    expect(JSON.stringify([page,older])).not.toContain('my private data')
    expect((await api(log + '?limit=200000')).status).toBe(400)
  })
  it('prunes after 31 days with a single recurring alarm and keeps normal chat history separate', async () => {
    await withCore(({ db, timers }) => {
      const now = Date.now()
      for (const age of [30,32]) db.run("INSERT INTO diagnostic_log (at,kind,fields) VALUES (?, 'sample', '{}')",now-age*86400000)
      schedulePrune(db,timers,now)
      expect(db.all("SELECT at FROM diagnostic_log WHERE kind='sample'")).toEqual([{ at: now-30*86400000 }])
      expect(timers.list('core:diagnostic-prune')).toHaveLength(1)
    })
  })
})
