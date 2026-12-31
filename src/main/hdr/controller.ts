import type { Game, HdrState, Result, Settings } from '../../shared/types'
import { belongsTo, findGameFiles, type GameFiles } from './game-files'
import { Refused, type Display, type HdrMode, type Helper } from './helper'
import { createProcessSource, type ProcessSource } from './processes'
import type { HdrRecord, HeldDisplay } from './record'
import type { HdrScreen } from './screen'
import { findRunning, hasClosed, observe, QUICK, START_LIMIT_MS, STEAM, track, wasShort, type TrackedGame } from './tracking'

export interface HdrLaunch {
  /** Something to tell the user. The game can start either way. */
  note?: string
  /** Call when the launcher could not be opened. Undoes what this launch did. */
  cancel(): Promise<void>
  /** Call when the app has started the game itself, for one that shares its program with others. */
  started?(pid: number): void
}

type LaunchGame = Pick<Game, 'id' | 'store' | 'installPath' | 'launch'>

export interface HdrOptions {
  screen: HdrScreen
  /** Read again each time, so a change during a game counts. */
  settings(): Pick<Settings, 'hdrOffAfter'>
  /** Whether the user can see the app now. Then a countdown comes before HDR turns off, so they can keep it on. */
  isSeen?(): boolean
  /** Whether the app's window has the focus, so that no game is in front. Only then a display change is looked into with the helper. */
  isInFront?(): boolean
  /** The saved record. Fits JsonFile<HdrRecord | null>. */
  file: { load(): Promise<HdrRecord | null>; save(record: HdrRecord | null): Promise<void> }
  openHelper(): Helper
  processes?: ProcessSource
  /** Tells which game Steam counts as open, 0 for none, at the start and at every change. Runs only while a Steam game holds HDR on. */
  watchSteam?(onApp: (app: number) => void): { stop(): Promise<void> }
  findFiles?(game: LaunchGame): Promise<GameFiles>
}

export const NOTES = {
  slow: 'Windows took too long to turn on HDR, so the game started without waiting.',
  failed: 'HDR could not be turned on.',
  unsupported: 'Your main monitor does not support HDR, so the game started without it.',
  limited: 'HDR is switched on, but Windows is not using it right now. This can happen on battery power.',
  staysOn: 'HDR is on. It will stay on, because the app cannot tell when this game closes.',
  noHdr: 'Your main monitor does not support HDR.',
  handOn: 'HDR could not be turned on. You can try it in Windows display settings.',
  handOff: 'HDR could not be turned off. You can try it in Windows display settings.',
  unconfirmed: 'Windows did not confirm the change of HDR in time. You can check it in Windows display settings.',
  notTurnedOff: 'HDR could not be turned off after the last game. You can turn it off in Windows display settings.'
} as const

/** As long as a game has to be gone to count as closed, so the countdown takes the place of that wait. */
export const COUNTDOWN_MS = QUICK.closed
/** How long the app offers to turn HDR on again. */
export const OFFER_MS = 60_000
const TURN_ON_LIMIT_MS = 3_000
const HELPER_LIMIT_MS = 5_000
const CONFIRM_EVERY_MS = 100
/** For a switch by hand. Shorter than HELPER_LIMIT_MS, so that the answer can still say how far it came. */
const CONFIRM_LIMIT_MS = 3_000
const STARTING_POLL_MS = 5_000
const RUNNING_POLL_MS = 3_000
/** A game is gone, and may have closed for good. */
const CLOSING_POLL_MS = 1_000
/** The same after a short run, because the wait is longer then and the next program may be starting. */
const HANDOVER_POLL_MS = 2_000
/** Steam can say that a game has closed while its program is still ending. */
const ENDING_LIMIT_MS = 30_000
const SAVE_EVERY_MS = 5 * 60_000
/** After a start, for Electron to learn about the displays. */
const RESUME_AFTER_MS = 5_000
/** Switching blanks the screen and can report odd values on the way. */
const SCREEN_SETTLES_MS = 2_000
/** HDR that comes on later than this after a slow switch was turned on by someone else. */
const LATE_SWITCH_MS = 15_000
/** After this long without the app, HDR may be on because the user wants it. */
const FORGET_AFTER_MS = 12 * 60 * 60_000

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Turns HDR on for the main display before a game starts, and off after the last one closes.
 * By itself, it only ever turns off what it turned on. What the user switches by hand is theirs from then on.
 */
export class HdrController {
  /** Called when getState() has something new. */
  onChange?: () => void
  private displays: HeldDisplay[] = []
  private games: TrackedGame[] = []
  private activeAt = 0
  private savedAt = 0
  /** Held displays that the screen itself has reported as HDR. Before that, "not HDR" is only old news. */
  private readonly shown = new Set<string>()
  /** The helper did not answer the last time it was needed. */
  private unavailable = false
  private problem?: string
  private published = ''
  /** The main display that was last found to lack HDR, so Play does not ask again. */
  private unsupported?: number
  /** The main display that was last found to have HDR. */
  private supported?: number
  /** What Windows last said about the main display. A display change makes it old, except until `sureUntil`: right after a switch by hand, Electron can still report the old value. */
  private read?: { screenId: number; hdr: HdrMode; sureUntil?: number }
  /** Windows did not answer the last look. Apart from `unavailable`, so that Play still says so once. */
  private unread = false
  private looking?: { done: Promise<void>; stop: AbortController }
  /** Counts the display changes, so that a look which one of them overtook is not believed. */
  private changes = 0
  /** Switches by hand that have not finished. */
  private handsBusy = 0
  /** When a look first found none of a game's programs, by game. */
  private readonly goneSince = new Map<string, number>()
  private steam?: { stop(): Promise<void> }
  private steamApp = 0
  /** When Steam last said that a game has closed. */
  private steamClosedAt = 0
  private queue: Promise<unknown> = Promise.resolve()
  private pollTimer?: NodeJS.Timeout
  /** No game is open any more, and HDR turns off at this time unless the user keeps it. */
  private offAt?: number
  private offTimer?: NodeJS.Timeout
  /** Turned off after a game, and offered to turn on again. `since`: when. */
  private offer?: { since: number; displays: HeldDisplay[] }
  private offerTimer?: NodeJS.Timeout
  /** The user kept HDR on after the last game. The next game with HDR turns it off again when it closes. */
  private kept = false
  private screenTimer?: NodeJS.Timeout
  /** Apart from screenTimer, because a display change starts that one again. Windows reports one at almost every start. */
  private resumeTimer?: NodeJS.Timeout
  private readonly processes: ProcessSource
  private readonly stopScreen: () => void
  private closed = false

  constructor(private readonly options: HdrOptions) {
    this.processes = options.processes ?? createProcessSource()
    this.published = JSON.stringify(this.getState())
    this.stopScreen = options.screen.onChange(() => this.screenChanged())
  }

  /** Continues after a restart or crash. Does nothing when the app had not left HDR on. */
  start(): Promise<void> {
    return this.inTurn(async () => {
      const record = await this.options.file.load()
      if (!record || this.closed) return
      this.displays = record.displays
      this.games = record.games
      this.kept = record.kept === true
      this.activeAt = record.at
      // It was HDR when this was saved, so a display that is not HDR now was changed by the user.
      for (const { id, state } of record.displays) if (state === 'on') this.shown.add(id)
      this.publish()
      this.resumeTimer = setTimeout(() => void this.inTurn(() => this.readScreen().then(() => this.poll())), RESUME_AFTER_MS)
    })
  }

  getState(): HdrState {
    const main = this.options.screen.main()
    const read = this.read?.screenId === main.id ? this.read.hdr : undefined
    const mainDisplay = read ?? (main.hdr ? 'on' : main.id === this.unsupported ? 'unsupported' : this.unavailable || this.unread ? 'unavailable' : 'off')
    return { mainDisplay, turnedOn: this.displays.length > 0, ...(this.offAt !== undefined && { offAt: this.offAt }), ...(this.offer && { offSince: this.offer.since }), ...(this.problem && { problem: this.problem }) }
  }

  /** The user's answer to the countdown. Without one, HDR turns off when it ends. */
  answer(keep: boolean): Promise<Result> {
    return this.inTurn(async (): Promise<Result> => {
      if (this.offAt === undefined) return keep ? { ok: false, error: 'HDR has already been turned off.' } : { ok: true }
      if (keep) await this.keep()
      else {
        await this.turnOff(false)
        // They have just chosen this.
        this.endOffer()
      }
      return this.problem ? { ok: false, error: this.problem } : { ok: true }
    })
  }

  /** After a game. It stays on until the next game with HDR closes. */
  turnBackOn(): Promise<Result> {
    return this.inTurn(async (): Promise<Result> => {
      const { offer } = this
      if (!offer || this.closed) return { ok: false, error: 'This is no longer possible. You can turn HDR on in Windows display settings.' }
      try {
        await this.withHelper(async (helper) => {
          for (const { id } of offer.displays) await helper.setHdr(id, true)
        })
        this.read = undefined
        this.endOffer()
        this.displays = offer.displays.map((held) => ({ ...held, since: Date.now() }))
        await this.keep()
        return { ok: true }
      } catch {
        return { ok: false, error: NOTES.failed }
      }
    })
  }

  /** The user's own switch for the main display. From then on HDR there is theirs: no game turns it off, and nothing counts down. */
  switchByHand(on: boolean): Promise<Result> {
    this.handsBusy++
    this.looking?.stop.abort()
    return this.inTurn(() => this.switchNow(on)).finally(() => this.handsBusy--)
  }

  private async switchNow(on: boolean): Promise<Result> {
    if (this.closed) return { ok: false, error: on ? NOTES.handOn : NOTES.handOff }
    const screenId = this.options.screen.main().id
    let accepted = false
    try {
      return await this.withHelper(async (helper): Promise<Result> => {
        const display = findMain(await helper.displays())
        this.learn(screenId, display)
        if (!display) return { ok: false, error: on ? NOTES.handOn : NOTES.handOff }
        if (display.hdr === 'unsupported') return { ok: false, error: NOTES.noHdr }
        // Before HDR comes on, so that a crash leaves no record that would turn it off again.
        if (on) await this.letGo(display.id)
        let hdr: HdrMode = display.hdr
        const isDone = (): boolean => hdr === (on ? 'on' : 'off')
        if ((hdr === 'off') === on) {
          await helper.setHdr(display.id, on)
          accepted = true
          this.read = undefined
        }
        if (!on) await this.letGo(display.id)
        for (const until = Date.now() + CONFIRM_LIMIT_MS; accepted && !isDone() && Date.now() < until; ) {
          await wait(CONFIRM_EVERY_MS)
          hdr = (await helper.displays()).find(({ id }) => id === display.id)?.hdr ?? hdr
        }
        this.endOffer()
        this.read = { screenId, hdr, sureUntil: Date.now() + SCREEN_SETTLES_MS }
        if (on && hdr === 'waiting') return { ok: true, note: NOTES.limited }
        return isDone() ? { ok: true } : { ok: false, error: NOTES.unconfirmed }
      })
    } catch (error) {
      if (accepted) return { ok: false, error: NOTES.unconfirmed }
      if (!(error instanceof Refused)) {
        this.read = undefined
        this.unread = true
      }
      return { ok: false, error: on ? NOTES.handOn : NOTES.handOff }
    } finally {
      this.publish()
    }
  }

  /** This display is the user's now. A game can still hold HDR on another one. */
  private async letGo(displayId: string): Promise<void> {
    const left = this.displays.filter(({ id }) => id !== displayId)
    if (left.length === 0) return this.release([])
    this.displays = left
    this.shown.delete(displayId)
    await this.save()
  }

  /** Asks Windows about the main display, for when the user comes back to the app. Changes nothing, gives way to a launch and a switch, and never rejects. */
  look(): Promise<void> {
    if (this.looking) return this.looking.done
    const stop = new AbortController()
    const done = this.inTurn(() => this.readWindows(stop.signal)).finally(() => (this.looking = undefined))
    this.looking = { done, stop }
    return done
  }

  private async readWindows(stop: AbortSignal): Promise<void> {
    if (this.closed || stop.aborted) return
    const { changes } = this
    const screenId = this.options.screen.main().id
    try {
      const display = await this.withHelper(async (helper) => findMain(await helper.displays()), stop)
      if (changes === this.changes) this.learn(screenId, display)
    } catch {
      if (stop.aborted) return
      this.read = undefined
      this.unread = true
    }
    this.publish()
  }

  /** Only for this once. */
  private async keep(): Promise<void> {
    this.stopCountdown()
    clearTimeout(this.pollTimer)
    this.games = []
    this.kept = true
    await this.save()
  }

  private endOffer(): void {
    clearTimeout(this.offerTimer)
    if (!this.offer) return
    this.offer = undefined
    this.publish()
  }

  /** Whether the main display can show HDR. True when that cannot be found out, because Play still tries then. Never rejects. */
  async canTurnOn(): Promise<boolean> {
    const known = (): boolean | undefined => {
      const { id, hdr } = this.options.screen.main()
      return hdr || id === this.supported ? true : id === this.unsupported ? false : undefined
    }
    return known() ?? this.inTurn(async () => {
      const answer = known()
      if (answer !== undefined || this.closed) return answer ?? true
      const screenId = this.options.screen.main().id
      this.learn(screenId, await this.withHelper(async (helper) => findMain(await helper.displays())))
      this.publish()
      return known() ?? true
    }).catch(() => true)
  }

  /** Call before the launcher is opened. `wanted`: this game should have HDR. Never rejects, and takes at most 3 seconds. */
  async beforeLaunch(game: LaunchGame, wanted: boolean): Promise<HdrLaunch> {
    const untouched: HdrLaunch = { cancel: async () => undefined }
    if (this.closed) return untouched
    const isNothing = (): boolean => (this.displays.length === 0 && !this.shouldTurnOn(wanted)) || (this.kept && !wanted)
    // The user has just pressed the switch, so what this launch has to do is known only after that.
    const afterHand = this.handsBusy > 0
    if (!afterHand && isNothing()) return untouched
    this.looking?.stop.abort()

    const heldBefore = this.displays.length > 0
    const limit = new AbortController()
    const late = new Promise<string>((resolve) => limit.signal.addEventListener('abort', () => resolve(NOTES.slow), { once: true }))
    const timer = setTimeout(() => limit.abort(), TURN_ON_LIMIT_MS)
    let added = false
    let wasKept = false
    const work = this.inTurn(async () => {
      if (this.closed || (afterHand && isNothing())) return undefined
      this.endOffer()
      const counting = this.offAt !== undefined
      wasKept = this.kept
      this.kept = false
      if (counting && wanted) {
        this.stopCountdown()
        // The others have closed.
        this.games = this.games.filter(({ id }) => id === game.id)
      }
      else if (counting) {
        await this.turnOff(false)
        this.endOffer()
      }
      const files = await (this.options.findFiles ?? findGameFiles)(game).catch((): GameFiles => ({ folders: [], programs: [] }))
      const known = this.games.some(({ id }) => id === game.id)
      // HDR may have been turned off while this launch waited for its turn.
      const released = heldBefore && this.displays.length === 0
      const turnOn = this.shouldTurnOn(wanted) || (released && wanted)
      const note = turnOn && !limit.signal.aborted ? await this.turnOn(game.id, files, limit.signal) : undefined
      await this.follow(game.id, files)
      added = !known && this.games.some(({ id }) => id === game.id)
      if ((counting || wasKept) && wanted && this.games.length === 0) {
        // Nothing would turn it off after this game.
        await this.keep()
        return NOTES.staysOn
      }
      return note
    }).catch(() => NOTES.failed)
    const note = await Promise.race([work, late])
    clearTimeout(timer)

    const cancel = (): Promise<void> =>
      this.inTurn(async () => {
        // Without a display, the user has switched HDR themselves in the meantime.
        if (!added || this.displays.length === 0) return
        this.games = this.games.filter(({ id }) => id !== game.id)
        if (this.games.length === 0) await (wasKept ? this.keep() : this.turnOff(true))
        else await this.save()
      })
    const started = (pid: number): void =>
      void this.inTurn(async () => {
        this.games = this.games.map((one) => (one.id === game.id ? { ...one, files: { ...one.files, pid } } : one))
        await this.save()
      }).catch(() => undefined)
    return { ...(note && { note }), cancel, started }
  }

  /** Leaves HDR as it is, because a game may still be running. The next start() continues. */
  async close(): Promise<void> {
    if (this.offAt !== undefined) void this.inTurn(() => this.turnOff(false)).catch(() => undefined)
    this.closed = true
    this.looking?.stop.abort()
    this.stopScreen()
    clearTimeout(this.pollTimer)
    clearTimeout(this.screenTimer)
    clearTimeout(this.resumeTimer)
    await this.queue
    clearTimeout(this.offerTimer)
    await this.followSteam()
  }

  private shouldTurnOn(wanted: boolean): boolean {
    const main = this.options.screen.main()
    const isOn = this.read?.screenId === main.id ? this.read.hdr === 'on' : main.hdr
    return wanted && !isOn && main.id !== this.unsupported
  }

  /** Returns a note for the user when something is worth saying. */
  private async turnOn(gameId: string, files: GameFiles, limit: AbortSignal): Promise<string | undefined> {
    if (limit.aborted) return NOTES.slow
    const screenId = this.options.screen.main().id
    const helper = this.open()
    const stop = (): void => helper.close()
    limit.addEventListener('abort', stop, { once: true })
    const before = { displays: this.displays, games: this.games }
    let accepted = false
    try {
      const display = findMain(await helper.displays())
      this.learn(screenId, display)
      this.publish()
      if (!display) return NOTES.failed
      if (display.hdr === 'unsupported') return NOTES.unsupported
      if (display.hdr === 'waiting') return NOTES.limited
      if (display.hdr !== 'off') return undefined

      const running = await helper.processes()
      // Play only brings a running game to the front. Switching would blank the screen in the middle of it.
      if (running.some((one) => belongsTo(files, one))) return undefined

      const canFollow = files.programs.length > 0
      if (canFollow) {
        const now = Date.now()
        this.shown.delete(display.id)
        this.displays = [...this.displays.filter(({ id }) => id !== display.id), { id: display.id, screenId, state: 'asked', since: now }]
        this.games = [...this.games.filter(({ id }) => id !== gameId), track(gameId, files, now, running)]
        this.activeAt = now
        // Saved first, so a crash during the switch is still put right.
        await this.save()
      }
      await helper.setHdr(display.id, true)
      accepted = true
      this.read = undefined
      while (!(await helper.displays()).some(({ id, hdr }) => id === display.id && hdr === 'on')) await wait(CONFIRM_EVERY_MS)
      this.confirm(display.id)
      this.problem = undefined
      if (!canFollow) return NOTES.staysOn
      await this.save()
      return undefined
    } catch (error) {
      if (error instanceof Refused && !accepted) {
        this.displays = before.displays
        this.games = before.games
        await this.save()
      }
      if (limit.aborted) return NOTES.slow
      if (error instanceof Refused) return NOTES.failed
      // Security software may block the helper. Say so once, and leave the rest to Settings.
      const knownAlready = this.unavailable
      this.unavailable = true
      this.publish()
      return knownAlready ? undefined : NOTES.failed
    } finally {
      limit.removeEventListener('abort', stop)
      helper.close()
      if (this.displays.length > 0) this.pollIn(STARTING_POLL_MS)
    }
  }

  /** While this app holds HDR on, every game started from it has to close first. */
  private async follow(id: string, files: GameFiles): Promise<void> {
    if (this.displays.length === 0 || files.programs.length === 0) return
    const now = Date.now()
    const known = this.games.find((game) => game.id === id)
    if (known) {
      this.games = this.games.map((game) => (game === known ? { ...game, launchedAt: now } : game))
      return this.save()
    }
    const list = await this.processes.list().catch(() => [])
    this.games = [...this.games, track(id, files, now, list)]
    await this.save()
    this.pollIn(STARTING_POLL_MS)
  }

  /** Without this, a closed game is found only at the next look. */
  private async followSteam(): Promise<void> {
    const wanted = !this.closed && this.displays.length > 0 && this.games.some(fromSteam)
    if (wanted && !this.steam) {
      this.steamApp = this.steamClosedAt = 0
      this.steam = this.options.watchSteam?.((app) => {
        const closed = this.steamApp > 0 && app === 0
        this.steamApp = app
        this.steamClosedAt = closed ? Date.now() : 0
        if (closed) this.pollIn(0)
      })
    } else if (!wanted && this.steam) {
      const { steam } = this
      this.steam = undefined
      await steam.stop().catch(() => undefined)
    }
  }

  private pollIn(ms: number): void {
    clearTimeout(this.pollTimer)
    if (this.closed) return
    this.pollTimer = setTimeout(() => void this.inTurn(() => this.poll()), ms)
    this.pollTimer.unref?.()
  }

  private async poll(): Promise<void> {
    if (this.closed || this.displays.length === 0 || this.kept) return
    const now = Date.now()
    try {
      const running = this.games.flatMap((game) => game.running)
      const alive = new Set(running.length > 0 ? (await this.processes.alive(running)).map(({ pid }) => pid) : [])
      let games = this.games.map((game) => observe(game, game.running.filter(({ pid }) => alive.has(pid)), now))
      if (games.some((game) => game.running.length === 0)) {
        const list = await this.processes.list()
        games = games.map((game) => (game.running.length === 0 ? observe(game, findRunning(game, list), now) : game))
      }
      const steamOpen = games.some(fromSteam) ? await this.processes.steamGameOpen() : undefined
      if (steamOpen) games = games.map((game) => (fromSteam(game) && game.running.length > 0 ? { ...game, steamKnows: true } : game))
      for (const game of games) {
        if (game.running.length > 0) this.goneSince.delete(game.id)
        else if (!this.goneSince.has(game.id)) this.goneSince.set(game.id, now)
      }
      const closed = (game: TrackedGame): boolean => hasClosed(game, now, game.steamKnows && steamOpen === false ? STEAM : QUICK, this.goneSince.get(game.id))
      this.games = games.filter((game) => !closed(game) && !(steamOpen === false && mayBeTool(game, now)))
    } catch {
      // No answer says nothing about the games, so ask again later.
      return this.pollIn(RUNNING_POLL_MS)
    }
    if (this.games.length === 0) return this.finish()
    const gone = this.games.every((game) => isClosing(game) && !wasShort(game))
    if (gone && this.mayCount()) await this.countDown()
    else if (!gone && this.offAt !== undefined) {
      // It closed only to start again.
      this.stopCountdown()
      this.publish()
    }
    this.activeAt = now
    if (now - this.savedAt >= SAVE_EVERY_MS) await this.save()
    const closing = this.games.filter(isClosing)
    const ending = now - this.steamClosedAt < ENDING_LIMIT_MS || closing.some((game) => !wasShort(game))
    this.pollIn(ending ? CLOSING_POLL_MS : closing.length > 0 ? HANDOVER_POLL_MS : this.games.every((game) => game.running.length > 0) ? RUNNING_POLL_MS : STARTING_POLL_MS)
  }

  /** The last game has closed. */
  private async finish(): Promise<void> {
    if (this.offAt !== undefined) return
    return this.mayCount() ? this.countDown() : this.turnOff(false)
  }

  private mayCount(): boolean {
    return this.offAt === undefined && !!this.options.isSeen?.() && this.displays.some(({ state }) => state === 'on') && this.mayTurnOff()
  }

  private async countDown(): Promise<void> {
    this.offAt = Date.now() + COUNTDOWN_MS
    this.offTimer = setTimeout(() => void this.inTurn(async () => {
      // The game may be back since the last look, or another one was started.
      if (this.offAt !== undefined && this.games.length > 0) await this.poll()
      if (this.offAt !== undefined) await this.turnOff(false)
    }), COUNTDOWN_MS)
    await this.save()
  }

  private stopCountdown(): void {
    clearTimeout(this.offTimer)
    this.offAt = undefined
  }

  private mayTurnOff(): boolean {
    return this.options.settings().hdrOffAfter && Date.now() - this.activeAt < FORGET_AFTER_MS
  }

  /** `undo`: the game never opened, so the setting for afterwards does not matter. */
  private async turnOff(undo: boolean): Promise<void> {
    const mine = this.displays.filter(({ state }) => state === 'on')
    const allowed = undo || this.mayTurnOff()
    if (mine.length === 0 || !allowed) return this.release([])

    const helper = this.open()
    const timer = setTimeout(() => helper.close(), HELPER_LIMIT_MS)
    let left = mine
    const off: HeldDisplay[] = []
    let problem: string | undefined
    try {
      const displays = await helper.displays()
      for (const held of mine) {
        const display = displays.find(({ id }) => id === held.id)
        // Not connected now. It gets another chance after the next game or start.
        if (!display) continue
        if (display.hdr === 'on' || display.hdr === 'waiting') {
          await helper.setHdr(held.id, false)
          this.read = undefined
          off.push(held)
        }
        left = left.filter((one) => one !== held)
      }
    } catch {
      problem = NOTES.notTurnedOff
    } finally {
      clearTimeout(timer)
      helper.close()
    }
    if (off.length > 0 && !undo && !this.closed) {
      clearTimeout(this.offerTimer)
      this.offer = { since: Date.now(), displays: off }
      this.offerTimer = setTimeout(() => this.endOffer(), OFFER_MS)
      this.offerTimer.unref?.()
    }
    await this.release(left, problem)
  }

  private async release(left: HeldDisplay[], problem?: string): Promise<void> {
    this.stopCountdown()
    this.kept = false
    this.displays = left
    this.games = []
    clearTimeout(this.pollTimer)
    for (const id of this.shown) if (!left.some((held) => held.id === id)) this.shown.delete(id)
    this.problem = problem
    await this.save()
  }

  private learn(screenId: number, display: Display | undefined): void {
    this.unsupported = display?.hdr === 'unsupported' ? screenId : undefined
    this.supported = display && display.hdr !== 'unsupported' ? screenId : undefined
    this.read = display && { screenId, hdr: display.hdr }
    this.unavailable = false
    this.unread = !display
  }

  private confirm(displayId: string): void {
    this.displays = this.displays.map((held) => (held.id === displayId ? { ...held, state: 'on' } : held))
  }

  private screenChanged(): void {
    this.unsupported = undefined
    this.supported = undefined
    this.changes++
    if (!((this.read?.sureUntil ?? 0) > Date.now())) this.read = undefined
    this.publish()
    clearTimeout(this.screenTimer)
    this.screenTimer = setTimeout(() => {
      this.read = undefined
      this.publish()
      void this.inTurn(() => this.readScreen())
      // During a game, Electron's own answer has to do.
      if (this.games.length === 0 && this.options.isInFront?.()) void this.look()
    }, SCREEN_SETTLES_MS)
  }

  /** Notices when the user changes HDR during a game. From then on it is theirs. */
  private async readScreen(): Promise<void> {
    if (this.closed) return
    const { screen } = this.options
    if (screen.main().hdr) this.endOffer()
    if (this.displays.length === 0) return

    const now = Date.now()
    const kept = this.displays.flatMap((held): HeldDisplay[] => {
      const hdr = screen.hdr(held.screenId)
      if (hdr === undefined) return [held]
      if (!hdr) return this.shown.has(held.id) ? [] : [held]
      if (held.state === 'asked' && now - held.since > LATE_SWITCH_MS) return []
      this.shown.add(held.id)
      return [{ ...held, state: 'on' }]
    })
    if (kept.length === 0) return this.release([])
    const changed = kept.length !== this.displays.length || kept.some((held, index) => held.state !== this.displays[index]!.state)
    this.displays = kept
    if (changed) await this.save()
  }

  private publish(): void {
    const next = JSON.stringify(this.getState())
    if (next === this.published) return
    this.published = next
    this.onChange?.()
  }

  /** Failing to save only means that a crash could leave HDR on. */
  private async save(): Promise<void> {
    this.savedAt = Date.now()
    for (const id of this.goneSince.keys()) if (!this.games.some((game) => game.id === id)) this.goneSince.delete(id)
    void this.followSteam()
    const { displays, games, activeAt } = this
    await this.options.file.save(displays.length > 0 ? { displays, games, ...(this.kept && { kept: true as const }), at: activeAt } : null).catch(() => undefined)
    this.publish()
  }

  private open(): Helper {
    return this.options.openHelper()
  }

  /** Ends the helper when the work is done, at a stop, or when Windows takes too long. */
  private async withHelper<T>(work: (helper: Helper) => Promise<T>, stop?: AbortSignal): Promise<T> {
    const helper = this.open()
    const end = (): void => helper.close()
    const timer = setTimeout(end, HELPER_LIMIT_MS)
    stop?.addEventListener('abort', end, { once: true })
    try {
      return await work(helper)
    } finally {
      clearTimeout(timer)
      stop?.removeEventListener('abort', end)
      end()
    }
  }

  /** One change at a time, in the order they were asked for. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.queue.then(work)
    this.queue = done.catch(() => undefined)
    return done
  }
}

/** It ran, and none of its programs is left. */
const isClosing = ({ running, seen, launchedAt }: TrackedGame): boolean => running.length === 0 && !!seen && seen.last >= launchedAt

const fromSteam = ({ id }: TrackedGame): boolean => id.startsWith('steam:')

/**
 * Wallpaper Engine and the like never close, so HDR would stay on for good. They were open before Play,
 * and Steam does not count them as a game. The caller asks Steam.
 */
const mayBeTool = (game: TrackedGame, now: number): boolean =>
  fromSteam(game) && game.before.length > 0 && game.running.length > 0 && now - game.launchedAt >= START_LIMIT_MS

/** Mirrored displays share the main position, so prefer one that can show HDR. */
function findMain<T extends { main: boolean; hdr: string }>(displays: T[]): T | undefined {
  const main = displays.filter((display) => display.main)
  return main.find(({ hdr }) => hdr !== 'unsupported') ?? main[0]
}
