import { describe, expect, it } from 'vitest'
import { fetchTranscript, formatTranscript, parseJson3, pickTrack, youTubeId } from '../../src/tools/util/youtube'
import { fakeFetch } from './helpers'

describe('youTubeId', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/abcdefghijk', 'abcdefghijk'],
    ['https://www.youtube.com/embed/abcdefghijk', 'abcdefghijk'],
    ['https://www.youtube.com/live/abcdefghijk?feature=share', 'abcdefghijk'],
    ['https://music.youtube.com/watch?v=abcdefghijk', 'abcdefghijk'],
  ])('%s', (url, id) => expect(youTubeId(url)).toBe(id))
  it('rejects non-video URLs', () => {
    expect(youTubeId('https://www.youtube.com/@channel')).toBeUndefined()
    expect(youTubeId('https://example.com/watch?v=dQw4w9WgXcQ')).toBeUndefined()
  })
})

describe('captions', () => {
  const tracks = [
    { baseUrl: 'a', languageCode: 'hi' },
    { baseUrl: 'b', languageCode: 'en', kind: 'asr' },
    { baseUrl: 'c', languageCode: 'en-GB' },
  ]
  it('prefers manual English, then auto English', () => {
    expect(pickTrack(tracks)?.baseUrl).toBe('c')
    expect(pickTrack(tracks.slice(0, 2))?.baseUrl).toBe('b')
    expect(pickTrack([tracks[0] as (typeof tracks)[0]])?.baseUrl).toBe('a')
  })
  it('parses json3 and groups into timestamped blocks', () => {
    const lines = parseJson3({
      events: [{ tStartMs: 0, segs: [{ utf8: 'Hello ' }, { utf8: 'there' }] }, { tStartMs: 1000 }, { tStartMs: 12_000, segs: [{ utf8: 'it&#39;s me' }] }, { tStartMs: 45_000, segs: [{ utf8: 'later' }] }],
    })
    expect(lines).toEqual([
      { startSec: 0, text: 'Hello there' },
      { startSec: 12, text: "it's me" },
      { startSec: 45, text: 'later' },
    ])
    expect(formatTranscript(lines).text).toBe("[0:00] Hello there it's me\n\n[0:45] later")
  })
})

describe('fetchTranscript', () => {
  it('uses the Innertube player response and downloads json3', async () => {
    const f = fakeFetch([
      [
        'youtubei/v1/player',
        () =>
          Response.json({
            videoDetails: { title: 'Me at the zoo', author: 'jawed', lengthSeconds: '19' },
            captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=x&lang=en', languageCode: 'en' }] } },
          }),
      ],
      ['api/timedtext', (url) => (url.includes('fmt=json3') ? Response.json({ events: [{ tStartMs: 1200, segs: [{ utf8: 'All right, so here we are' }] }] }) : new Response('', { status: 400 }))],
    ])
    const t = await fetchTranscript('jNQXAC9IVRw', { fetchImpl: f })
    expect(t.title).toBe('Me at the zoo')
    expect(t.lines[0]?.text).toBe('All right, so here we are')
    expect(t.language).toBe('en')
  })
  it('falls back to oEmbed title when there are no captions', async () => {
    const f = fakeFetch([
      ['youtubei/v1/player', () => Response.json({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' } })],
      ['oembed', () => Response.json({ title: 'Some video' })],
    ])
    const t = await fetchTranscript('abcdefghijk', { fetchImpl: f })
    expect(t.title).toBe('Some video')
    expect(t.lines).toEqual([])
    expect(t.unavailable).toMatch(/bot/)
  })
})
