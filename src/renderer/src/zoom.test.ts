import { describe, expect, it } from 'vitest'
import { followPlace, gridLayout } from './windowing'
import { gameAt, placeUnder, wheelSteps, type WheelInput } from './zoom'

/** Runs events that are `gap` ms apart and adds up the steps. */
function spin(count: number, gap: number, input: Omit<WheelInput, 'timeStamp'>, step = wheelSteps(), from = 1000): number[] {
  return Array.from({ length: count }, (_, i) => step({ ...input, timeStamp: from + i * gap })).filter((made) => made !== 0)
}
const up = { deltaY: -100, wheelDeltaY: 120 }
const down = { deltaY: 100, wheelDeltaY: -120 }

describe('Ctrl and wheel', () => {
  it('makes one step per notch, larger when scrolling up', () => {
    expect(spin(4, 60, up)).toEqual([1, 1, 1, 1])
    expect(spin(3, 300, down)).toEqual([-1, -1, -1])
  })
  it('counts notches the same whatever the scroll speed in Windows', () => {
    expect(spin(3, 100, { deltaY: -33, wheelDeltaY: 120 })).toEqual([1, 1, 1])
    expect(spin(3, 100, { deltaY: 1000, wheelDeltaY: -120 })).toEqual([-1, -1, -1])
  })
  it('adds up the parts of a notch from a fine wheel or a touchpad', () => {
    expect(spin(8, 10, { deltaY: -12.5, wheelDeltaY: 15 })).toEqual([1])
    expect(spin(7, 10, { deltaY: -12.5, wheelDeltaY: 15 })).toEqual([])
  })
  it('stays calm in a free spin and stops with the wheel', () => {
    // 40 notches in 0.4 seconds.
    expect(spin(40, 10, down)).toEqual([-1, -1, -1])
  })
  it('needs a clear movement for each step of a pinch', () => {
    const pinch = { deltaY: -2, wheelDeltaY: 120 }
    expect(spin(5, 16, pinch)).toEqual([])
    expect(spin(26, 16, pinch)).toEqual([1, 1])
  })
  it('forgets a half-made notch after a pause or a turn the other way', () => {
    const step = wheelSteps()
    const half = { deltaY: -50, wheelDeltaY: 60 }
    expect(step({ ...half, timeStamp: 0 })).toBe(0)
    expect(step({ ...half, timeStamp: 1000 })).toBe(0)
    expect(step({ deltaY: 50, wheelDeltaY: -60, timeStamp: 1050 })).toBe(0)
    expect(step({ ...half, timeStamp: 1100 })).toBe(0)
    expect(step({ ...half, timeStamp: 1150 })).toBe(1)
  })
})

describe('the game under the pointer', () => {
  const ids = Array.from({ length: 500 }, (_, i) => `g${i}`)
  const width = 1200

  it('is found from the point, or the nearest one beside and below the games', () => {
    const layout = { columns: 3, tileWidth: 100, rowHeight: 200 }
    expect(gameAt(ids, 130, 450, layout)).toEqual({ id: 'g7', part: 0.25 })
    expect(gameAt(ids, 5000, -20, layout)).toEqual({ id: 'g2', part: 0 })
    expect(gameAt(['a', 'b'], 0, 999, layout)?.id).toBe('b')
    expect(gameAt([], 0, 0, layout)).toBeUndefined()
  })
  it('keeps its height on screen at every size, and comes back to the same spot', () => {
    const height = 300
    const start = gridLayout(width, 2)
    const held = gameAt(ids, 400, 6000 + height, start)!
    for (const size of [0, 1, 3, 4, 2]) {
      const { columns, rowHeight } = gridLayout(width, size)
      const { scrollTop } = followPlace(placeUnder(held, height, rowHeight), ids, ids, rowHeight, columns)!
      const pointer = (scrollTop + height) / rowHeight
      expect(Math.floor(pointer + 1e-9)).toBe(Math.floor(ids.indexOf(held.id) / columns))
      if (size === 2) expect(scrollTop).toBeCloseTo(6000)
    }
  })
})
