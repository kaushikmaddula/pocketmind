import { searchChats } from '../search'

const chat = { id: 'c', title: 'Old House', createdAt: 1, updatedAt: 1 }
const hit = { conversationId: 'far', messageId: 'm', score: 2, snippet: 'best', title: 'Plan', createdAt: 10 }
test('search merges loaded titles and remote matches beyond the current page', () => {
  const r = searchChats([chat], ' HOUSE ', [hit, { ...hit, snippet: 'worse', score: 1 }])
  expect(r.data.map(c => c.id)).toEqual(['c', 'far'])
  expect(r.snippets.get('far')?.snippet).toBe('best')
})
test('keeps a single row with local metadata and its best matching snippet', () => {
  const r = searchChats([chat], 'garden', [{ ...hit, conversationId: 'c' }])
  expect(r.data).toEqual([chat])
  expect(r.snippets.get('c')?.messageId).toBe('m')
  expect(searchChats([chat], 'garden', []).data).toEqual([])
})
