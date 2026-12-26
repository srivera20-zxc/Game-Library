import { describe, expect, it } from 'vitest'
import { shortcutFrom } from '../renderer/src/shortcut'
import { COLOURS, CONTENTS, DEFAULT_GROUPS, DEFAULT_LOOK, DEFAULT_OVERLAY, formatValue, isShortcut, LOOKS, moveGroup, paintTitles, parseOverlay, periodOf, rate, setMetric, showOnly, toggleMetric, upgradeOverlay } from './overlay'

describe('the groups', () => {
  it('move to another place in the line', () => {
    const ids = (to: number) => moveGroup(DEFAULT_GROUPS, 'cpu', to).map(({ id }) => id)
    expect(ids(0)).toEqual(['cpu', 'fps', 'latency', 'gpu', 'vram', 'ram', 'time'])
    expect(ids(6)).toEqual(['fps', 'latency', 'gpu', 'vram', 'ram', 'time', 'cpu'])
  })
  it('show their metrics in a fixed order', () => {
    const on = toggleMetric(toggleMetric(DEFAULT_GROUPS, 'gpu', 'gpuPower'), 'gpu', 'gpu')
    expect(on.find(({ id }) => id === 'gpu')!.show).toEqual(['gpuTemp', 'gpuPower'])
    expect(toggleMetric(on, 'gpu', 'gpu').find(({ id }) => id === 'gpu')!.show).toEqual(['gpu', 'gpuTemp', 'gpuPower'])
  })
})

describe('parseOverlay', () => {
  it('accepts everything that the editor offers', () => {
    for (const shown of Object.values(CONTENTS)) for (const look of Object.values(LOOKS)) {
      const config = { ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_GROUPS, shown), look: { ...DEFAULT_LOOK, ...look } }
      expect(parseOverlay(JSON.parse(JSON.stringify(config)))).toEqual(config)
    }
  })
  it('accepts one colour for all titles, with one group apart', () => {
    for (const { titles, look } of Object.values(COLOURS)) {
      const groups = paintTitles(DEFAULT_GROUPS, !titles).map((group) => (group.id === 'cpu' ? { ...group, colour: '#123456' } : group))
      const config = { ...DEFAULT_OVERLAY, groups, look: { ...DEFAULT_LOOK, ...look, ...(titles && { title: titles }) } }
      expect(parseOverlay(JSON.parse(JSON.stringify(config)))).toEqual(config)
      expect(groups.filter(({ colour }) => colour === undefined)).toHaveLength(titles ? 6 : 0)
    }
  })
  it('keeps the options of single metrics, and fills in what older settings lack', () => {
    const config = { ...DEFAULT_OVERLAY, refresh: 1000, metrics: { low: { decimals: 1, seconds: 30 }, gpu: { unit: false as const, colour: '#123456' } } }
    expect(parseOverlay(JSON.parse(JSON.stringify(config)))).toEqual(config)
    const { refresh: _refresh, metrics: _metrics, ...older } = DEFAULT_OVERLAY
    expect(parseOverlay(older)).toEqual(DEFAULT_OVERLAY)
  })
  it('refuses anything that is not valid', () => {
    const look = (patch: object) => ({ ...DEFAULT_OVERLAY, look: { ...DEFAULT_LOOK, ...patch } })
    const first = (patch: object) => ({ ...DEFAULT_OVERLAY, groups: [{ ...DEFAULT_GROUPS[0], ...patch }, ...DEFAULT_GROUPS.slice(1)] })
    for (const bad of [
      undefined, {}, { ...DEFAULT_OVERLAY, shortcut: 'A' }, { ...DEFAULT_OVERLAY, spot: 'middle' }, { ...DEFAULT_OVERLAY, marginX: 999 }, { ...DEFAULT_OVERLAY, refresh: 1 },
      ...[{ no: {} }, { toString: {} }, { fps: { decimals: 9 } }, { fps: { seconds: 60 } }, { gpu: { seconds: 1 } }, { gpu: { colour: 'red' } }, { gpu: { unit: true } }].map((metrics) => ({ ...DEFAULT_OVERLAY, metrics })), { ...DEFAULT_OVERLAY, groups: [] },
      first({ id: 'cpu' }), first({ id: 'toString' }), first({ colour: 'red' }), first({ show: ['cpu'] }),
      look({ text: 'url(x)' }), look({ size: 500 }), look({ bold: 'yes' }), look({ separator: 'star' })
    ]) expect(parseOverlay(bad)).toBeUndefined()
  })
  it('keeps the shortcut and the place of the grid in 0.5.0', () => {
    const old = { shortcut: 'Alt+P', enabled: true, spot: 'bottomRight', marginX: 16, marginY: 16, onlyInGame: false, windowed: true, columns: 1, tiles: [], look: {} }
    expect(upgradeOverlay(old)).toEqual({ ...DEFAULT_OVERLAY, shortcut: 'Alt+P', spot: 'bottomRight', onlyInGame: false, windowed: true })
    expect(upgradeOverlay(DEFAULT_OVERLAY)).toEqual(DEFAULT_OVERLAY)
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
  expect([rate('fps', 25), rate('fps', 45), rate('fps', 90), rate('gpuTemp', 90), rate('cpu', 100), rate('cpuTemp', 89), rate('cpuTemp', 90), rate('cpuTemp', 95)]).toEqual(['bad', 'poor', undefined, 'bad', undefined, undefined, 'poor', 'bad'])
})

it('changes one metric, and forgets it when all is standard', () => {
  const one = setMetric({}, 'low', { seconds: 30, decimals: 1 })
  expect([periodOf('low', one), periodOf('low'), periodOf('fps', one), formatValue('low', 87.24, 1)]).toEqual([30_000, 10_000, 500, '87.2'])
  expect(setMetric(one, 'low', { seconds: undefined })).toEqual({ low: { decimals: 1 } })
  expect(setMetric(one, 'low', { seconds: undefined, decimals: undefined })).toEqual({})
})
