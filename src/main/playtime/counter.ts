import type { Game, Settings } from '../../shared/types'
import { findGameFiles, type GameFiles } from '../hdr/game-files'
import type { Process } from '../hdr/helper'
import { createProcessSource, sameShortName } from '../hdr/processes'
import { findRunning, hasClosed, observe } from '../hdr/tracking'
import { latest } from '../library'
import type { CountedTime, FollowedGame, PlaytimeRecord } from './record'

type LaunchGame = Pick<Game, 'id' | 'store' | 'installPath' | 'launch' | 'playtimeMinutes'>

export interface CounterOptions {
  /** Fits JsonFile<PlaytimeRecord>. */
  file: { load(): Promise<PlaytimeRecord>; save(record: PlaytimeRecord): Promise<void> }
  /** Read again each time, so a change during a game counts. */
  settings(): Pick<Settings, 'countPlaytime'>
  /** `names` is quick but shortens long names. `list` has full names. */
  programs?: { names(): Promise<Process[]>; list(): Promise<Process[]> }
  findFiles?(game: LaunchGame): Promise<GameFiles>
  /** The clock of Windows, which can be changed at any time. */
  now?(): number
  /** A clock that only runs forward. */
  steady?(): number
}

const STARTING_POLL_MS = 5_000
const RUNNING_POLL_MS = 10_000
/** While HDR is on, HdrController asks Windows for the programs, and this only listens. Longer than its answers take. */
const LISTEN_MS = 3_000
/** The game does not wait longer than this for the list of programs from before it. */
const LAUNCH_LIMIT_MS = 1_000
/** Between two looks. After a longer time the PC was asleep. */
const LONGEST_GAP_MS = 30_000
const SAVE_EVERY_MS = 2 * 60_000

/** Every newer Xbox game comes with this one. It runs for a moment even when the game does not start. */
const XBOX_STARTER = /^gamelaunchhelper\.exe$/i

/**
 * Counts how long games run that were started from this app, for stores that do not say.
 * Uses only Windows' list of programs, never PowerShell.
 */
export class PlaytimeCounter {
  /** Called when a game was first seen, and when it has closed. */
  onChange?: () => void
  /** Called once for a game that was followed with `watch`: it has closed, or did not start in time. `at`: when it was last seen, or started. */
  onClosed?: (id: string, at: number) => void
  /** Called instead when the app does not know the programs of such a game, so nobody can say when it closes. */
  onUnseen?: (id: string) => void
  private readonly programs: NonNullable<CounterOptions['programs']>
  private readonly now: () => number
  private readonly steady: () => number
  private readonly offset: number
  /** Games between Play and knowing their files. */
  private readonly launching = new Set<{ cancelled: boolean; counting: boolean; watch: boolean }>()
  /** The last list that HdrController asked for. */
  private heard?: { list: Process[]; at: number }
  private lookedAt = 0
  private savedAt: number
  /** Whether the games of an earlier run have been looked for. */
  private resumed: boolean
  private timer?: NodeJS.Timeout
  private closed = false

  private constructor(
    private readonly options: CounterOptions,
    private times: Record<string, CountedTime>,
    private games: FollowedGame[]
  ) {
    this.programs = options.programs ?? createProcessSource()
    this.now = options.now ?? Date.now
    this.steady = options.steady ?? (() => performance.now())
    this.offset = this.now() - this.steady()
    this.savedAt = this.time()
    this.resumed = games.length === 0
  }

  static async open(options: CounterOptions): Promise<PlaytimeCounter> {
    const { times, games } = await options.file.load()
    return new PlaytimeCounter(options, times, games)
  }

  /** Goes on with games that were open when the app closed. */
  start(): void {
    if (!this.resumed) void this.poll()
  }

  /** Whether a counted game is open or about to open. PowerShell has to wait until it has closed. */
  get gameOpen(): boolean {
    return this.games.length > 0 || this.launching.size > 0
  }

  /** Whether `onClosed` will come for this game. */
  isWatching(id: string): boolean {
    return this.games.some((game) => game.id === id && game.watched)
  }

  /** How many games have counted numbers, shown or not. */
  get count(): number {
    return Object.keys(this.times).length
  }

  /** Puts what was counted for a game under another id. Waits while that game is open. */
  move(from: string, to: string): void {
    const old = this.times[from]
    if (!old || from === to || this.games.some(({ id }) => id === from)) return
    const { [from]: _, ...times } = this.times
    const now = times[to]
    const since = [old.since, now?.since].filter((time) => time !== undefined).sort()[0]
    this.times = { ...times, [to]: { ms: old.ms + (now?.ms ?? 0), lastPlayedAt: latest(old.lastPlayedAt, now?.lastPlayedAt)!, ...(since && { since }) } }
    void this.save()
  }

  /** Adds the counted numbers where the store gives none. Never adds the two up. */
  fill(games: Game[]): Game[] {
    return games.map((game) => {
      const counted = this.times[game.id]
      if (!counted || game.playtimeMinutes !== undefined) return game
      const minutes = Math.round(counted.ms / 60_000)
      return {
        ...game,
        lastPlayedAt: latest(game.lastPlayedAt, counted.lastPlayedAt),
        ...(minutes > 0 && { playtimeMinutes: minutes, countedSince: counted.since })
      }
    })
  }

  /** Call right before the launcher is opened, with what the store itself says. Never rejects, and takes at most a second. `watch`: somebody waits for `onClosed`, whether hours are counted or not. */
  async beforeLaunch(game: LaunchGame, watch = false): Promise<{ cancel(): Promise<void>; started?(pid: number): void }> {
    const untouched = { cancel: async () => undefined }
    const counting = this.on && game.playtimeMinutes === undefined
    if (this.closed || !(counting || watch)) return untouched
    // Play only brings a running game to the front.
    if (this.games.some(({ id, running }) => id === game.id && running.length > 0)) {
      if (watch) this.games = this.games.map((one) => (one.id === game.id ? { ...one, watched: true } : one))
      return untouched
    }

    const launch = { cancelled: false, counting, watch }
    this.launching.add(launch)
    const at = this.time()
    const files = (async () => (this.options.findFiles ?? findGameFiles)(game))().catch((): GameFiles => ({ folders: [], programs: [] }))
    const before = await this.runningNow()
    let undo: (() => void) | undefined
    // The game does not wait for its folder to be read.
    void files.then((found) => {
      this.launching.delete(launch)
      if (!launch.cancelled && !this.closed) undo = this.follow(game.id, at, found, before, launch)
    })
    return {
      cancel: async () => {
        launch.cancelled = true
        undo?.()
      },
      // Only for a game that shares its program with others. By then it is followed, because that was asked for first.
      started: (pid) =>
        void files.then(() => {
          this.games = this.games.map((one) => (one.id === game.id ? { ...one, files: { ...one.files, pid } } : one))
          void this.save()
        })
    }
  }

  /** Takes a list that HdrController asked for, so that Windows is not asked twice. Never throws. */
  hear(list: Process[], full: boolean): void {
    try {
      this.heard = { list, at: this.time() }
      this.look(list, full, LISTEN_MS)
    } catch {
      // HDR has to go on, whatever goes wrong here.
    }
  }

  /** Forgets every counted number, and does not go on with games that are open now. */
  clear(): Promise<void> {
    for (const launch of this.launching) {
      if (launch.watch) launch.counting = false
      else launch.cancelled = true
    }
    this.times = {}
    this.onlyWatch()
    if (this.games.length === 0) clearTimeout(this.timer)
    return this.write()
  }

  /** The next start() goes on with games that are still open. */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    if (this.games.length > 0) await this.save()
  }

  private get on(): boolean {
    return this.options.settings().countPlaytime !== false
  }

  /** Milliseconds since 1970 when the app started, and steady from there. */
  private time(): number {
    return this.steady() + this.offset
  }

  private async runningNow(): Promise<Process[]> {
    if (this.heard && this.time() - this.heard.at < LAUNCH_LIMIT_MS) return this.heard.list
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<Process[]>((resolve) => (timer = setTimeout(() => resolve([]), LAUNCH_LIMIT_MS)))
    const list = await Promise.race([this.programs.names().catch(() => []), late])
    clearTimeout(timer)
    return list
  }

  /** Returns how to undo it. */
  private follow(id: string, launchedAt: number, files: GameFiles, before: Process[], { counting, watch }: { counting: boolean; watch: boolean }): () => void {
    const programs = files.programs.filter((name) => !XBOX_STARTER.test(name))
    if (programs.length === 0) {
      if (watch) this.onUnseen?.(id)
      if (!counting) return () => undefined
      const old = this.times[id]
      this.played(id, false)
      this.changed()
      return () => {
        if (old) this.times[id] = old
        else delete this.times[id]
        this.changed()
      }
    }
    const game: FollowedGame = {
      id,
      files: { ...files, programs },
      launchedAt,
      before: before.filter(({ name }) => programs.some((program) => sameShortName(program, name))).map(({ pid, name }) => ({ pid, name })),
      running: [],
      ...(watch && { watched: true }),
      ...(!counting && { uncounted: true })
    }
    this.games = [...this.games.filter((other) => other.id !== id), game]
    void this.save()
    this.pollIn(STARTING_POLL_MS + LISTEN_MS)
    return () => {
      // A program of the game may have been seen already, but then the launcher did open.
      this.games = this.games.filter((other) => other.id !== id || other.running.length > 0)
      void this.save()
    }
  }

  private pollIn(ms: number): void {
    clearTimeout(this.timer)
    if (this.closed || this.games.length === 0) return
    this.timer = setTimeout(() => void this.poll(), ms)
    this.timer.unref?.()
  }

  private async poll(): Promise<void> {
    if (this.stopIfOff()) return
    try {
      if (!this.resumed) this.resume(await this.programs.names())
      else {
        if (this.games.every(({ running }) => running.length > 0)) this.look(await this.programs.names(), false)
        if (this.games.some(({ running }) => running.length === 0)) this.look(await this.programs.list(), true)
      }
    } catch {
      // No answer says nothing about the games, so ask again later.
      this.pollIn(RUNNING_POLL_MS)
    }
  }

  /** While the app was closed a game can have closed too, and a new one with the same name was not started here. */
  private resume(list: Process[]): void {
    if (this.closed) return
    const now = this.time()
    const before = this.games
    this.games = before.filter((game) => (game.running.length > 0 ? stillRunning(game, list).length > 0 : game.launchedAt <= now && !hasClosed(game, now)))
    this.resumed = true
    this.lookedAt = now
    void this.save()
    this.tell(before)
    this.pollIn(STARTING_POLL_MS)
  }

  private look(list: Process[], full: boolean, listen = 0): void {
    if (!this.resumed || this.stopIfOff()) return
    const now = this.time()
    const gap = now - this.lookedAt
    this.lookedAt = now
    let news = false
    this.games = this.games.map((game) => {
      let running = stillRunning(game, list)
      if (running.length === 0 && full) running = findRunning(game, list.filter((one) => !includes(game.before, one)))
      if (running.length > 0 && !game.seen && !game.uncounted) {
        this.played(game.id, true)
        news = true
      }
      const counted = game.uncounted ? undefined : this.times[game.id]
      if (counted && running.length > 0 && game.running.length > 0 && gap <= LONGEST_GAP_MS) this.times[game.id] = { ...counted, ms: counted.ms + gap }
      return observe(game, running, now)
    })
    // Short names cannot show whether a launcher has handed over to the game.
    const open = full ? this.games.filter((game) => !hasClosed(game, now)) : this.games
    const before = this.games
    if (open.length < before.length) news = true
    this.games = open
    if (news) this.changed()
    else if (now - this.savedAt >= SAVE_EVERY_MS) void this.save()
    this.pollIn((open.every(({ running }) => running.length > 0) ? RUNNING_POLL_MS : STARTING_POLL_MS) + listen)
    this.tell(before)
  }

  /** True when there is nothing to do. */
  private stopIfOff(): boolean {
    if (this.closed || this.games.length === 0) return true
    if (this.on) return false
    const before = this.games.length
    this.onlyWatch()
    if (this.games.length < before) this.changed()
    if (this.games.length > 0) return false
    clearTimeout(this.timer)
    return true
  }

  /** Counting ends, and only what somebody waits for goes on. */
  private onlyWatch(): void {
    this.games = this.games.flatMap((game) => (game.watched ? [game.uncounted ? game : { ...game, uncounted: true as const }] : []))
  }

  /** Says which of these games have closed. Last, because the answer can start another one. */
  private tell(before: FollowedGame[]): void {
    for (const game of before) if (game.watched && !this.games.some(({ id }) => id === game.id)) this.onClosed?.(game.id, game.seen?.last ?? game.launchedAt)
  }

  private played(id: string, counting: boolean): void {
    const at = new Date(this.now()).toISOString()
    const { ms = 0, since = counting ? at : undefined } = this.times[id] ?? {}
    this.times[id] = { ms, lastPlayedAt: at, ...(since && { since }) }
  }

  private changed(): void {
    void this.save()
    this.onChange?.()
  }

  /** Failing to save only means that a crash loses what was counted since. */
  private save(): Promise<void> {
    return this.write().catch(() => undefined)
  }

  private write(): Promise<void> {
    this.savedAt = this.time()
    return this.options.file.save({ times: this.times, games: this.games })
  }
}

/** The names in either list can be short. */
const includes = (list: Process[], { pid, name }: Process): boolean => list.some((one) => one.pid === pid && sameShortName(one.name, name))
const stillRunning = ({ running }: FollowedGame, list: Process[]): Process[] => running.filter((one) => includes(list, one))
