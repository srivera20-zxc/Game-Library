import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COUNTDOWN_MS, HdrController, NOTES, OFFER_MS } from './controller'
import type { GameFiles } from './game-files'
import { HelperGone, Refused, type Display, type HdrMode, type Helper, type Process } from './helper'
import { parseHdrRecord, type HdrRecord } from './record'

const SECOND = 1_000
const MINUTE = 60 * SECOND

/** A PC that exists only in this test. No real display or program is touched. */
class FakePc {
  displays: Display[] = [
    { id: 'tv', name: 'TV', main: true, hdr: 'off', size: '3840x2160' },
    { id: 'side', name: 'Side', main: false, hdr: 'off', size: '1920x1080' }
  ]
  programs: Process[] = [{ pid: 1, name: 'wallpaper64.exe', path: 'C:\\Steam\\common\\wallpaper_engine\\wallpaper64.exe' }]
  /** Every switch that Windows received, for example `tv on`. */
  switches: string[] = []
  switchTakesMs = 200
  refuses = false
  helperBlocked = false
  hangs = false
  openHelpers = 0
  helpersStarted = 0
  settings = { hdrOffAfter: true }
  /** Whether the app's window is open. */
  seen = false
  /** Whether that window has the focus. */
  inFront = false
  /** What Electron still says about the main display, when that is behind. */
  electronSays?: boolean
  /** A Steam game that this app did not start. */
  steamGameOpen = false
  saved: HdrRecord | null = null
  /** Hears about Steam's game, while the app listens. */
  tellSteam?: (app: number) => void
  private listeners = new Set<() => void>()
  private pid = 100

  display(id: string): Display {
    return this.displays.find((one) => one.id === id)!
  }

  change(id: string, hdr: HdrMode): void {
    this.display(id).hdr = hdr
    for (const listener of this.listeners) listener()
  }

  makeMain(id: string): void {
    for (const one of this.displays) one.main = one.id === id
    for (const listener of this.listeners) listener()
  }

  run(game: string, name = `${game}.exe`): number {
    this.programs.push({ pid: ++this.pid, name, path: `C:\\Games\\${game}\\bin\\${name}` })
    return this.pid
  }

  stop(pid: number): void {
    this.programs = this.programs.filter((one) => one.pid !== pid)
  }

  private openHelper = (): Helper => {
    this.openHelpers++
    this.helpersStarted++
    let open = true
    let rejectAll: () => void = () => undefined
    const gone = new Promise<never>((_, reject) => (rejectAll = () => reject(new HelperGone())))
    gone.catch(() => undefined)
    const answer = <T,>(work: () => T): Promise<T> => {
      if (this.helperBlocked || !open) return Promise.reject(new HelperGone())
      if (this.hangs) return gone
      return Promise.race([gone, Promise.resolve().then(work)])
    }
    return {
      displays: () => answer(() => this.displays.map((one) => ({ ...one }))),
      processes: () => answer(() => [...this.programs]),
      setHdr: (id, on) =>
        answer(() => {
          if (this.refuses) throw new Refused('set 5')
          this.switches.push(`${id} ${on ? 'on' : 'off'}`)
          setTimeout(() => this.change(id, on ? 'on' : 'off'), this.switchTakesMs)
        }),
      close: () => {
        if (open) this.openHelpers--
        open = false
        rejectAll()
      }
    }
  }

  start(): HdrController {
    const number = (id: string): number => this.displays.findIndex((one) => one.id === id)
    const controller = new HdrController({
      screen: {
        main: () => {
          const main = this.displays.find((one) => one.main)!
          return { id: number(main.id), hdr: this.electronSays ?? main.hdr === 'on' }
        },
        hdr: (id) => this.displays[id] && this.displays[id].hdr === 'on',
        onChange: (listener) => {
          this.listeners.add(listener)
          return () => void this.listeners.delete(listener)
        }
      },
      settings: () => this.settings,
      isSeen: () => this.seen,
      isInFront: () => this.inFront,
      file: {
        load: async () => parseHdrRecord(JSON.parse(JSON.stringify(this.saved))) ?? null,
        save: async (record) => void (this.saved = JSON.parse(JSON.stringify(record)) as HdrRecord | null)
      },
      openHelper: this.openHelper,
      watchSteam: (onApp) => {
        this.tellSteam = onApp
        onApp(this.steamGameOpen ? 570 : 0)
        return { stop: async () => void (this.tellSteam = undefined) }
      },
      processes: {
        // Like tasklist, without paths.
        steamGameOpen: async () => this.steamGameOpen,
        list: async () => this.programs.map(({ pid, name }) => ({ pid, name })),
        alive: async (known) => known.filter(({ pid }) => this.programs.some((one) => one.pid === pid))
      },
      findFiles: async ({ id }): Promise<GameFiles> =>
        id === 'steam:unknown' ? { folders: [], programs: [] } : { folders: [`c:\\games\\${id}\\`], programs: [`${id}.exe`, 'start.exe'] }
    })
    return controller
  }
}

const game = (id: string) => ({ id, store: 'steam' as const, installPath: `C:\\Games\\${id}` })
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
/** Runs the clock until a promise settles. */
async function settle<T>(promise: Promise<T>, ms = 5 * SECOND): Promise<T> {
  await pass(ms)
  return promise
}

describe('HdrController', () => {
  let pc: FakePc
  beforeEach(() => {
    vi.useFakeTimers()
    pc = new FakePc()
  })
  afterEach(() => vi.useRealTimers())

  /** Presses Play and lets the game open. */
  async function play(hdr: HdrController, id: string): Promise<number> {
    await settle(hdr.beforeLaunch(game(id), true))
    const pid = pc.run(id)
    await pass(10 * SECOND)
    return pid
  }

  /** Long enough not to look like a launcher that hands over to the game. */
  async function playLong(hdr: HdrController, id: string): Promise<number> {
    const pid = await play(hdr, id)
    await pass(6 * MINUTE)
    return pid
  }

  it('leaves HDR alone when it was already on, without starting the helper', async () => {
    pc.display('tv').hdr = 'on'
    const hdr = pc.start()
    expect((await hdr.beforeLaunch(game('a'), true)).note).toBeUndefined()
    const pid = pc.run('a')
    await pass(MINUTE)
    pc.stop(pid)
    await pass(10 * MINUTE)
    expect(pc.switches).toEqual([])
    expect(pc.helpersStarted).toBe(0)
  })

  it('turns HDR on for the main display only, and off after the game closes', async () => {
    const hdr = pc.start()
    let ready = false
    void hdr.beforeLaunch(game('a'), true).then(() => (ready = true))
    await pass(100)
    expect(ready).toBe(false)
    await pass(300)
    expect(ready).toBe(true)
    expect(pc.display('tv').hdr).toBe('on')
    const pid = pc.run('a')
    await pass(3 * 60 * MINUTE)
    expect(pc.switches).toEqual(['tv on'])
    expect(hdr.getState()).toMatchObject({ mainDisplay: 'on', turnedOn: true })
    pc.stop(pid)
    await pass(MINUTE)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
    expect(pc.saved).toBeNull()
    expect(hdr.getState()).toEqual({ mainDisplay: 'off', turnedOn: false, offSince: expect.any(Number) })
  })

  it('has no helper open when the launcher starts or while the game runs', async () => {
    const hdr = pc.start()
    await settle(hdr.beforeLaunch(game('a'), true))
    expect(pc.openHelpers).toBe(0)
    pc.run('a')
    await pass(20 * MINUTE)
    expect(pc.openHelpers).toBe(0)
    expect(pc.helpersStarted).toBe(1)
  })

  describe('the countdown while the app is seen', () => {
    /** Until it starts counting. */
    async function closed(id = 'a'): Promise<HdrController> {
      pc.seen = true
      const hdr = pc.start()
      pc.stop(await playLong(hdr, id))
      for (let i = 0; i < 60 && hdr.getState().offAt === undefined; i++) await pass(100)
      expect(hdr.getState().offAt! - Date.now()).toBeGreaterThan(COUNTDOWN_MS - SECOND)
      expect(pc.switches).toEqual(['tv on'])
      return hdr
    }

    it('turns HDR off when nobody answers', async () => {
      const hdr = await closed()
      await pass(COUNTDOWN_MS - SECOND)
      expect(pc.switches).toEqual(['tv on'])
      await pass(2 * SECOND)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
      expect(hdr.getState()).toEqual({ mainDisplay: 'off', turnedOn: false, offSince: expect.any(Number) })
      expect(await settle(hdr.answer(true))).toMatchObject({ ok: false })
    })

    it('starts within 3 seconds of the close, so HDR is off within 7', async () => {
      pc.seen = true
      const hdr = pc.start()
      pc.stop(await playLong(hdr, 'a'))
      await pass(3.1 * SECOND)
      expect(hdr.getState().offAt).toBeDefined()
      await pass(3.9 * SECOND)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it.each([0.5, 1.5, 2.8])('stops when the game opens again after %s seconds', async (after) => {
      const hdr = await closed()
      await pass(after * SECOND)
      const pid = pc.run('a')
      await pass(5 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      expect(hdr.getState()).toEqual({ mainDisplay: 'on', turnedOn: true })
      pc.stop(pid)
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('says nothing yet after a run so short that it may be a launcher', async () => {
      pc.seen = true
      const hdr = pc.start()
      pc.stop(await play(hdr, 'a'))
      await pass(20 * SECOND)
      expect(hdr.getState().offAt).toBeUndefined()
      await pass(20 * SECOND)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('waits for the other game that is still open', async () => {
      pc.seen = true
      const hdr = pc.start()
      const first = await playLong(hdr, 'a')
      const second = await playLong(hdr, 'b')
      pc.stop(first)
      await pass(MINUTE)
      expect(hdr.getState().offAt).toBeUndefined()
      pc.stop(second)
      await pass(8 * SECOND)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('keeps HDR on when told to', async () => {
      const hdr = await closed()
      expect(await settle(hdr.answer(true))).toEqual({ ok: true })
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      expect(hdr.getState()).toEqual({ mainDisplay: 'on', turnedOn: true })
    })

    it('keeps it only that once: the next game with HDR counts down again', async () => {
      const hdr = await closed()
      await settle(hdr.answer(true))
      // One without HDR changes nothing.
      await settle(hdr.beforeLaunch(game('plain'), false))
      pc.stop(pc.run('plain'))
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      pc.stop(await playLong(hdr, 'b'))
      await pass(3.1 * SECOND)
      expect(hdr.getState().offAt).toBeDefined()
      await pass(5 * SECOND)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('remembers that after a restart, and lets go when the user turns HDR off', async () => {
      const hdr = await closed()
      await settle(hdr.answer(true))
      await hdr.close()
      const again = pc.start()
      await again.start()
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      expect(again.getState()).toEqual({ mainDisplay: 'on', turnedOn: true })
      pc.change('tv', 'off')
      await pass(5 * SECOND)
      expect(pc.saved).toBeNull()
    })

    it('stays kept when the next game cannot be opened', async () => {
      const hdr = await closed()
      await settle(hdr.answer(true))
      const launch = await settle(hdr.beforeLaunch(game('b'), true))
      await settle(launch.cancel())
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
    })

    it('turns HDR off at once when told to, or when the app is closed', async () => {
      const hdr = await closed()
      expect(await settle(hdr.answer(false), SECOND)).toEqual({ ok: true })
      expect(pc.switches).toEqual(['tv on', 'tv off'])
      pc.switches = []
      const next = await closed('b')
      await settle(next.close(), SECOND)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('goes on with HDR when the next game wants it, without a switch', async () => {
      const hdr = await closed()
      const pid = await play(hdr, 'b')
      await pass(6 * MINUTE)
      expect(hdr.getState()).toEqual({ mainDisplay: 'on', turnedOn: true })
      expect(pc.switches).toEqual(['tv on'])
      pc.stop(pid)
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('turns HDR off before a game that does not want it', async () => {
      const hdr = await closed()
      await settle(hdr.beforeLaunch(game('b'), false), SECOND)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
      expect(hdr.getState().offAt).toBeUndefined()
    })

    it('stops when the next game cannot be followed, or the user turns HDR off', async () => {
      const hdr = await closed()
      expect((await settle(hdr.beforeLaunch(game('steam:unknown'), true))).note).toBe(NOTES.staysOn)
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      pc.display('tv').hdr = 'off'
      pc.switches = []
      const next = await closed('b')
      pc.change('tv', 'off')
      await pass(3 * SECOND)
      expect(next.getState()).toEqual({ mainDisplay: 'off', turnedOn: false })
    })

    it('does not count when the setting keeps HDR on', async () => {
      pc.settings.hdrOffAfter = false
      pc.seen = true
      const hdr = pc.start()
      pc.stop(await play(hdr, 'a'))
      await pass(MINUTE)
      expect(hdr.getState()).toEqual({ mainDisplay: 'on', turnedOn: false })
    })
  })

  describe('the offer to turn HDR back on', () => {
    async function off(): Promise<HdrController> {
      const hdr = pc.start()
      pc.stop(await playLong(hdr, 'a'))
      for (let i = 0; i < 60 && hdr.getState().offSince === undefined; i++) await pass(500)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
      return hdr
    }

    it('turns HDR on until the next game with HDR closes', async () => {
      const hdr = await off()
      await pass(20 * SECOND)
      expect(await settle(hdr.turnBackOn())).toEqual({ ok: true })
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off', 'tv on'])
      expect(hdr.getState()).toEqual({ mainDisplay: 'on', turnedOn: true })
      pc.stop(await playLong(hdr, 'b'))
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off', 'tv on', 'tv off'])
    })

    it('ends after a minute, at the next game, and when the user turns HDR on', async () => {
      const hdr = await off()
      await pass(OFFER_MS)
      expect(hdr.getState().offSince).toBeUndefined()
      expect(await settle(hdr.turnBackOn())).toMatchObject({ ok: false })
      pc.switches = []
      const next = await off()
      pc.change('tv', 'on')
      await pass(3 * SECOND)
      expect(next.getState().offSince).toBeUndefined()
      pc.display('tv').hdr = 'off'
      pc.switches = []
      const last = await off()
      await settle(last.beforeLaunch(game('b'), true))
      expect(last.getState().offSince).toBeUndefined()
    })

    it('says so when Windows refuses, and can be tried again', async () => {
      const hdr = await off()
      pc.refuses = true
      expect(await settle(hdr.turnBackOn())).toEqual({ ok: false, error: NOTES.failed })
      pc.refuses = false
      expect(await settle(hdr.turnBackOn())).toEqual({ ok: true })
    })

    it('is not made to someone who has just turned HDR off', async () => {
      pc.seen = true
      const hdr = pc.start()
      pc.stop(await playLong(hdr, 'a'))
      for (let i = 0; i < 60 && hdr.getState().offAt === undefined; i++) await pass(100)
      await settle(hdr.answer(false))
      expect(hdr.getState()).toEqual({ mainDisplay: 'off', turnedOn: false })
    })
  })

  describe('the switch for HDR by hand', () => {
    const OK = { ok: true }

    it('turns HDR on and off, says so at once, and leaves no record', async () => {
      const hdr = pc.start()
      expect(await settle(hdr.switchByHand(true), SECOND)).toEqual(OK)
      expect(hdr.getState()).toEqual({ mainDisplay: 'on', turnedOn: false })
      expect(await settle(hdr.switchByHand(false), SECOND)).toEqual(OK)
      expect(hdr.getState()).toEqual({ mainDisplay: 'off', turnedOn: false })
      expect(pc.switches).toEqual(['tv on', 'tv off'])
      expect(pc.saved).toBeNull()
      expect(pc.openHelpers).toBe(0)
    })

    it('leaves HDR on after a game when it was turned on by hand before', async () => {
      pc.seen = true
      const hdr = pc.start()
      await settle(hdr.switchByHand(true))
      pc.stop(await playLong(hdr, 'a'))
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      expect(hdr.getState()).toEqual({ mainDisplay: 'on', turnedOn: false })
    })

    it('stays off when turned off during a game, and nothing happens when the game closes', async () => {
      pc.seen = true
      const hdr = pc.start()
      const pid = await playLong(hdr, 'a')
      expect(await settle(hdr.switchByHand(false))).toEqual(OK)
      expect(pc.saved).toBeNull()
      const states: (number | undefined)[] = []
      hdr.onChange = () => void states.push(hdr.getState().offAt, hdr.getState().offSince)
      pc.stop(pid)
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
      expect(states.filter(Boolean)).toEqual([])
    })

    it('makes HDR the user\'s when they turn it off and on during the game, also after a restart', async () => {
      pc.seen = true
      const hdr = pc.start()
      const pid = await playLong(hdr, 'a')
      await settle(hdr.switchByHand(false))
      await settle(hdr.switchByHand(true))
      expect(pc.saved).toBeNull()
      await hdr.close()
      const again = pc.start()
      await again.start()
      pc.stop(pid)
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off', 'tv on'])
      expect(again.getState()).toEqual({ mainDisplay: 'on', turnedOn: false })
    })

    it('takes over HDR that a running game turned on, without a switch', async () => {
      const hdr = pc.start()
      const pid = await playLong(hdr, 'a')
      expect(await settle(hdr.switchByHand(true))).toEqual(OK)
      expect(pc.saved).toBeNull()
      pc.stop(pid)
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
    })

    it.each([[false, ['tv on', 'tv off']], [true, ['tv on']]])('settles the countdown: %s', async (on, switches) => {
      pc.seen = true
      const hdr = pc.start()
      pc.stop(await playLong(hdr, 'a'))
      for (let i = 0; i < 60 && hdr.getState().offAt === undefined; i++) await pass(100)
      await settle(hdr.switchByHand(on), SECOND)
      expect(hdr.getState()).toEqual({ mainDisplay: on ? 'on' : 'off', turnedOn: false })
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(switches)
      expect(pc.saved).toBeNull()
    })

    it('ends the offer to turn HDR back on', async () => {
      const hdr = pc.start()
      pc.stop(await playLong(hdr, 'a'))
      await pass(10 * SECOND)
      expect(hdr.getState().offSince).toBeDefined()
      await settle(hdr.switchByHand(false))
      expect(hdr.getState()).toEqual({ mainDisplay: 'off', turnedOn: false })
    })

    it('ends "kept until the next game" too', async () => {
      pc.seen = true
      const hdr = pc.start()
      pc.stop(await playLong(hdr, 'a'))
      for (let i = 0; i < 60 && hdr.getState().offAt === undefined; i++) await pass(100)
      await settle(hdr.answer(true))
      await settle(hdr.switchByHand(true))
      pc.stop(await playLong(hdr, 'b'))
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
    })

    it('keeps the order of a press and a launch at the same time', async () => {
      const hdr = pc.start()
      // On by hand, then Play: the user's.
      void hdr.switchByHand(true)
      const first = await play(hdr, 'a')
      expect(hdr.getState().turnedOn).toBe(false)
      // Off by hand, then Play: the game turns it on again, and it is the app's.
      void hdr.switchByHand(false)
      const second = await play(hdr, 'b')
      expect(pc.switches).toEqual(['tv on', 'tv off', 'tv on'])
      expect(hdr.getState()).toEqual({ mainDisplay: 'on', turnedOn: true })
      // Play, then off by hand: off.
      const launch = hdr.beforeLaunch(game('c'), true)
      void hdr.switchByHand(false)
      await settle(launch)
      for (const pid of [first, second, pc.run('c')]) pc.stop(pid)
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off', 'tv on', 'tv off'])
      expect(pc.saved).toBeNull()
    })

    it('does nothing for a game without HDR that starts during a press', async () => {
      const hdr = pc.start()
      void hdr.switchByHand(true)
      expect((await settle(hdr.beforeLaunch(game('a'), false))).note).toBeUndefined()
      expect(pc.saved).toBeNull()
      expect(hdr.getState()).toEqual({ mainDisplay: 'on', turnedOn: false })
    })

    it('stays off when the launcher then cannot be opened', async () => {
      const hdr = pc.start()
      const launch = await settle(hdr.beforeLaunch(game('a'), true))
      await settle(hdr.switchByHand(false))
      await settle(hdr.switchByHand(true))
      await settle(launch.cancel())
      expect(pc.switches).toEqual(['tv on', 'tv off', 'tv on'])
    })

    it('goes by Windows when Electron is still behind', async () => {
      pc.display('tv').hdr = 'on'
      pc.electronSays = true
      const hdr = pc.start()
      await settle(hdr.switchByHand(false), 500)
      expect(hdr.getState().mainDisplay).toBe('off')
      await settle(hdr.beforeLaunch(game('a'), true), SECOND)
      expect(pc.switches).toEqual(['tv off', 'tv on'])
    })

    it('leaves another display to the game that holds it', async () => {
      const hdr = pc.start()
      const pid = await playLong(hdr, 'a')
      pc.makeMain('side')
      await pass(5 * SECOND)
      await settle(hdr.switchByHand(true))
      expect(pc.switches).toEqual(['tv on', 'side on'])
      pc.stop(pid)
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'side on', 'tv off'])
      expect(pc.saved).toBeNull()
    })

    it('refuses with the reason on a display without HDR', async () => {
      pc.display('tv').hdr = 'unsupported'
      const hdr = pc.start()
      expect(await settle(hdr.switchByHand(true))).toEqual({ ok: false, error: NOTES.noHdr })
      expect(hdr.getState().mainDisplay).toBe('unsupported')
    })

    it.each<[string, (pc: FakePc) => void, string, string]>([
      ['Windows refuses', (pc) => (pc.refuses = true), NOTES.handOn, 'off'],
      ['the helper is blocked', (pc) => (pc.helperBlocked = true), NOTES.handOn, 'unavailable'],
      ['the helper never answers', (pc) => (pc.hangs = true), NOTES.handOn, 'unavailable'],
      ['the screen does not follow', (pc) => (pc.switchTakesMs = 60 * MINUTE), NOTES.unconfirmed, 'off']
    ])('says so when %s, and works again later', async (_, breaks, error, state) => {
      const hdr = pc.start()
      breaks(pc)
      expect(await settle(hdr.switchByHand(true), 6 * SECOND)).toEqual({ ok: false, error })
      expect(hdr.getState()).toEqual({ mainDisplay: state, turnedOn: false })
      expect(pc.openHelpers).toBe(0)
      Object.assign(pc, { refuses: false, helperBlocked: false, hangs: false, switchTakesMs: 200 })
      expect(await settle(hdr.switchByHand(true))).toEqual(OK)
    })

    it('leaves the countdown when Windows refuses', async () => {
      pc.seen = true
      const hdr = pc.start()
      pc.stop(await playLong(hdr, 'a'))
      for (let i = 0; i < 60 && hdr.getState().offAt === undefined; i++) await pass(100)
      pc.refuses = true
      expect(await settle(hdr.switchByHand(false), 100)).toEqual({ ok: false, error: NOTES.handOff })
      expect(hdr.getState().offAt).toBeDefined()
    })

    it('turns off HDR that Windows is not using, and says when it is not used', async () => {
      pc.display('tv').hdr = 'waiting'
      const hdr = pc.start()
      await settle(hdr.look())
      expect(hdr.getState().mainDisplay).toBe('waiting')
      expect(await settle(hdr.switchByHand(true))).toEqual({ ok: true, note: NOTES.limited })
      expect(pc.switches).toEqual([])
      expect(await settle(hdr.switchByHand(false))).toEqual(OK)
      expect(pc.switches).toEqual(['tv off'])
    })
  })

  describe('a look at what Windows has', () => {
    it('finds what Electron does not say, once for several requests, and changes nothing', async () => {
      pc.display('tv').hdr = 'unsupported'
      const hdr = pc.start()
      expect(hdr.getState().mainDisplay).toBe('off')
      await settle(Promise.all([hdr.look(), hdr.look(), hdr.look()]))
      expect(hdr.getState().mainDisplay).toBe('unsupported')
      expect(pc.helpersStarted).toBe(1)
      expect(pc.openHelpers).toBe(0)
      expect(pc.switches).toEqual([])
    })

    it('says that it does not know when Windows does not answer, until it does', async () => {
      pc.helperBlocked = true
      const hdr = pc.start()
      await settle(hdr.look())
      expect(hdr.getState().mainDisplay).toBe('unavailable')
      // Play still says so once.
      expect((await settle(hdr.beforeLaunch(game('a'), true))).note).toBe(NOTES.failed)
      pc.helperBlocked = false
      await settle(hdr.look())
      expect(hdr.getState().mainDisplay).toBe('off')
    })

    it('shows a change made in Windows at once, also just after a look', async () => {
      const hdr = pc.start()
      await settle(hdr.look())
      pc.change('tv', 'on')
      expect(hdr.getState().mainDisplay).toBe('on')
      pc.change('tv', 'off')
      expect(hdr.getState().mainDisplay).toBe('off')
    })

    it('does not hold up a launch', async () => {
      pc.hangs = true
      const hdr = pc.start()
      void hdr.look()
      await pass(100)
      pc.hangs = false
      await settle(hdr.beforeLaunch(game('a'), true), SECOND)
      expect(pc.switches).toEqual(['tv on'])
    })

    it('happens after a display change only while the app is in front, and never during a game or by the clock', async () => {
      const hdr = pc.start()
      pc.change('tv', 'unsupported')
      await pass(10 * MINUTE)
      expect(pc.helpersStarted).toBe(0)
      pc.inFront = true
      pc.change('tv', 'unsupported')
      await pass(10 * MINUTE)
      expect(pc.helpersStarted).toBe(1)
      expect(hdr.getState().mainDisplay).toBe('unsupported')
      pc.change('tv', 'off')
      await pass(5 * SECOND)
      await playLong(hdr, 'a')
      const before = pc.helpersStarted
      pc.change('side', 'on')
      await pass(10 * MINUTE)
      expect(pc.helpersStarted).toBe(before)
    })
  })

  it('leaves HDR on after the game when that setting is off', async () => {
    pc.settings.hdrOffAfter = false
    const hdr = pc.start()
    pc.stop(await play(hdr, 'a'))
    await pass(10 * MINUTE)
    expect(pc.switches).toEqual(['tv on'])
    expect(pc.display('tv').hdr).toBe('on')
    expect(pc.saved).toBeNull()
  })

  it.each([
    { during: false, after: ['tv on'] },
    { during: true, after: ['tv on', 'tv off'] }
  ])('reads the setting for afterwards when the game closes: changed to $during', async ({ during, after }) => {
    pc.settings.hdrOffAfter = !during
    const hdr = pc.start()
    const pid = await play(hdr, 'a')
    pc.settings = { ...pc.settings, hdrOffAfter: during }
    await pass(MINUTE)
    pc.stop(pid)
    await pass(10 * MINUTE)
    expect(pc.switches).toEqual(after)
  })

  it('does nothing for a game that was not chosen', async () => {
    const hdr = pc.start()
    await settle(hdr.beforeLaunch(game('a'), false))
    expect(pc.switches).toEqual([])
    expect(pc.helpersStarted).toBe(0)
    await settle(hdr.beforeLaunch(game('a'), true))
    expect(pc.switches).toEqual(['tv on'])
  })

  it('leaves the user their choice when they turn HDR off, or off and on, during the game', async () => {
    const hdr = pc.start()
    const pid = await play(hdr, 'a')
    pc.change('tv', 'off')
    await pass(MINUTE)
    expect(hdr.getState().turnedOn).toBe(false)
    pc.change('tv', 'on')
    await pass(MINUTE)
    pc.stop(pid)
    await pass(10 * MINUTE)
    expect(pc.switches).toEqual(['tv on'])
  })

  it('does nothing on a display without HDR, and does not ask again', async () => {
    pc.display('tv').hdr = 'unsupported'
    const hdr = pc.start()
    expect((await settle(hdr.beforeLaunch(game('a'), true))).note).toBe(NOTES.unsupported)
    expect((await settle(hdr.beforeLaunch(game('b'), true))).note).toBeUndefined()
    expect(hdr.getState()).toEqual({ mainDisplay: 'unsupported', turnedOn: false })
    expect(pc.switches).toEqual([])
    expect(pc.helpersStarted).toBe(1)
  })

  it('knows whether the main display has HDR, and asks once until the displays change', async () => {
    pc.display('tv').hdr = 'unsupported'
    const hdr = pc.start()
    expect(await settle(hdr.canTurnOn())).toBe(false)
    expect(await settle(hdr.canTurnOn())).toBe(false)
    expect(hdr.getState().mainDisplay).toBe('unsupported')
    expect(pc.helpersStarted).toBe(1)
    pc.makeMain('side')
    expect(await settle(hdr.canTurnOn())).toBe(true)
    expect(await settle(hdr.canTurnOn())).toBe(true)
    expect(pc.helpersStarted).toBe(2)
    expect(pc.openHelpers).toBe(0)
    expect(pc.switches).toEqual([])
  })

  it('does not refuse HDR when it cannot find out', async () => {
    pc.display('tv').hdr = 'unsupported'
    const hdr = pc.start()
    pc.hangs = true
    expect(await settle(hdr.canTurnOn(), 6 * SECOND)).toBe(true)
    pc.hangs = false
    pc.helperBlocked = true
    expect(await settle(hdr.canTurnOn())).toBe(true)
    expect(pc.openHelpers).toBe(0)
  })

  it('lets the game start when Windows refuses', async () => {
    pc.refuses = true
    const hdr = pc.start()
    expect((await settle(hdr.beforeLaunch(game('a'), true))).note).toBe(NOTES.failed)
    expect(pc.saved).toBeNull()
    expect(hdr.getState().turnedOn).toBe(false)
  })

  it('lets the game start when the helper is blocked, and says so once', async () => {
    pc.helperBlocked = true
    const hdr = pc.start()
    expect((await settle(hdr.beforeLaunch(game('a'), true))).note).toBe(NOTES.failed)
    expect((await settle(hdr.beforeLaunch(game('a'), true))).note).toBeUndefined()
    expect(hdr.getState().mainDisplay).toBe('unavailable')
  })

  it('waits 3 seconds at most, and still turns off HDR that came on late', async () => {
    pc.switchTakesMs = 4 * SECOND
    const hdr = pc.start()
    let note: string | undefined
    void hdr.beforeLaunch(game('a'), true).then((launch) => (note = launch.note))
    await pass(2_900)
    expect(note).toBeUndefined()
    await pass(200)
    expect(note).toBe(NOTES.slow)
    expect(pc.openHelpers).toBe(0)
    const pid = pc.run('a')
    await pass(MINUTE)
    pc.stop(pid)
    await pass(2 * MINUTE)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
  })

  it('does not wait longer than 3 seconds for a helper that never answers', async () => {
    pc.hangs = true
    const hdr = pc.start()
    expect((await settle(hdr.beforeLaunch(game('a'), true), 3_100)).note).toBe(NOTES.slow)
    expect(pc.switches).toEqual([])
    expect(pc.openHelpers).toBe(0)
  })

  it('does not take credit for HDR that the user turned on after a failed switch', async () => {
    pc.switchTakesMs = 60 * MINUTE * 24
    const hdr = pc.start()
    const pid = await play(hdr, 'a')
    await pass(MINUTE)
    pc.change('tv', 'on')
    await pass(MINUTE)
    pc.stop(pid)
    await pass(10 * MINUTE)
    expect(pc.switches).toEqual(['tv on'])
  })

  // The EA app or a controller tool that was started from Steam counts as a game there, for as long as it is open.
  it.each(['a', 'steam:a'])('follows the game itself while Steam counts a launcher as an open game: %s', async (id) => {
    pc.steamGameOpen = true
    const hdr = pc.start()
    expect(await settle(hdr.canTurnOn())).toBe(true)
    expect((await settle(hdr.beforeLaunch(game(id), true))).note).toBeUndefined()
    const pid = pc.run('a', `${id}.exe`)
    await pass(60 * MINUTE)
    expect(pc.switches).toEqual(['tv on'])
    pc.stop(pid)
    await pass(8 * SECOND)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
  })

  it('tells the interface when the display or its own part in it changes', async () => {
    const hdr = pc.start()
    const seen: string[] = []
    hdr.onChange = () => void seen.push(JSON.stringify(hdr.getState()))
    expect(hdr.getState()).toEqual({ mainDisplay: 'off', turnedOn: false })
    pc.change('tv', 'on')
    expect(seen).toEqual(['{"mainDisplay":"on","turnedOn":false}'])
  })

  it('waits for the last of two games, even one that should not turn HDR on', async () => {
    const hdr = pc.start()
    const first = await play(hdr, 'a')
    await settle(hdr.beforeLaunch(game('b'), false))
    const second = pc.run('b')
    await pass(MINUTE)
    pc.stop(first)
    await pass(10 * MINUTE)
    expect(pc.switches).toEqual(['tv on'])
    pc.stop(second)
    await pass(2 * MINUTE)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
  })

  describe('a tool that never closes, like Wallpaper Engine', () => {
    /** The tool was already open, and Play opens one more of its programs. */
    async function playBoth(): Promise<{ hdr: HdrController; pid: number }> {
      const hdr = pc.start()
      pc.run('steam:tool')
      await settle(hdr.beforeLaunch(game('steam:a'), true))
      const pid = pc.run('steam:a')
      pc.steamGameOpen = true
      await settle(hdr.beforeLaunch(game('steam:tool'), false))
      pc.run('steam:tool')
      await pass(10 * MINUTE)
      return { hdr, pid }
    }

    it('does not keep HDR on after the game closes', async () => {
      const { pid } = await playBoth()
      expect(pc.switches).toEqual(['tv on'])
      pc.stop(pid)
      pc.steamGameOpen = false
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
      expect(pc.saved).toBeNull()
    })

    it('lets go of one that an earlier version was waiting for', async () => {
      const { hdr, pid } = await playBoth()
      await hdr.close()
      pc.stop(pid)
      pc.steamGameOpen = false
      expect(pc.saved!.games.map(({ id }) => id)).toContain('steam:tool')
      pc.start().start()
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('still waits for a game that Steam does not know about', async () => {
      const hdr = pc.start()
      await settle(hdr.beforeLaunch(game('steam:a'), true))
      const pid = pc.run('steam:a')
      await pass(20 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      pc.stop(pid)
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })
  })

  describe('when Steam says that the game has closed', () => {
    async function playFor(ms: number): Promise<void> {
      const hdr = pc.start()
      await settle(hdr.beforeLaunch(game('steam:a'), true))
      const pid = pc.run('steam:a')
      pc.steamGameOpen = true
      await pass(ms)
      pc.stop(pid)
      pc.steamGameOpen = false
    }

    it.each([[51 * SECOND, 6], [60 * MINUTE, 6], [12 * SECOND, 16]])('turns HDR off soon after %i ms of play', async (played, seconds) => {
      await playFor(played)
      expect(pc.switches).toEqual(['tv on'])
      await pass(seconds * SECOND)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('turns HDR off within 2 seconds when Steam says so at once, and then stops listening', async () => {
      const hdr = pc.start()
      await settle(hdr.beforeLaunch(game('steam:a'), true))
      const pid = pc.run('steam:a')
      pc.steamGameOpen = true
      pc.tellSteam!(570)
      await pass(10 * MINUTE + 100)
      pc.steamGameOpen = false
      pc.tellSteam!(0)
      // The program takes a moment to end.
      await pass(300)
      pc.stop(pid)
      await pass(SECOND)
      expect(pc.switches).toEqual(['tv on'])
      await pass(1.2 * SECOND)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
      expect(pc.tellSteam).toBeUndefined()
    })

    it('does not listen to Steam for games of other stores', async () => {
      await playLong(pc.start(), 'a')
      expect(pc.tellSteam).toBeUndefined()
    })

    it('keeps HDR on when Steam opens the game again at once', async () => {
      await playFor(8 * SECOND)
      await pass(5 * SECOND)
      pc.run('steam:a')
      pc.steamGameOpen = true
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
    })
  })

  it('turns HDR off within 8 seconds when the store does not say', async () => {
    pc.stop(await playLong(pc.start(), 'a'))
    await pass(8 * SECOND)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
  })

  it('follows a start-up program that closes before the game opens', async () => {
    const hdr = pc.start()
    await settle(hdr.beforeLaunch(game('a'), true))
    await pass(2 * MINUTE)
    const starter = pc.run('a', 'start.exe')
    await pass(20 * SECOND)
    pc.stop(starter)
    await pass(25 * SECOND)
    const pid = pc.run('a')
    await pass(30 * MINUTE)
    expect(pc.switches).toEqual(['tv on'])
    pc.stop(pid)
    await pass(MINUTE)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
  })

  it('turns HDR off again when the game never starts', async () => {
    const hdr = pc.start()
    await settle(hdr.beforeLaunch(game('a'), true))
    await pass(4 * MINUTE)
    expect(pc.switches).toEqual(['tv on'])
    await pass(2 * MINUTE)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
  })

  it('undoes the switch at once when the launcher cannot be opened, whatever the setting', async () => {
    pc.settings.hdrOffAfter = false
    const hdr = pc.start()
    const launch = await settle(hdr.beforeLaunch(game('a'), true))
    await settle(launch.cancel())
    expect(pc.switches).toEqual(['tv on', 'tv off'])
    expect(pc.saved).toBeNull()
  })

  it('does not blank the screen of a game that is already running', async () => {
    pc.run('a')
    const hdr = pc.start()
    await settle(hdr.beforeLaunch(game('a'), true))
    expect(pc.switches).toEqual([])
  })

  it('does not count another product with the same file name that ran before', async () => {
    pc.programs.push({ pid: 50, name: 'start.exe', path: 'D:\\Other\\start.exe' })
    const hdr = pc.start()
    pc.stop(await play(hdr, 'a'))
    await pass(2 * MINUTE)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
  })

  it('does not promise to turn HDR off for a game it cannot recognise', async () => {
    const hdr = pc.start()
    expect((await settle(hdr.beforeLaunch(game('steam:unknown'), true))).note).toBe(NOTES.staysOn)
    await pass(10 * MINUTE)
    expect(pc.switches).toEqual(['tv on'])
    expect(pc.saved).toBeNull()
  })

  describe('Play again right after closing', () => {
    for (const pause of [0, 1, 2, 4, 6, 8, 10, 12, 14, 15])
      it(`keeps HDR on during the second run after ${pause} seconds`, async () => {
        const hdr = pc.start()
        pc.stop(await playLong(hdr, 'a'))
        await pass(pause * SECOND)
        await settle(hdr.beforeLaunch(game('a'), true))
        // Store launchers take a while.
        await pass(40 * SECOND)
        const second = pc.run('a')
        await pass(10 * MINUTE)
        expect(pc.display('tv').hdr).toBe('on')
        pc.stop(second)
        await pass(2 * MINUTE)
        expect(pc.display('tv').hdr).toBe('off')
      })

    it('turns HDR off when the second run never starts', async () => {
      const hdr = pc.start()
      pc.stop(await playLong(hdr, 'a'))
      await pass(2 * SECOND)
      await settle(hdr.beforeLaunch(game('a'), true))
      await pass(6 * MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('waits for the second run when the first one is slow to close', async () => {
      const hdr = pc.start()
      const first = await playLong(hdr, 'a')
      await settle(hdr.beforeLaunch(game('a'), true))
      await pass(12 * SECOND)
      pc.stop(first)
      await pass(30 * SECOND)
      pc.run('a')
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
    })
  })

  describe('a display change while the app opens', () => {
    for (const at of [undefined, 0.3, 4, 6, 9]) {
      it(`turns HDR off when the game has closed, with a change after ${at ?? 'no'} seconds`, async () => {
        const old = pc.start()
        const pid = await playLong(old, 'a')
        await old.close()
        pc.stop(pid)
        await pc.start().start()
        await pass((at ?? 0) * SECOND)
        if (at) pc.change('side', 'off')
        await pass(10 * MINUTE)
        expect(pc.switches).toEqual(['tv on', 'tv off'])
      })
    }

    it('keeps HDR on while the game still runs', async () => {
      const old = pc.start()
      const pid = await playLong(old, 'a')
      await old.close()
      await pc.start().start()
      await pass(300)
      pc.change('side', 'off')
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      pc.stop(pid)
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('leaves HDR alone when the user turned it off in the meantime', async () => {
      const old = pc.start()
      const pid = await playLong(old, 'a')
      await old.close()
      pc.stop(pid)
      pc.change('tv', 'off')
      await pc.start().start()
      await pass(300)
      pc.change('side', 'off')
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      expect(pc.saved).toBeNull()
    })
  })

  describe('after a crash', () => {
    async function crash(): Promise<number> {
      const old = pc.start()
      const pid = await play(old, 'a')
      const left = structuredClone(pc.saved)
      await old.close()
      pc.saved = left
      return pid
    }

    it('keeps following a game that still runs', async () => {
      const pid = await crash()
      await pc.start().start()
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      pc.stop(pid)
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
    })

    it('turns HDR off when the game closed in the meantime', async () => {
      pc.stop(await crash())
      await pass(60 * MINUTE)
      await pc.start().start()
      await pass(MINUTE)
      expect(pc.switches).toEqual(['tv on', 'tv off'])
      expect(pc.saved).toBeNull()
    })

    it.each<[string, () => void | Promise<unknown>]>([
      ['the user turned HDR off', () => pc.change('tv', 'off')],
      ['a day has passed', () => pass(24 * 60 * MINUTE)],
      ['the setting was turned off', () => void (pc.settings.hdrOffAfter = false)]
    ])('leaves the display alone when %s', async (_, change) => {
      pc.stop(await crash())
      await change()
      await pc.start().start()
      await pass(10 * MINUTE)
      expect(pc.switches).toEqual(['tv on'])
      expect(pc.saved).toBeNull()
    })

    it('needs no helper to see that the user turned HDR off', async () => {
      pc.stop(await crash())
      pc.change('tv', 'off')
      await pc.start().start()
      await pass(MINUTE)
      expect(pc.saved).toBeNull()
      expect(pc.helpersStarted).toBe(1)
    })

    it('starts no helper when there is nothing to put right', async () => {
      await pc.start().start()
      await pass(10 * MINUTE)
      expect(pc.helpersStarted).toBe(0)
    })
  })

  it('turns off HDR on the display it turned on, after another one became the main display', async () => {
    const hdr = pc.start()
    const pid = await play(hdr, 'a')
    pc.makeMain('side')
    await pass(MINUTE)
    pc.stop(pid)
    await pass(MINUTE)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
  })

  it('uses the display that is the main one at launch, and restores both', async () => {
    const hdr = pc.start()
    const first = await play(hdr, 'a')
    pc.makeMain('side')
    await pass(MINUTE)
    const second = await play(hdr, 'b')
    expect(pc.switches).toEqual(['tv on', 'side on'])
    pc.stop(first)
    pc.stop(second)
    await pass(2 * MINUTE)
    expect(pc.switches).toEqual(['tv on', 'side on', 'tv off', 'side off'])
  })

  it('tries again later when turning HDR off fails', async () => {
    const hdr = pc.start()
    const pid = await play(hdr, 'a')
    pc.helperBlocked = true
    pc.stop(pid)
    await pass(2 * MINUTE)
    expect(hdr.getState()).toMatchObject({ turnedOn: true, problem: NOTES.notTurnedOff })
    pc.helperBlocked = false
    await hdr.close()
    await pc.start().start()
    await pass(MINUTE)
    expect(pc.switches).toEqual(['tv on', 'tv off'])
  })
})
