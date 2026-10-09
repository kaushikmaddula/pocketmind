import { describe, expect, it } from 'vitest'
import { extractJsonObject, parseMemoryOps } from '../ops'

const ids = new Set(['m1', 'm2', 'm3'])

describe('extractJsonObject', () => {
  it('parses plain JSON', () => {
    expect(extractJsonObject('{"add":["Vegetarian"]}')).toEqual({ add: ['Vegetarian'] })
  })

  it('strips code fences and surrounding chatter', () => {
    const raw = 'Sure! Here you go:\n```json\n{"add":[],"update":[],"delete":["m1"]}\n```\nLet me know.'
    expect(extractJsonObject(raw)).toEqual({ add: [], update: [], delete: ['m1'] })
  })

  it('ignores think blocks and repairs trailing commas', () => {
    const raw = '<think>maybe {"add":["nope"]}</think>{"add":["Lives in Pune",],}'
    expect(extractJsonObject(raw)).toEqual({ add: ['Lives in Pune'] })
  })

  it('returns null for non-objects and garbage', () => {
    expect(extractJsonObject('nothing to add')).toBeNull()
    expect(extractJsonObject('[1,2,3]')).toBeNull()
    expect(extractJsonObject('{not json}')).toBeNull()
    expect(extractJsonObject('')).toBeNull()
  })
})

describe('parseMemoryOps', () => {
  it('reads valid ops', () => {
    const raw = '{"add":["Lives in Pune"],"update":[{"id":"m1","text":"Prefers TypeScript over Python"}],"delete":["m2"]}'
    expect(parseMemoryOps(raw, ids)).toEqual({
      add: ['Lives in Pune'],
      update: [{ id: 'm1', text: 'Prefers TypeScript over Python' }],
      delete: ['m2'],
    })
  })

  it('returns empty ops for unparseable replies', () => {
    expect(parseMemoryOps('I could not find anything.', ids)).toEqual({ add: [], update: [], delete: [] })
  })

  it('drops wrong types, unknown ids and empty text', () => {
    const raw = JSON.stringify({
      add: ['  ', 42, null, { text: 'Has a dog named Bruno' }, ['nested']],
      update: [{ id: 'm9', text: 'Unknown' }, { id: 'm1' }, { id: 3, text: 'x' }, 'm2', { id: 'm3', text: 'Works   as a\nnurse' }],
      delete: ['m7', 5, { id: 'm2' }],
    })
    expect(parseMemoryOps(raw, ids)).toEqual({
      add: ['Has a dog named Bruno'],
      update: [{ id: 'm3', text: 'Works as a nurse' }],
      delete: ['m2'],
    })
  })

  it('ignores fields that are not arrays', () => {
    expect(parseMemoryOps('{"add":"Vegetarian","update":{},"delete":"m1"}', ids)).toEqual({ add: [], update: [], delete: [] })
  })

  it('lets delete win over update for the same id and keeps the first update', () => {
    const raw = '{"update":[{"id":"m1","text":"A"},{"id":"m1","text":"B"},{"id":"m2","text":"Lives in Goa"},{"id":"m2","text":"Lives in Pune"}],"delete":["m1"]}'
    const ops = parseMemoryOps(raw, ids)
    expect(ops.delete).toEqual(['m1'])
    expect(ops.update).toEqual([{ id: 'm2', text: 'Lives in Goa' }])
  })

  it('caps additions at 3 and removes duplicate additions', () => {
    const raw = '{"add":["Vegetarian","vegetarian.","Lives in Pune","Has a cat","Plays chess"]}'
    expect(parseMemoryOps(raw, ids).add).toEqual(['Vegetarian', 'Lives in Pune', 'Has a cat'])
  })

  it('filters secret-looking text', () => {
    const raw = JSON.stringify({
      add: ['OpenAI key is sk-proj-abc123def456ghi789', 'Card number 4111 1111 1111 1111', 'Prefers dark mode'],
      update: [{ id: 'm1', text: 'Password is hunter2' }],
    })
    const ops = parseMemoryOps(raw, ids)
    expect(ops.add).toEqual(['Prefers dark mode'])
    expect(ops.update).toEqual([])
  })
})
