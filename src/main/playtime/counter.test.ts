import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Game } from '../../shared/types'
import { HdrController } from '../hdr/controller'
import type { GameFiles } from '../hdr/game-files'
import type { Display, Helper } from '../hdr/helper'
import { createProcessSource } from '../hdr/processes'
import type { Run } from '../providers/system'
import { PlaytimeCounter } from './counter'
import { emptyPlaytime, parsePlaytime, type PlaytimeRecord } from './record'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

const game = (id: string, extra: Partial<Game> = {}): Game => ({ id: `xbox:${id}`, store: 'xbox', storeGameId: id, title: id, access: 'gamepass', installed: true, ...extra })
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

/** A PC that exists only in this test, with the output of the real Windows tools. */
class FakePc {
  programs = [{ pid: 4, name: 'System' }]
  /** Every tool that was started. */
  asked: string[] = []
  broken = false
  /** What the user added to the clock of Windows. */
  clock = 0
  on: boolean | undefined
  saved: PlaytimeRecord = emptyPlaytime()
  changes = 0
  private pid = 100

  open(name: string): number {
    this.programs.push({ pid: ++this.pid, name })
    return this.pid
  }

  stop(...pids: number[]): void {
    this.programs = this.programs.filter(({ pid }) => !pids.includes(pid))
  }

  run: Run = async (file) => {
    this.asked.push(file)
    if (file === 'reg.exe') return ''
    if (this.broken) throw new Error('busy')
    if (file === 'tasklist.exe') return this.programs.map(({ pid, name }) => `"${name}","${pid}","Console","1","9 K"`).join('\r\n')
    return this.programs.map(({ pid, name }) => `>player  console  1  ${pid}  ${name.length > 15 ? `${name.toLowerCase().slice(0, 12)}...` : name.toLowerCase()}`).join('\r\n')
  }

  findFiles = async ({ id }: Pick<Game, 'id'>): Promise<GameFiles> => {
    const name = id.split(':')[1]!
    return { folders: [], programs: name === 'Hidden' ? ['gamelaunchhelper.exe'] : ['gamelaunchhelper.exe', `${name}.exe`, `${name}-Win64-Shipping.exe`] }
  }

  async start(): Promise<PlaytimeCounter> {
    const counter = await PlaytimeCounter.open({
      file: {
        load: async () => parsePlaytime(JSON.parse(JSON.stringify(this.saved)))!,
        save: async (record) => void (this.saved = JSON.parse(JSON.stringify(record)) as PlaytimeRecord)
      },
      settings: () => (this.on === undefined ? {} : { countPlaytime: this.on }),
      programs: createProcessSource(this.run),
      findFiles: this.findFiles,
      now: () => Date.now() + this.clock,
      steady: () => Date.now()
    })
    counter.onChange = () => this.changes++
    counter.start()
    await pass(0)
    return counter
  }
}

describe('PlaytimeCounter', () => {
  let pc: FakePc
  beforeEach(() => {
    vi.useFakeTimers()
    pc = new FakePc()
  })
  afterEach(() => vi.useRealTimers())

  const minutes = (counter: PlaytimeCounter, id = 'Copper'): number | undefined => counter.fill([game(id)])[0]!.playtimeMinutes
  async function play(counter: PlaytimeCounter, id = 'Copper', name = `${id}.exe`): Promise<number> {
    await counter.beforeLaunch(game(id))
    await pass(2 * SECOND)
    const pid = pc.open(name)
    await pass(10 * SECOND)
    return pid
  }

  it('counts a game until it closes, and says since when', async () => {
    vi.setSystemTime('2026-01-01T12:00:00Z')
    const counter = await pc.start()
    const at = new Date().toISOString()
    const pid = await play(counter, 'Copper', 'Copper-Win64-Shipping.exe')
    expect(counter.fill([game('Copper')])[0]).toMatchObject({ lastPlayedAt: expect.stringContaining(at.slice(0, 15)) })
    expect(minutes(counter)).toBeUndefined()
    await pass(10 * MINUTE - 10 * SECOND)
    pc.stop(pid)
    await pass(MINUTE)
    expect(minutes(counter)).toBe(10)
    expect(counter.gameOpen).toBe(false)
    expect(counter.fill([game('Copper')])[0]!.countedSince).toBe(pc.saved.times['xbox:Copper']!.since)
    expect(pc.saved.games).toEqual([])
    // Nothing is asked when no game is open.
    pc.asked = []
    await pass(HOUR)
    expect(pc.asked).toEqual([])

    pc.stop(await play(counter))
    await pass(MINUTE)
    pc.stop(await play(counter).then(async (again) => (await pass(20 * MINUTE), again)))
    await pass(MINUTE)
    expect(minutes(counter)).toBe(30)
    expect(pc.asked).not.toContain('reg.exe')
  })

  it('adds nothing for a game that never starts, even when its Xbox starter ran', async () => {
    const counter = await pc.start()
    await counter.beforeLaunch(game('Copper'))
    pc.open('gamelaunchhelper.exe')
    await pass(4 * MINUTE)
    expect(counter.gameOpen).toBe(true)
    await pass(2 * MINUTE)
    expect(counter.gameOpen).toBe(false)
    expect(counter.count).toBe(0)
    expect(pc.saved).toEqual(emptyPlaytime())
  })

  it('gives a game that it cannot recognise a date, but no hours, and takes it back when the launcher did not open', async () => {
    const counter = await pc.start()
    const failed = await counter.beforeLaunch(game('Hidden'))
    await pass(0)
    expect(counter.count).toBe(1)
    await failed.cancel()
    expect(counter.count).toBe(0)
    await counter.beforeLaunch(game('Hidden'))
    await pass(HOUR)
    const [filled] = counter.fill([game('Hidden')])
    expect(filled!.lastPlayedAt).toBeDefined()
    expect([filled!.playtimeMinutes, filled!.countedSince]).toEqual([undefined, undefined])
    expect(counter.gameOpen).toBe(false)
  })

  it('forgets a launch that failed, also before the files of the game are known', async () => {
    const counter = await pc.start()
    const early = await counter.beforeLaunch(game('Copper'))
    void early.cancel()
    await pass(0)
    expect(counter.gameOpen).toBe(false)
    const late = await counter.beforeLaunch(game('Copper'))
    await pass(SECOND)
    await late.cancel()
    expect(counter.gameOpen).toBe(false)
  })

  it('does not count time while the PC sleeps', async () => {
    const counter = await pc.start()
    const pid = await play(counter)
    await pass(5 * MINUTE)
    vi.setSystemTime(Date.now() + 8 * HOUR)
    await pass(5 * MINUTE)
    pc.stop(pid)
    await pass(MINUTE)
    expect(minutes(counter)).toBe(10)
  })

  it.each([3 * HOUR, -3 * HOUR])('counts the same when the clock is changed by %d', async (change) => {
    const counter = await pc.start()
    const pid = await play(counter)
    await pass(5 * MINUTE)
    pc.clock = change
    await pass(5 * MINUTE)
    pc.stop(pid)
    await pass(MINUTE)
    expect(minutes(counter)).toBe(10)
    expect(counter.gameOpen).toBe(false)
  })

  it('keeps the time until the app closed, and goes on when the game still runs', async () => {
    const first = await pc.start()
    const pid = await play(first)
    await pass(10 * MINUTE)
    await first.close()
    await pass(3 * HOUR)
    const second = await pc.start()
    expect(second.gameOpen).toBe(true)
    expect(minutes(second)).toBe(10)
    await pass(5 * MINUTE)
    pc.stop(pid)
    await pass(MINUTE)
    expect(minutes(second)).toBe(15)
  })

  it('does not go on with another run of the game after a restart', async () => {
    const first = await pc.start()
    const pid = await play(first)
    await pass(10 * MINUTE)
    await first.close()
    pc.stop(pid)
    pc.open('Copper.exe')
    const second = await pc.start()
    await pass(HOUR)
    expect(second.gameOpen).toBe(false)
    expect(minutes(second)).toBe(10)
  })

  it('loses at most a few minutes when the app crashes', async () => {
    const crashed = await pc.start()
    await play(crashed)
    await pass(59 * MINUTE)
    // Only what is on disk is left.
    const counter = await PlaytimeCounter.open({ file: { load: async () => pc.saved, save: async () => undefined }, settings: () => ({}) })
    expect(minutes(counter)).toBeGreaterThanOrEqual(56)
  })

  it('counts a game once when it is started twice', async () => {
    const counter = await pc.start()
    const pid = await play(counter)
    pc.asked = []
    await counter.beforeLaunch(game('Copper'))
    expect(pc.asked).toEqual([])
    const other = pc.open('Copper.exe')
    await pass(10 * MINUTE)
    pc.stop(pid, other)
    await pass(MINUTE)
    expect(minutes(counter)).toBe(10)
  })

  it('counts again when Play is pressed right after the game closed', async () => {
    const counter = await pc.start()
    pc.stop(await play(counter).then(async (pid) => (await pass(5 * MINUTE), pid)))
    await pass(10 * SECOND)
    await counter.beforeLaunch(game('Copper'))
    await pass(MINUTE)
    const pid = pc.open('Copper.exe')
    await pass(5 * MINUTE)
    pc.stop(pid)
    await pass(MINUTE)
    expect(minutes(counter)).toBe(10)
  })

  it('counts two games at the same time, and not a program that was open before', async () => {
    const counter = await pc.start()
    const before = pc.open('Silver.exe')
    await play(counter)
    await counter.beforeLaunch(game('Silver'))
    await pass(6 * MINUTE)
    expect(minutes(counter, 'Silver')).toBeUndefined()
    pc.stop(before)
    await play(counter, 'Silver')
    await pass(6 * MINUTE)
    expect(minutes(counter, 'Silver')).toBe(6)
    expect(minutes(counter)).toBe(12)
  })

  it('follows a launcher that hands over to the game', async () => {
    const counter = await pc.start()
    pc.stop(await play(counter))
    await pass(30 * SECOND)
    const pid = pc.open('Copper-Win64-Shipping.exe')
    await pass(10 * MINUTE)
    pc.stop(pid)
    await pass(MINUTE)
    expect(minutes(counter)).toBe(10)
  })

  it('does not take a failed question for a closed game', async () => {
    const counter = await pc.start()
    await play(counter)
    await pass(5 * MINUTE)
    pc.broken = true
    await pass(5 * MINUTE)
    expect(counter.gameOpen).toBe(true)
    pc.broken = false
    await pass(5 * MINUTE)
    expect(minutes(counter)).toBeGreaterThanOrEqual(9)
  })

  it('opens the game when Windows does not answer', async () => {
    const counter = await pc.start()
    pc.run = () => new Promise(() => undefined)
    const slow = await PlaytimeCounter.open({ file: { load: async () => emptyPlaytime(), save: async () => undefined }, settings: () => ({}), programs: createProcessSource(pc.run), findFiles: pc.findFiles })
    let ready = false
    void slow.beforeLaunch(game('Copper')).then(() => (ready = true))
    await pass(SECOND)
    expect(ready).toBe(true)
    expect(counter.gameOpen).toBe(false)
  })

  it('asks Windows for nothing while the switch is off, and stops when it is turned off during a game', async () => {
    pc.on = false
    const counter = await pc.start()
    await play(counter)
    await pass(MINUTE)
    expect(pc.asked).toEqual([])
    pc.stop(101)
    pc.on = true
    await play(counter)
    await pass(10 * MINUTE)
    pc.on = false
    pc.asked = []
    await pass(HOUR)
    expect(pc.asked).toEqual([])
    expect(minutes(counter)).toBe(10)
    expect(pc.saved.games).toEqual([])
  })

  it('leaves games alone whose store gives hours, and never adds the two up', async () => {
    const counter = await pc.start()
    await counter.beforeLaunch(game('Copper', { playtimeMinutes: 0 }))
    expect(pc.asked).toEqual([])
    await play(counter)
    await pass(10 * MINUTE)
    const known = game('Copper', { playtimeMinutes: 200, lastPlayedAt: '2020-01-01T00:00:00.000Z' })
    expect(counter.fill([known])).toEqual([known])
    expect(counter.fill([game('Copper', { lastPlayedAt: '2020-01-01T00:00:00.000Z' })])[0]!.lastPlayedAt).not.toContain('2020')
    expect(counter.fill([game('Copper', { lastPlayedAt: '2099-01-01T00:00:00.000Z' })])[0]!.lastPlayedAt).toContain('2099')
  })

  it('deletes the numbers for good, also of a game that is open', async () => {
    const counter = await pc.start()
    await play(counter)
    await pass(10 * MINUTE)
    await counter.clear()
    await pass(HOUR)
    expect(counter.count).toBe(0)
    expect(pc.saved).toEqual(emptyPlaytime())
    expect(minutes(await pc.start())).toBeUndefined()
  })

  it('tells the interface about the first sight and the end, not about every look', async () => {
    const counter = await pc.start()
    const pid = await play(counter)
    await pass(HOUR)
    expect(pc.changes).toBe(1)
    pc.stop(pid)
    await pass(MINUTE)
    expect(pc.changes).toBe(2)
  })

  describe('together with HDR', () => {
    /** The real controller and process source, on the same fake PC. */
    async function both(counting: boolean) {
      const display: Display = { id: 'tv', name: 'TV', main: true, hdr: 'off', size: '3840x2160' }
      let helpers = 0
      const openHelper = (): Helper => {
        helpers++
        return {
          displays: async () => [{ ...display }],
          processes: async () => pc.programs.map((one) => ({ ...one, path: `C:\\${one.name}` })),
          setHdr: async (_id, on) => void (display.hdr = on ? 'on' : 'off'),
          close: () => undefined
        }
      }
      pc.on = counting
      const counter = await pc.start()
      const hdr = new HdrController({
        screen: { main: () => ({ id: 1, hdr: display.hdr === 'on' }), hdr: () => display.hdr === 'on', onChange: () => () => undefined },
        settings: () => ({ hdrOffAfter: true }),
        file: { load: async () => null, save: async () => undefined },
        openHelper,
        processes: createProcessSource(pc.run, (list, full) => counter.hear(list, full)),
        findFiles: pc.findFiles
      })
      await hdr.beforeLaunch(game('Copper'), true)
      await counter.beforeLaunch(game('Copper'))
      pc.asked = []
      await pass(2 * SECOND)
      const pid = pc.open('Copper-Win64-Shipping.exe')
      await pass(HOUR)
      const lists = pc.asked.filter((file) => file !== 'reg.exe')
      expect(helpers).toBe(1)
      pc.stop(pid)
      await pass(MINUTE)
      expect(display.hdr).toBe('off')
      return { lists, counter }
    }

    it('asks Windows exactly as often as HDR alone, and still counts', async () => {
      const alone = await both(false)
      pc = new FakePc()
      const together = await both(true)
      expect(together.lists).toEqual(alone.lists)
      expect(minutes(together.counter)).toBe(60)
    })
  })
})

describe('watching for something that is to run after a game', () => {
  let pc: FakePc
  const closed: string[] = []
  const start = async (): Promise<PlaytimeCounter> => {
    const counter = await pc.start()
    counter.onClosed = (id) => closed.push(id)
    counter.onUnseen = (id) => closed.push(`unseen ${id}`)
    return counter
  }
  beforeEach(() => {
    vi.useFakeTimers()
    pc = new FakePc()
    closed.length = 0
  })
  afterEach(() => vi.useRealTimers())

  it('says once that a game has closed, and counts hours as before', async () => {
    const counter = await start()
    await counter.beforeLaunch(game('Copper'), true)
    expect(counter.isWatching('xbox:Copper')).toBe(true)
    await pass(SECOND)
    const pid = pc.open('Copper.exe')
    await pass(10 * MINUTE)
    expect(closed).toEqual([])
    pc.stop(pid)
    await pass(MINUTE)
    expect(closed).toEqual(['xbox:Copper'])
    await pass(HOUR)
    expect(closed).toHaveLength(1)
    expect(counter.fill([game('Copper')])[0]!.playtimeMinutes).toBe(10)
  })

  it('works without counting: when the store gives the hours, or the user turned it off', async () => {
    for (const own of [{ playtimeMinutes: 5 }, {}]) {
      pc = new FakePc()
      closed.length = 0
      pc.on = 'playtimeMinutes' in own
      const counter = await start()
      await counter.beforeLaunch(game('Copper', own), true)
      await pass(SECOND)
      const pid = pc.open('Copper.exe')
      await pass(10 * MINUTE)
      pc.stop(pid)
      await pass(MINUTE)
      expect(closed).toEqual(['xbox:Copper'])
      expect(pc.saved).toEqual(emptyPlaytime())
      expect(counter.gameOpen).toBe(false)
    }
  })

  it('goes on when counting is turned off or cleared during the game, and other games are let go', async () => {
    const counter = await start()
    await counter.beforeLaunch(game('Copper'), true)
    await counter.beforeLaunch(game('Tin'))
    const pids = [pc.open('Copper.exe'), pc.open('Tin.exe')]
    await pass(5 * MINUTE)
    pc.on = false
    await pass(MINUTE)
    expect(pc.saved.games.map(({ id }) => id)).toEqual(['xbox:Copper'])
    await counter.clear()
    pc.stop(...pids)
    await pass(MINUTE)
    expect(closed).toEqual(['xbox:Copper'])
    expect(pc.saved).toEqual(emptyPlaytime())
  })

  it('goes on after a restart, whether the game is still open or not', async () => {
    const first = await start()
    await first.beforeLaunch(game('Copper'), true)
    await first.beforeLaunch(game('Tin'), true)
    const [copper, tin] = [pc.open('Copper.exe'), pc.open('Tin.exe')]
    await pass(MINUTE)
    await first.close()
    pc.stop(copper)
    const next = await PlaytimeCounter.open({ file: { load: async () => parsePlaytime(JSON.parse(JSON.stringify(pc.saved)))!, save: async () => undefined }, settings: () => ({}), programs: createProcessSource(pc.run), findFiles: pc.findFiles, now: () => Date.now(), steady: () => Date.now() })
    next.onClosed = (id, at) => closed.push(`${id} ${Date.now() - at < 5 * MINUTE}`)
    expect(next.isWatching('xbox:Copper')).toBe(true)
    next.start()
    await pass(0)
    expect(closed).toEqual(['xbox:Copper true'])
    pc.stop(tin)
    await pass(MINUTE)
    expect(closed).toEqual(['xbox:Copper true', 'xbox:Tin true'])
  })

  it('says so for a game that never starts, and at once for one that it cannot recognise', async () => {
    const counter = await start()
    await counter.beforeLaunch(game('Copper'), true)
    await pass(6 * MINUTE)
    expect(closed).toEqual(['xbox:Copper'])
    await counter.beforeLaunch(game('Hidden'), true)
    await pass(0)
    expect(closed).toEqual(['xbox:Copper', 'unseen xbox:Hidden'])
    const failed = await counter.beforeLaunch(game('Tin'), true)
    await failed.cancel()
    await pass(HOUR)
    expect(closed).toHaveLength(2)
  })

  it('starts for a game that is already followed, and asks Windows no more often', async () => {
    const counter = await start()
    await counter.beforeLaunch(game('Copper'))
    const pid = pc.open('Copper.exe')
    await pass(MINUTE)
    pc.asked = []
    await pass(MINUTE)
    const before = pc.asked.length
    await counter.beforeLaunch(game('Copper'), true)
    pc.asked = []
    await pass(MINUTE)
    expect(pc.asked).toHaveLength(before)
    pc.stop(pid)
    await pass(MINUTE)
    expect(closed).toEqual(['xbox:Copper'])
  })
})

it('refuses saved numbers of another shape', () => {
  const time = { ms: 5, lastPlayedAt: '2026-01-01T00:00:00.000Z' }
  expect(parsePlaytime({ times: { 'xbox:A': time }, games: [] })).toEqual({ times: { 'xbox:A': time }, games: [] })
  for (const bad of [null, {}, { times: { nonsense: time }, games: [] }, { times: { 'xbox:A': { ...time, ms: -1 } }, games: [] }, { times: { 'xbox:A': { ...time, lastPlayedAt: 'x' } }, games: [] }, { times: {}, games: [{}] }]) {
    expect(parsePlaytime(bad)).toBeUndefined()
  }
})

it('moves counted hours to another id', async () => {
  const time = (ms: number, day: string) => ({ ms, lastPlayedAt: `2026-01-0${day}T00:00:00.000Z`, since: `2026-01-0${day}T00:00:00.000Z` })
  let saved: unknown
  const counter = await PlaytimeCounter.open({ file: { load: async () => ({ times: { 'ea:1': time(5, '3'), 'epic:1': time(2, '1') }, games: [] }), save: async (record) => void (saved = record) }, settings: () => ({}) })
  counter.move('ea:1', 'epic:1')
  counter.move('ea:1', 'epic:1')
  expect(saved).toEqual({ times: { 'epic:1': { ms: 7, lastPlayedAt: time(5, '3').lastPlayedAt, since: time(2, '1').since } }, games: [] })
})
