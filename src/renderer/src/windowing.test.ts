import { describe, expect, it } from 'vitest'
import { GAP, gridBesidePanel, gridLayout, moveIndex, followPlace, placeAt, TILE_SCALES, visibleRows } from './windowing'

it('fills the width exactly at every supported size', () => {
  for (const width of [300, 640, 1000, 1700, 2300]) {
    const { columns, tileWidth } = gridLayout(width)
    expect(columns * tileWidth + (columns - 1) * GAP).toBeCloseTo(width)
    expect(tileWidth).toBeGreaterThan(130)
  }
})

it('fits more games with smaller covers and fewer with larger ones, still filling the width', () => {
  for (const width of [640, 1400, 2300]) {
    const sizes = TILE_SCALES.map((_, size) => gridLayout(width, size))
    const columns = sizes.map((size) => size.columns)
    expect(columns).toEqual([...columns].sort((a, b) => b - a))
    expect(columns[0]).toBeGreaterThan(columns.at(-1)!)
    for (const size of sizes) expect(size.columns * size.tileWidth + (size.columns - 1) * GAP).toBeCloseTo(width)
  }
})

it('keeps the size of the covers beside the panel while one row of them fits', () => {
  const { tileWidth } = gridLayout(1400)
  expect(gridBesidePanel(1000, 1400, 2)).toMatchObject({ tileWidth, rowHeight: gridLayout(1400).rowHeight })
  expect(gridBesidePanel(1000, 1400, 2).columns).toBeGreaterThanOrEqual(2)
  expect(gridBesidePanel(1000, 1400, 40)).toEqual(gridLayout(1000))
  expect(gridBesidePanel(1400, 1400, 2)).toEqual(gridLayout(1400))
  expect(gridBesidePanel(300, 1400, 2, 4)).toEqual(gridLayout(300, 4))
})

it('draws few rows of a long list, plus the focused one', () => {
  const rows = visibleRows(10_000, 800, 100, 2000, 3)
  expect(rows.length).toBeLessThan(15)
  expect(rows).toContain(100)
  expect(rows).toContain(108)
  expect(rows).toContain(3)
  expect(visibleRows(0, 800, 100, 0, -1)).toEqual([])
})

describe('keeping the place when a sync changes the list: rows of 3, 100 tall', () => {
  const ids = Array.from({ length: 30 }, (_, i) => `g${i}`)
  const place = placeAt(ids, 530, 100, 3)!
  const topOf = (list: string[], id: string, scrollTop: number) => Math.floor(list.indexOf(id) / 3) * 100 - scrollTop

  it('holds the marked game at the same height when games arrive above it', () => {
    const after = ['a', 'b', 'c', 'd', ...ids]
    const next = followPlace(place, ids, after, 100, 3)!
    expect(topOf(after, place.id, next.scrollTop)).toBe(topOf(ids, place.id, 530))
    expect(next.scrollTop).toBeGreaterThan(530)
  })
  it('does not move when games arrive below', () => {
    expect(followPlace(place, ids, [...ids, 'z'], 100, 3)?.scrollTop).toBe(530)
  })
  it('does not drift when games above leave one at a time', () => {
    let list = ids
    let current = { place, scrollTop: 530 }
    for (let i = 0; i < 9; i++) {
      const after = list.slice(1)
      current = followPlace(current.place, list, after, 100, 3)!
      list = after
      expect(topOf(list, place.id, current.scrollTop)).toBe(-30)
    }
  })
  it('moves on to the next game when the marked one leaves', () => {
    const next = followPlace(place, ids, ids.filter((id) => id !== place.id), 100, 3)!
    expect(next.place.id).toBe(ids[ids.indexOf(place.id) + 1])
    expect(followPlace(place, ids, [], 100, 3)).toBeUndefined()
  })
})

describe('moving with the keyboard: 10 games in rows of 4', () => {
  const move = (key: string, index: number) => moveIndex(key, index, 10, 4, 2)
  it('moves by game and by row', () => {
    expect(move('ArrowRight', 3)).toBe(4)
    expect(move('ArrowDown', 1)).toBe(5)
    expect(move('ArrowUp', 5)).toBe(1)
  })
  it('stops at the edges', () => {
    expect(move('ArrowLeft', 0)).toBe(0)
    expect(move('ArrowUp', 2)).toBe(2)
    expect(move('ArrowRight', 9)).toBe(9)
    expect(move('ArrowDown', 9)).toBe(9)
  })
  it('reaches a short last row from any column', () => expect(move('ArrowDown', 7)).toBe(9))
  it('jumps with Home and End and ignores other keys', () => {
    expect(move('End', 2)).toBe(9)
    expect(move('Home', 7)).toBe(0)
    expect(move('a', 2)).toBeUndefined()
  })
})
