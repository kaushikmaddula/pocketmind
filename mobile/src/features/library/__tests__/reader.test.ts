import { matchingParagraphs, paragraphs } from '../reader'

it('keeps single line breaks and punctuation and searches without changing the saved copy', () => {
  const parts = paragraphs('Résumé\r\nLine 2\r\n\r\n  Words [x] here \n \n\nతెలుగు')
  expect(parts).toEqual(['Résumé\r\nLine 2', 'Words [x] here', 'తెలుగు'])
  expect(matchingParagraphs(parts, ' RE\u0301sume\u0301 ')).toEqual([parts[0]])
  expect(matchingParagraphs(parts, '[x]')).toEqual([parts[1]])
  expect(matchingParagraphs(parts, 'తెలుగు')).toEqual([parts[2]])
  expect(matchingParagraphs(parts, '   ')).toBe(parts)
  expect(matchingParagraphs(parts, 'missing')).toEqual([])
})
