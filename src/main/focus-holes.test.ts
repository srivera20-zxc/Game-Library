import { expect, it } from 'vitest'
import { parseFocusApps } from '../shared/focus'
import { cut, findHoles, isInside } from './focus-holes'

const area = (boxes: { width: number; height: number }[]) => boxes.reduce((sum, { width, height }) => sum + width * height, 0)
const screen = { x: 0, y: 0, width: 200, height: 100 }

it('cuts holes out of the black without gaps or overlaps', () => {
  const holes = [{ x: 10, y: 10, width: 50, height: 50 }, { x: 40, y: 40, width: 50, height: 50 }, { x: 300, y: 0, width: 9, height: 9 }]
  const left = cut([screen], holes)
  expect(area(left)).toBe(20000 - 2500 - 2500 + 400)
  for (let x = 0; x < 200; x += 5) for (let y = 0; y < 100; y += 5) expect(left.filter((box) => isInside({ x, y }, [box])).length).toBe(isInside({ x, y }, holes) ? 0 : 1)
  expect(cut([screen], [screen])).toEqual([])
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
