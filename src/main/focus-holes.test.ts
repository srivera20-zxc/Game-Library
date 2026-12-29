import { expect, it } from 'vitest'
import { parseFocusApps } from '../shared/focus'
import type { Box } from './overlay/place'
import { blackAround, cut, findHoles, isInside } from './focus-holes'

const area = (boxes: { width: number; height: number }[]) => boxes.reduce((sum, { width, height }) => sum + width * height, 0)
const screen = { x: 0, y: 0, width: 200, height: 100 }

it('cuts holes out of the black without gaps or overlaps', () => {
  const holes = [{ x: 10, y: 10, width: 50, height: 50 }, { x: 40, y: 40, width: 50, height: 50 }, { x: 300, y: 0, width: 9, height: 9 }]
  const left = cut([screen], holes)
  expect(area(left)).toBe(20000 - 2500 - 2500 + 400)
  for (let x = 0; x < 200; x += 5) for (let y = 0; y < 100; y += 5) expect(left.filter((box) => isInside({ x, y }, [box])).length).toBe(isInside({ x, y }, holes) ? 0 : 1)
  expect(cut([screen], [screen])).toEqual([])
})
it('never leaves one rectangle or nothing around an app, or apps made with Chromium stop their videos', () => {
  // As Windows sees it: one rectangle fills the smallest box around all.
  const isRectangle = (boxes: Box[]) => {
    const size = (from: 'x' | 'y', length: 'width' | 'height') => Math.max(...boxes.map((box) => box[from] + box[length])) - Math.min(...boxes.map((box) => box[from]))
    return area(boxes) === size('x', 'width') * size('y', 'height')
  }
  const kept: Record<string, Box[]> = {
    maximised: [{ x: 0, y: 0, width: 200, height: 90 }],
    'as large as the monitor': [screen],
    smaller: [{ x: 20, y: 20, width: 50, height: 50 }],
    'side by side': [{ x: 0, y: 0, width: 100, height: 90 }, { x: 100, y: 0, width: 100, height: 90 }],
    'side by side on the whole monitor': [{ x: 0, y: 0, width: 100, height: 100 }, { x: 100, y: 0, width: 100, height: 100 }]
  }
  for (const [name, holes] of Object.entries(kept)) {
    const black = blackAround(screen, holes)
    expect(black.length, name).toBeGreaterThan(1)
    expect(isRectangle(black), name).toBe(false)
    // On the monitor itself, nothing but the open places is missing.
    expect(area(cut(black, [screen])), name).toBe(2)
    for (let x = 0; x < 200; x += 5) for (let y = 0; y < 100; y += 5) expect(isInside({ x, y }, black), name).toBe(!isInside({ x, y }, holes))
  }
  expect(blackAround(screen, [])).toEqual([screen])
})
it('takes the scale of the monitor into account, and rounds an app inwards and what is above it outwards', () => {
  const monitor = { real: { x: -300, y: 0, width: 300, height: 150 }, scale: 1.5 }
  expect(findHoles([{ keep: true, round: false, x: -299, y: 1, width: 100, height: 100 }], monitor)).toEqual([{ x: 1, y: 1, width: 66, height: 66 }])
  expect(findHoles([{ keep: false, round: false, x: -299, y: 1, width: 100, height: 300 }, { keep: true, round: false, x: -400, y: -50, width: 900, height: 900 }], monitor)).toEqual([{ x: 68, y: 0, width: 132, height: 100 }])
  expect(findHoles([{ keep: true, round: false, x: 50, y: 0, width: 50, height: 50 }], monitor)).toEqual([])
})
it('leaves the round corners of a window black', () => {
  const holes = findHoles([{ keep: true, round: true, x: 0, y: 0, width: 100, height: 60 }], { real: screen, scale: 1 })
  expect(isInside({ x: 0, y: 0 }, holes)).toBe(false)
  expect(isInside({ x: 99, y: 59 }, holes)).toBe(false)
  expect(isInside({ x: 50, y: 0 }, holes)).toBe(true)
  expect(isInside({ x: 0, y: 30 }, holes)).toBe(true)
  expect(6000 - area(holes)).toBeLessThan(80)
})
it('accepts only programs without a folder, each once', () => {
  expect(parseFocusApps([{ file: 'Discord.exe', name: ' Discord\n' }, { file: 'DISCORD.EXE', name: 'Discord' }, { file: 'C:\\a.exe', name: 'A' }, { file: 'a|b.exe' }, { file: 'x.dll' }, 5, { file: 'b.exe' }])).toEqual([{ file: 'discord.exe', name: 'Discord' }, { file: 'b.exe', name: 'b' }])
  expect(parseFocusApps('no')).toEqual([])
})
