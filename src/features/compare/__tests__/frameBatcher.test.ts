import { describe, expect, it, vi } from 'vitest'
import { createFrameBatcher } from '../frameBatcher'

describe('createFrameBatcher', () => {
  it('applies the latest value per key once per frame', () => {
    const frames: (() => void)[] = []
    const apply = vi.fn()
    const queue = createFrameBatcher<number>(apply, (cb) => frames.push(cb))

    queue('a', 1)
    queue('a', 2)
    queue('b', 3)
    expect(frames).toHaveLength(1)
    expect(apply).not.toHaveBeenCalled()

    frames.shift()!()
    expect(apply).toHaveBeenCalledTimes(1)
    expect([...apply.mock.calls[0]![0]]).toEqual([
      ['a', 2],
      ['b', 3],
    ])

    queue('a', 4)
    expect(frames).toHaveLength(1)
    frames.shift()!()
    expect([...apply.mock.calls[1]![0]]).toEqual([['a', 4]])
  })
})
