import { highlightColors, highlightTone } from '../highlights'

test('emphasis preserves meaning and avoids tinting whole paragraphs', () => {
  expect(highlightTone('42% faster')).toBe('point')
  expect(highlightTone('Next step')).toBe('action')
  expect(highlightTone('Do not install')).toBe('caution')
  expect(highlightTone('Risk assessment')).toBe('caution')
  expect(highlightTone('')).toBeUndefined()
  expect(highlightTone('Long paragraph '.repeat(10))).toBeUndefined()
  expect(highlightTone('First\nSecond')).toBeUndefined()
})

const luminance = (hex: string) => {
  const channels = hex.match(/[a-f0-9]{2}/gi)!.map(c => parseInt(c, 16) / 255)
  return channels.map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0)
}
test('highlight colors meet the normal text contrast threshold on both themes', () => {
  for (const scheme of ['dark', 'light'] as const) {
    const bg = luminance(scheme === 'dark' ? '#262933' : '#e8e8e8')
    for (const fg of Object.values(highlightColors[scheme])) {
      const l = luminance(fg)
      expect((Math.max(l,bg) + 0.05) / (Math.min(l,bg) + 0.05)).toBeGreaterThanOrEqual(4.5)
    }
  }
})
