import { expect, test } from 'vitest'
import { parseWindowState, placeWindow, type WindowState } from './window-state'

const main = { x: 0, y: 0, width: 1920, height: 1040 }
const left = { x: -1600, y: 100, width: 1600, height: 860 }
const saved = (over: Partial<WindowState> = {}): WindowState => ({ x: 100, y: 50, width: 1000, height: 700, maximised: false, ...over })

test('the first start is centred on the main display and fits it', () => {
  expect(placeWindow(null, [main])).toEqual({ x: 320, y: 120, width: 1280, height: 800, maximised: false })
  expect(placeWindow(null, [{ x: 0, y: 0, width: 1366, height: 728 }])).toMatchObject({ y: 0, height: 728 })
})

test('returns to the saved place on any connected display', () => {
  expect(placeWindow(saved(), [main])).toEqual(saved())
  const onLeft = saved({ x: -1500, y: 150, maximised: true })
  expect(placeWindow(onLeft, [main, left])).toEqual(onLeft)
  // Windows gives a snapped window an invisible border outside the screen.
  expect(placeWindow(saved({ x: -7, y: 0 }), [main])).toEqual(saved({ x: -7, y: 0 }))
})

test.each([
  ['its display is gone', { x: -1500, y: 150 }],
  ['only a corner is left', { x: 1880 }],
  ['the title bar is above the screen', { y: -200 }],
  ['the title bar is below the screen', { y: 1035 }]
])('opens on the main display when %s', (_name, place) => {
  expect(placeWindow(saved({ ...place, maximised: true }), [main])).toEqual({ x: 460, y: 170, width: 1000, height: 700, maximised: true })
})

test('ignores damaged values', () => {
  expect(parseWindowState(saved())).toEqual(saved())
  for (const bad of [null, [], {}, saved({ width: 0 }), { ...saved(), x: '1' }, { ...saved(), maximised: 1 }]) {
    expect(parseWindowState(bad)).toBeUndefined()
  }
})
