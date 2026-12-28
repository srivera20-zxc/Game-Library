import { describe, expect, it } from 'vitest'
import { shortcutFrom } from '../renderer/src/shortcut'
import { COLOURS, CONTENTS, DEFAULT_GROUPS, DEFAULT_LOOK, DEFAULT_OVERLAY, formatValue, freeLayoutName, isSame, isShortcut, layoutOf, LOOKS, moveItem, paintTitles, parseLayouts, parseOverlay, periodOf, rate, readLayout, refreshOf, setMetric, showOnly, toggleMetric, upgradeOverlay, writeLayout, type Metric } from './overlay'

describe('the groups', () => {
  it('move to another place in the line', () => {
    const ids = (to: number) => moveItem(DEFAULT_GROUPS, 'cpu', to).map(({ id }) => id)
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
      ...[{ no: {} }, { toString: {} }, { fps: { decimals: 9 } }, { fps: { seconds: 60 } }, { fps: { refresh: 300 } }, { gpu: { seconds: 1 } }, { gpu: { colour: 'red' } }, { gpu: { unit: true } }].map((metrics) => ({ ...DEFAULT_OVERLAY, metrics })), { ...DEFAULT_OVERLAY, groups: [] },
      first({ id: 'cpu' }), first({ id: 'toString' }), first({ colour: 'red' }), first({ show: ['cpu'] }),
      look({ text: 'url(x)' }), look({ size: 500 }), look({ bold: 'yes' }), look({ separator: 'star' })
    ]) expect(parseOverlay(bad)).toBeUndefined()
  })
  it('keeps the shortcut and the place of the grid in 0.5.0', () => {
    const old = { shortcut: 'Alt+P', enabled: true, spot: 'bottomRight', marginX: 16, marginY: 16, onlyInGame: false, windowed: true, columns: 1, tiles: [], look: {} }
    expect(upgradeOverlay(old)).toEqual({ ...DEFAULT_OVERLAY, shortcut: 'Alt+P', spot: 'bottomRight', onlyInGame: false, windowed: true })
    expect(upgradeOverlay(DEFAULT_OVERLAY)).toEqual(DEFAULT_OVERLAY)
  })
  it('adds the real frame rate once to settings from before 0.6.0', () => {
    const { version: _version, ...before } = DEFAULT_OVERLAY
    const without = (show: Metric[]) => DEFAULT_GROUPS.map((group) => (group.id === 'fps' ? { ...group, show } : group))
    const shown = (value: object) => upgradeOverlay(value)?.groups.find(({ id }) => id === 'fps')?.show
    expect(shown({ ...before, groups: without(['fps', 'low']) })).toEqual(['fps', 'real', 'low'])
    expect(shown({ ...before, groups: without(['low']) })).toEqual(['low'])
    expect(shown({ ...DEFAULT_OVERLAY, groups: without(['fps', 'low']) })).toEqual(['fps', 'low'])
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

it('changes one metric, and forgets it when all is the default', () => {
  const one = setMetric({}, 'low', { seconds: 30, decimals: 1 })
  expect([periodOf('low', one), periodOf('low'), periodOf('fps', one), formatValue('low', 87.24, 1)]).toEqual([30_000, 10_000, 500, '87.2'])
  expect(setMetric(one, 'low', { seconds: undefined })).toEqual({ low: { decimals: 1 } })
  expect(setMetric(one, 'low', { seconds: undefined, decimals: undefined })).toEqual({})
})

it('lets one metric refresh at its own rate', () => {
  const metrics = setMetric({}, 'gpu', { refresh: 2000 })
  expect([refreshOf('gpu', { refresh: 250, metrics }), refreshOf('cpu', { refresh: 250, metrics })]).toEqual([2000, 250])
  expect(parseOverlay({ ...DEFAULT_OVERLAY, metrics })!.metrics).toEqual({ gpu: { refresh: 2000 } })
})

describe('saved layouts', () => {
  const layout = (id: string, name = id) => ({ id, name, config: layoutOf(DEFAULT_OVERLAY) })
  it('drops only what is broken', () => {
    const { groups: _groups, ...incomplete } = layoutOf(DEFAULT_OVERLAY)
    const bad = [null, {}, layout('no/id'), layout('b', ' '), layout('c', 'x'.repeat(41)), layout('d', 'two\nlines'), layout('e', 'hidden\u202etext'), { id: 'f', name: 'f', config: incomplete }, layout('ONE'), { ...layout('g', 'Other'), id: 'one' }]
    expect(parseLayouts([layout('one', ' One '), ...bad, layout('two')])).toEqual([layout('one', 'One'), layout('two')])
    expect(parseLayouts(Array.from({ length: 40 }, (_, n) => layout(`n${n}`)))).toHaveLength(30)
    expect([parseLayouts(undefined), parseLayouts({ length: 1 })]).toEqual([[], []])
  })
  it('never holds the shortcut or when the overlay shows', () => {
    const [saved] = parseLayouts([{ ...layout('one'), config: DEFAULT_OVERLAY, more: 1 }])
    expect(saved).toEqual(layout('one'))
    expect(saved!.config).not.toHaveProperty('shortcut')
  })
  it('come back from the text that is shared, and from nothing else', () => {
    const text = writeLayout(layout('one', 'Störst {1}'))
    const { id: _id, ...shared } = layout('one', 'Störst {1}')
    expect(readLayout(text)).toEqual(shared)
    for (const around of [`Try this: ${text}\n`, `{mine} ${text} :}`]) expect(readLayout(around)).toEqual(shared)
    for (const wrong of ['', 'hello', '{}', '[]', text.slice(0, -5), text.replace('topLeft', 'middle'), text.replace('gameLibraryOverlay', 'other'), text + ' '.repeat(20_001)]) expect(readLayout(wrong)).toBeUndefined()
  })
  it('get a free name of at most 40 characters', () => {
    const long = 'x'.repeat(40)
    const taken = [layout('a', 'Race'), layout('b', 'race 2'), layout('c', long)]
    expect([freeLayoutName('New', taken), freeLayoutName('RACE', taken), freeLayoutName(long, taken)]).toEqual(['New', 'RACE 3', `${'x'.repeat(37)} 2`])
  })
  it('are the same whatever the order of their options', () => {
    expect(isSame({ a: { x: 1, y: [1, 2] } }, { a: { y: [1, 2], x: 1, z: undefined } })).toBe(true)
    expect([isSame([1, 2], [2, 1]), isSame({ a: 1 }, {}), isSame([], {}), isSame(null, {})]).toEqual([false, false, false, false])
  })
})

describe('session playtime', () => {
  const minute = 60_000
  it('reads as hours and minutes', () => {
    expect([0, 59.9 * minute, 60 * minute, 83 * minute, 605 * minute, undefined].map((value) => formatValue('session', value))).toEqual(['0m', '59m', '1h 00m', '1h 23m', '10h 05m', '–'])
  })
  it('is a choice that settings from before it can do without', () => {
    const groups = toggleMetric(DEFAULT_OVERLAY.groups, 'time', 'session')
    expect(parseOverlay({ ...DEFAULT_OVERLAY, groups })!.groups.find(({ id }) => id === 'time')!.show).toEqual(['session'])
    expect(DEFAULT_OVERLAY.groups.find(({ id }) => id === 'time')!.show).toEqual([])
  })
})
