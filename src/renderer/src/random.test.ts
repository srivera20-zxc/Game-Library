import { expect, it } from 'vitest'
import { draw, REEL, reelOf } from './random'

const IDS = ['a', 'b', 'c', 'd', 'e']

it('shows every game once before any comes back, and never the same one twice in a row', () => {
  for (let run = 0; run < 50; run++) {
    const all: string[] = []
    let drawn: string[] = []
    for (let i = 0; i < 20; i++) {
      const next = draw(IDS, drawn)
      drawn = next.drawn
      expect(next.id).not.toBe(all.at(-1))
      all.push(next.id)
    }
    expect(new Set(all.slice(0, 5)).size).toBe(5)
  }
  expect(draw(['a'], ['a']).id).toBe('a')
})
it('gives every game the same chance', () => {
  const counts = new Map<string, number>()
  for (let i = 0; i < 1000; i++) {
    const { id } = draw(IDS, [], () => i / 1000)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  expect([...counts.values()]).toEqual([200, 200, 200, 200, 200])
})
it('builds a reel that starts and stops at the right games', () => {
  for (let run = 0; run < 50; run++) {
    const reel = reelOf(IDS, 'c', 'a')
    expect([reel.length, reel[REEL.start], reel[REEL.stop]]).toEqual([REEL.length, 'a', 'c'])
    expect(reel.some((id, at) => id === reel[at + 1])).toBe(false)
  }
  expect(new Set(reelOf(['a', 'b'], 'a', 'b'))).toEqual(new Set(['a', 'b']))
  expect(new Set(reelOf(['a'], 'a', undefined))).toEqual(new Set(['a']))
})
