import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Process } from './hdr/helper'
import { RunningGames } from './running'

const PROGRAMS: Record<string, string[]> = {
  'steam:1': ['One.exe', 'shared-name.exe'],
  'epic:2': ['a-very-long-game-name.exe', 'Shared-Name.exe', 'launcher.exe'],
  'xbox:3': ['Three.exe']
}
let programs: Process[]
let steamApp: number
let installed: string[]
let fails: boolean
const findPrograms = vi.fn(async ({ id }: { id: string }) => PROGRAMS[id]!)
const onChange = vi.fn()
const names = vi.fn(async () => {
  if (fails) throw new Error('No answer.')
  return programs.map(({ pid, name }) => ({ pid, name: name.slice(0, 12) }))
})
const list = vi.fn(async () => programs)
const create = () =>
  new RunningGames({
    games: () => Object.keys(PROGRAMS).map((id) => ({ id, store: id.split(':')[0] as 'steam', installed: installed.includes(id), installPath: `C:\\${id.slice(-1)}` })),
    onChange,
    programs: { names, list },
    steamApp: async () => steamApp,
    findPrograms
  })
const look = () => vi.advanceTimersByTimeAsync(5_000)

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  programs = [{ pid: 1, name: 'explorer.exe' }]
  steamApp = 0
  installed = Object.keys(PROGRAMS)
  fails = false
})
afterEach(() => vi.useRealTimers())

it('sees a game open and close, whoever started it', async () => {
  const running = create()
  running.watch(true)
  await look()
  expect(running.ids).toEqual([])
  expect(onChange).not.toHaveBeenCalled()
  programs.push({ pid: 5, name: 'a-very-long-game-name.exe' })
  await look()
  expect(running.ids).toEqual(['epic:2'])
  programs.pop()
  await look()
  expect(running.ids).toEqual([])
  expect(onChange).toHaveBeenCalledTimes(2)
})

it('takes the word of Steam', async () => {
  const running = create()
  steamApp = 1
  running.watch(true)
  await look()
  expect(running.ids).toEqual(['steam:1'])
})

it('does not guess from names that say too little', async () => {
  const running = create()
  programs = ['shared-name.exe', 'launcher.exe', 'a-very-long-other.exe'].map((name, pid) => ({ pid, name }))
  running.watch(true)
  await look()
  expect(running.ids).toEqual([])
})

it('ignores games that are not installed, and reads each folder once', async () => {
  const running = create()
  installed = ['steam:1']
  programs.push({ pid: 7, name: 'Three.exe' })
  running.watch(true)
  await look()
  await look()
  expect(running.ids).toEqual([])
  expect(findPrograms).toHaveBeenCalledTimes(1)
  installed.push('xbox:3')
  await look()
  expect(running.ids).toEqual(['xbox:3'])
})

it('keeps the last answer when Windows gives none, and rests while nobody looks', async () => {
  const running = create()
  steamApp = 1
  running.watch(true)
  await look()
  fails = true
  await look()
  expect(running.ids).toEqual(['steam:1'])
  running.watch(false)
  const asked = names.mock.calls.length
  await look()
  await look()
  expect(names).toHaveBeenCalledTimes(asked)
  fails = false
  steamApp = 0
  running.watch(true)
  await look()
  expect(running.ids).toEqual([])
})
