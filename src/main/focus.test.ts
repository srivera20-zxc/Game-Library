import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FocusMode, type Monitor } from './focus'
import type { Box } from './overlay/place'
import type { Game } from '../shared/types'
import { parseNews, type News } from './overlay/sources'

const GAME = 'D:\\Games\\Fake Game\\bin\\game.exe'
let monitors: Monitor[]
let cursor: number
let at = { x: 0, y: 0 }
let open: Record<number, Box[]>
let black: number[]
let faded: boolean[]
let hear: (news: News) => void
let ends: () => void
const stop = vi.fn(async () => undefined)
const tell = vi.fn()
const watch = vi.fn((onNews: (news: News) => void, onEnd: () => void) => {
  hear = onNews
  ends = onEnd
  return { stop, tell }
})
const findFiles = vi.fn(async (game: Game) => ({ folders: [`${game.installPath!.toLowerCase()}\\`], programs: ['game.exe'] }))
const game = (id: string, installPath: string, more: Partial<Game> = {}): Game => ({ id, store: 'steam', storeGameId: '1', title: 'Fake Game', access: 'owned', installed: true, installPath, ...more })
const library = (focusMode: boolean, games = [game('steam:1', 'D:\\Games\\Fake Game')], userData = {}) => ({ games, userData, settings: { market: 'US', language: 'en-us', hdrOffAfter: true, gameLengths: true, focusMode } })
let free: boolean
const shortcuts = { register: vi.fn((_keys: string, _run: () => void) => free), unregister: vi.fn() }
const onToggle = vi.fn()
const create = () =>
  new FocusMode({
    watch, findFiles, shortcuts, onToggle,
    screen: { monitors: () => monitors, monitorOf: ({ x }) => (x < 100 ? 1 : 2), cursor: () => ({ on: cursor, ...at }) },
    cover: ({ id }, { holes, fade }) => {
      black.push(id)
      open[id] = holes
      faded.push(fade)
      return {
        open: (next) => void (open[id] = next),
        remove(out) {
          black = black.filter((one) => one !== id)
          faded.push(out)
        }
      }
    }
  })
const say = (line: string) => hear(parseNews(line)!)
const front = (pid: number, path: string, full = true) => {
  say(`program ${pid} 1000|${path}`)
  say(`front ${pid} ${full ? 1 : 0} 0 0 100 100`)
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  monitors = [1, 2, 3].map((id) => {
    const bounds = { x: id * 100 - 100, y: 0, width: 100, height: 100 }
    return { id, bounds, real: bounds, scale: 1 }
  })
  open = {}
  at = { x: 0, y: 0 }
  cursor = 1
  black = []
  faded = []
  free = true
})
afterEach(() => vi.useRealTimers())

it('covers the other monitors once a game has been in front for a moment, and clears them at once after it', async () => {
  const focus = create()
  focus.update(library(true))
  front(9, 'C:\\Windows\\explorer.exe')
  await wait(0)
  front(5, GAME)
  await wait(800)
  expect(black).toEqual([])
  await wait(500)
  expect(black).toEqual([2, 3])
  expect(faded).toEqual([true, true])
  front(6, 'C:\\Windows\\explorer.exe')
  await wait(0)
  expect(black).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
  say('program 5 1000|' + GAME)
  say('front 5 1 0 0 100 100')
  await wait(1300)
  expect(black).toEqual([2, 3])
  say('front -')
  await wait(0)
  expect(black).toEqual([])
})

it('clears the monitor that the cursor is on, until a moment after it has left', async () => {
  create().update(library(true))
  front(5, GAME)
  await wait(1300)
  cursor = 3
  await wait(150)
  expect(black).toEqual([2])
  await wait(5000)
  expect(black).toEqual([2])
  cursor = 1
  await wait(800)
  expect(black).toEqual([2])
  await wait(500)
  expect(black).toEqual([2, 3])
})

it('does nothing for other programs, a game in a window, or something that is not a game', async () => {
  const focus = create()
  focus.update(library(true))
  for (const [path, full] of [['C:\\Videos\\player.exe', true], ['C:\\Other\\game.exe', true], ['', true], [GAME, false]] as const) {
    front(5, path, full)
    await wait(2000)
    expect(black).toEqual([])
  }
  focus.update(library(true, undefined, { 'steam:1': { isGame: false } }))
  front(5, GAME)
  await wait(2000)
  expect(black).toEqual([])
})

it('goes by the name when Windows gives no drive', async () => {
  create().update(library(true))
  front(5, '\\Device\\Virtual7\\game.exe')
  await wait(1300)
  expect(black).toEqual([2, 3])
})

it('runs nothing while it is off or there is one monitor, and follows monitors that come and go', async () => {
  const focus = create()
  focus.update(library(false))
  const [first, second, third] = monitors
  monitors = [first!]
  focus.update(library(true))
  expect(watch).not.toHaveBeenCalled()
  monitors = [first!, second!]
  focus.refresh()
  focus.refresh()
  expect(watch).toHaveBeenCalledOnce()
  front(5, GAME)
  await wait(1300)
  expect(black).toEqual([2])
  monitors = [first!, second!, third!]
  await wait(150)
  expect(black).toEqual([2, 3])
  monitors = [first!]
  focus.refresh()
  expect(black).toEqual([])
  expect(stop).toHaveBeenCalledOnce()
})

it('leaves no black behind when it is turned off, the helper ends, or the app closes', async () => {
  const focus = create()
  focus.update(library(true))
  const play = async () => {
    front(5, GAME)
    await wait(1300)
    expect(black).toEqual([2, 3])
  }
  await play()
  ends()
  expect(black).toEqual([])
  await play()
  focus.update(library(false))
  expect(black).toEqual([])
  focus.update(library(true))
  await play()
  await focus.close()
  expect(black).toEqual([])
  focus.update(library(true))
  expect(vi.getTimerCount()).toBe(0)
  expect(watch).toHaveBeenCalledTimes(2)
})

it('covers at once when it is turned on during a game, and fades only when asked', async () => {
  const focus = create()
  const with_ = (patch: object) => ({ ...library(true), settings: { ...library(true).settings, ...patch } })
  focus.update(with_({ focusFade: false }))
  front(5, GAME)
  await wait(150)
  expect(black).toEqual([2, 3])
  focus.update(with_({ focusMode: false, focusFade: false }))
  expect(faded).toEqual([false, false, false, false])
  focus.update(library(true))
  front(5, GAME)
  await wait(150)
  await focus.close()
  // Nothing can fade any more when the app ends.
  expect(faded.slice(4)).toEqual([true, true, false, false])
})

it('has a shortcut that the user can change or remove, and says when it is taken', async () => {
  const focus = create()
  focus.onChange = vi.fn()
  const use = (settings: object) => focus.update({ ...library(false), settings: { ...library(false).settings, ...settings } })
  use({})
  use({})
  expect(shortcuts.register.mock.calls.map(([keys]) => keys)).toEqual(['Control+Shift+F10'])
  shortcuts.register.mock.calls[0]![1]()
  expect(onToggle).toHaveBeenCalledOnce()
  // The overlay has this one.
  use({ focusShortcut: 'Control+Shift+F9' })
  expect(focus.problem).toContain('overlay')
  expect(shortcuts.unregister).toHaveBeenLastCalledWith('Control+Shift+F10')
  free = false
  use({ focusShortcut: 'F8' })
  expect(focus.problem).toContain('Another program')
  free = true
  use({ focusShortcut: 'F8' })
  expect(focus.problem).toBeUndefined()
  use({ focusShortcut: '' })
  expect(shortcuts.unregister).toHaveBeenLastCalledWith('F8')
  expect(focus.problem).toBeUndefined()
  expect(focus.onChange).toHaveBeenCalledTimes(3)
  await focus.close()
  use({})
  expect(shortcuts.register).toHaveBeenCalledTimes(3)
})

describe('with an app that stays visible', () => {
  const APP = 'C:\\Apps\\app-1.0.5\\Discord.exe'
  const settings = { ...library(true).settings, focusApps: [{ file: 'discord.exe', name: 'Discord' }] }
  const begin = async (): Promise<FocusMode> => {
    const focus = create()
    focus.update({ ...library(true), settings })
    front(5, GAME)
    await wait(0)
    say('windows 1;o 0 180 40 60 60;k 0 110 10 80 80')
    await wait(1300)
    return focus
  }
  it('leaves its window open, but not where another one is in front of it', async () => {
    const focus = await begin()
    expect(tell).toHaveBeenCalledWith('keep 5 discord.exe')
    expect(black).toEqual([2, 3])
    expect(open).toEqual({ 2: [{ x: 10, y: 10, width: 80, height: 30 }, { x: 10, y: 40, width: 70, height: 50 }], 3: [] })
    say('windows 1;k 0 120 10 80 80')
    expect(open[2]).toEqual([{ x: 20, y: 10, width: 80, height: 80 }])
    focus.update({ ...library(true), settings: { ...settings, focusApps: [] } })
    expect(tell).toHaveBeenLastCalledWith('keep 0')
    await wait(150)
    expect(black).toEqual([2, 3])
    expect(open[2]).toEqual([])
  })
  it('covers nothing until it knows where the app is', async () => {
    const focus = create()
    focus.update({ ...library(true), settings })
    front(5, GAME)
    await wait(3000)
    expect(black).toEqual([])
    say('windows 1')
    expect(black).toEqual([2, 3])
    await focus.close()
  })
  it('stays black while the cursor is on the app, and shows the whole monitor as soon as it is on the black', async () => {
    await begin()
    cursor = 2
    at = { x: 50, y: 50 }
    await wait(2000)
    expect(black).toEqual([2, 3])
    at = { x: 5, y: 5 }
    await wait(150)
    expect(black).toEqual([3])
    await wait(2000)
    expect(black).toEqual([3])
    at = { x: 50, y: 50 }
    await wait(1300)
    expect(black).toEqual([3, 2])
  })
  it('stays black while the app is used, until the game is gone or another program is in front', async () => {
    await begin()
    front(7, APP, false)
    await wait(2000)
    expect(black).toEqual([2, 3])
    say('windows 0;k 0 110 10 80 80')
    expect(black).toEqual([])
    expect(tell).toHaveBeenLastCalledWith('keep 0')
    front(5, GAME)
    await wait(0)
    say('windows 1')
    await wait(1300)
    expect(black).toEqual([2, 3])
    front(8, 'C:\\Windows\\notepad.exe', false)
    await wait(0)
    expect(black).toEqual([])
    // The game can also be gone just before the app comes to the front.
    front(5, GAME)
    await wait(0)
    say('windows 1')
    await wait(1300)
    say('windows 0;k 0 110 10 80 80')
    expect(black).toEqual([2, 3])
    front(7, APP, false)
    await wait(0)
    expect(black).toEqual([])
    // Without a game before it, the app starts nothing.
    front(7, APP, false)
    await wait(1300)
    expect(black).toEqual([])
  })
})

it('leaves a game alone that the user left out, also when that changes while it is in front', async () => {
  const focus = create()
  const without = { 'steam:1': { noFocus: true } }
  focus.update(library(true, undefined, without))
  front(5, GAME)
  await wait(3000)
  expect(black).toEqual([])
  focus.update(library(true))
  await wait(3000)
  expect(black).toEqual([2, 3])
  focus.update(library(true, undefined, without))
  await wait(0)
  expect(black).toEqual([])
  await focus.close()
})
