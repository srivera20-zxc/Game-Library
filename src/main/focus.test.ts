import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FocusMode, type Monitor } from './focus'
import type { Game } from '../shared/types'
import { parseNews, type News } from './overlay/sources'

const GAME = 'D:\\Games\\Fake Game\\bin\\game.exe'
let monitors: Monitor[]
let cursor: number
let black: number[]
let hear: (news: News) => void
let ends: () => void
const stop = vi.fn(async () => undefined)
const watch = vi.fn((onNews: (news: News) => void, onEnd: () => void) => {
  hear = onNews
  ends = onEnd
  return { stop }
})
const findFiles = vi.fn(async (game: Game) => ({ folders: [`${game.installPath!.toLowerCase()}\\`], programs: ['game.exe'] }))
const game = (id: string, installPath: string, more: Partial<Game> = {}): Game => ({ id, store: 'steam', storeGameId: '1', title: 'Fake Game', access: 'owned', installed: true, installPath, ...more })
const library = (focusMode: boolean, games = [game('steam:1', 'D:\\Games\\Fake Game')], userData = {}) => ({ games, userData, settings: { market: 'US', language: 'en-us', hdrOffAfter: true, gameLengths: true, focusMode } })
const create = () =>
  new FocusMode({
    watch, findFiles,
    screen: { monitors: () => monitors, monitorOf: ({ x }) => (x < 100 ? 1 : 2), cursorOn: () => cursor },
    cover: ({ id }) => {
      black.push(id)
      return () => void (black = black.filter((one) => one !== id))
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
  monitors = [1, 2, 3].map((id) => ({ id, bounds: { x: id * 100 - 100, y: 0, width: 100, height: 100 } }))
  cursor = 1
  black = []
})
afterEach(() => vi.useRealTimers())

it('covers the other monitors once a game has been in front for a moment, and clears them at once after it', async () => {
  const focus = create()
  focus.update(library(true))
  front(5, GAME)
  await wait(800)
  expect(black).toEqual([])
  await wait(500)
  expect(black).toEqual([2, 3])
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
