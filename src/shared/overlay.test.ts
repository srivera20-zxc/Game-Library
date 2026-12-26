import { describe, expect, it } from 'vitest'
import { shortcutFrom } from '../renderer/src/shortcut'
import { addTile, DEFAULT_LOOK, DEFAULT_OVERLAY, fitColumns, formatValue, isShortcut, LAYOUTS, LOOKS, parseOverlay, placeTile, rate, type Tile } from './overlay'

const places = (tiles: Tile[]) => Object.fromEntries(tiles.map(({ metric, column, row, width }) => [metric, [column, row, width]]))
const tiles = LAYOUTS.Balanced!.tiles

describe('the grid', () => {
  it('moves what is in the way down, and closes empty rows', () => {
    const moved = placeTile(tiles, { ...tiles[0]!, column: 1, row: 2 }, 3)
    expect(places(moved)).toEqual({ fps: [1, 2, 1], low: [1, 0, 1], latency: [2, 0, 1], frameTime: [0, 1, 3], gpu: [0, 2, 1], gpuTemp: [1, 3, 1], cpu: [2, 2, 1] })
    expect(moved.map(({ metric }) => metric)).toEqual(tiles.map(({ metric }) => metric))
  })
  it('swaps two full rows when one is dropped below the other', () => {
    const rows: Tile[] = [{ metric: 'fps', column: 0, row: 0, width: 3, display: 'number' }, { metric: 'gpu', column: 0, row: 1, width: 3, display: 'number' }]
    expect(places(placeTile(rows, { ...rows[0]!, row: 2 }, 3))).toEqual({ fps: [0, 1, 3], gpu: [0, 0, 3] })
  })
  it('never lets a tile out of the grid', () => {
    expect(places(placeTile(tiles, { ...tiles[0]!, column: 9, width: 9 }, 3)).fps).toEqual([0, 0, 3])
  })
  it('adds a metric in the first gap, once', () => {
    const added = addTile(tiles.filter(({ metric }) => metric !== 'low'), 'memory', 3)
    expect(places(added).memory).toEqual([1, 0, 1])
    expect(addTile(added, 'memory', 3)).toBe(added)
  })
  it('fits every layout into fewer columns without overlaps', () => {
    for (const { tiles: all, columns } of Object.values(LAYOUTS)) {
      for (let to = columns; to > 0; to--) expect(parseOverlay({ ...DEFAULT_OVERLAY, columns: to, tiles: fitColumns(all, to).map((one) => ({ ...one, row: Math.min(one.row, 99) })) }) !== undefined || to < 3).toBe(true)
    }
  })
})

describe('parseOverlay', () => {
  it('accepts every layout and look that the editor offers', () => {
    for (const layout of Object.values(LAYOUTS)) for (const look of Object.values(LOOKS)) {
      const config = { ...DEFAULT_OVERLAY, ...layout, look: { ...DEFAULT_LOOK, ...look } }
      expect(parseOverlay(JSON.parse(JSON.stringify(config)))).toEqual(config)
    }
  })
  it('refuses anything that is not valid', () => {
    const look = (patch: object) => ({ ...DEFAULT_OVERLAY, look: { ...DEFAULT_LOOK, ...patch } })
    const one = tiles[0]!
    for (const bad of [
      undefined, {}, { ...DEFAULT_OVERLAY, shortcut: 'A' }, { ...DEFAULT_OVERLAY, spot: 'middle' }, { ...DEFAULT_OVERLAY, marginX: 999 }, { ...DEFAULT_OVERLAY, tiles: [one, one] },
      { ...DEFAULT_OVERLAY, tiles: [one, { ...one, metric: 'low' }] }, { ...DEFAULT_OVERLAY, tiles: [{ ...one, colour: 'red' }] }, { ...DEFAULT_OVERLAY, tiles: [{ ...one, metric: 'toString' }] },
      look({ text: 'url(x)' }), look({ size: 500 }), look({ bold: 'yes' }), look({ shape: 'star' })
    ]) expect(parseOverlay(bad)).toBeUndefined()
  })
})

describe('shortcuts', () => {
  const press = (code: string, keys: Partial<KeyboardEvent> = {}) => shortcutFrom({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...keys })
  it('reads key presses by their place on the keyboard', () => {
    expect([press('F9', { ctrlKey: true, shiftKey: true }), press('Digit1', { altKey: true }), press('Numpad3'), press('ArrowUp'), press('Comma')]).toEqual(['Control+Shift+F9', 'Alt+1', 'num3', 'Up', undefined])
  })
  it('needs Ctrl or Alt, except with an F key', () => {
    expect(['F9', 'Shift+F9', 'Alt+P', 'Control+num3'].every(isShortcut)).toBe(true)
    expect(['P', 'Shift+P', 'Alt+Alt+P', 'Control', 'Hyper+P', 'Control+F25'].some(isShortcut)).toBe(false)
  })
})

it('writes and rates values', () => {
  expect([formatValue('fps', 118.6), formatValue('frameTime', 8.44), formatValue('gpu', undefined), formatValue('memory', 28.64)]).toEqual(['119', '8.4', '–', '28.6'])
  expect([rate('fps', 25), rate('fps', 45), rate('fps', 90), rate('gpuTemp', 90), rate('cpu', 100)]).toEqual(['bad', 'poor', undefined, 'bad', undefined])
})
