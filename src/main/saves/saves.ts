import { randomBytes } from 'node:crypto'
import { lstat, mkdir, open, readdir, realpath, rename, rm, stat, statfs } from 'node:fs/promises'
import { win32 } from 'node:path'
import { MOST_LISTED, surplusOf, USUAL_FOLDER, type Backup, type BackupInside, type Extras, type InsideResult, type PlaceChoice, type RestorePlace, type RestorePlan, type RestorePlanResult, type SaveGame, type SaveKind, type SavePlace, type SavesChange, type SavesLink, type SavesState } from '../../shared/saves'
import { titleKey } from '../../shared/titles'
import type { Game, Result } from '../../shared/types'
import type { EmulatedSaves } from '../emulators/emulators'
import { describeError } from '../errors'
import { isOnline } from '../mods/anti-cheat'
import { CannotChange, copyWithHash, hashFile, inWords, PART, patiently } from '../mods/files'
import { folderName, keyOf } from '../mods/names'
import { idOf } from '../mods/places'
import { isMissing, type Run } from '../providers/system'
import type { RecycleBin } from '../storage/recycle'
import { isInside, samePath } from '../storage/steam-leftovers'
import { BadBackup, checkBackup, digestOf, fileNameOf, isAway, partsOf, readFileName, withBackup, writeBackup, writeWithNote, type Manifest, type Source } from './backup'
import { collect, printOf, type Collected } from './collect'
import { findPlaces, gameRoot, indexHomes, type Found, type Index, type Where } from './finder'
import { fetchFile } from './cloud'
import { portable, type Homes } from './homes'
import { emptyGame, type SavedGame, type SavedHead, type SavedSaves } from './record'
import { readUserKey, type FromRegistry } from './registry'
import { compare, prepare, run, undo, type FileChange, type Target } from './restore'
import { ignores, whyNotPlace, type Guarded } from './rules'
import { pathOf, readTyped } from './typed'

export interface SavesOptions {
  games(): Game[]
  /** Tools and what the user hid. They are backed up only when the user asks for it. */
  isAside(game: Game): boolean
  emulated?(rest: () => Promise<void>): Promise<EmulatedSaves>
  homes(): Promise<Homes>
  steamRoot(): Promise<string | undefined>
  ubisoftRoot(): Promise<string | undefined>
  run: Run
  /** The app's own folder, for copies that are being made or put back. */
  folder: string
  /** Where backups go until the user chooses another folder. */
  usual: string
  /** Folders that hold programs, and are no place for saves themselves. */
  roots: string[]
  /** Folders that no place for saves can be in. */
  closed: string[]
  file: { load(): Promise<SavedSaves>; save(saves: SavedSaves): Promise<void> }
  /** Whether any game is open. All copying then waits. */
  gameOpen(): Promise<boolean>
  /** Whether a program runs from this folder. Rejects when that is not known. */
  runsFrom(folder: string): Promise<boolean>
  bin: RecycleBin
  /** These ask the user, with a window of Windows. */
  chooseFolder(title: string, from?: string): Promise<string | undefined>
  chooseFile(title: string): Promise<string | undefined>
  chooseBackup(): Promise<string | undefined>
  openFolder(path: string): Promise<void>
  showFile(path: string): void
  onChange(): void
  now?(): number
  sleep?(ms: number): Promise<void>
}

/** Something with saves of its own: a game, or an emulator that keeps those of all its games together. */
interface Subject {
  id: string
  title: string
  system?: string
  game?: Game
  installed: boolean
  /** Known already, for emulated games. */
  given?: Found[]
  /** Folders with the programs that write these saves. */
  programs: string[]
  shared?: { games: number }
  within?: string
}

interface LookedAt {
  found: Found
  id: string
  collected: Collected
  registry?: FromRegistry
}
interface Look {
  at: number
  places: LookedAt[]
  online: boolean
}

interface Listed extends Backup {
  path: string
  digest?: string
}

interface Plan {
  token: string
  listed: Listed
  chosen: Map<number, string>
}

type No = { ok: false; error: string }

const SWEEP_MS = 10 * 60_000
const FIRST_SWEEP_MS = 45_000
/** Games write their last files after their window is gone, and Steam copies them. */
const SETTLE_MS = 12_000
/** Nobody played, so something else writes there. That should not push out what matters. */
const UNPLAYED_MS = 6 * 60 * 60_000
const QUIET_MS = 30_000
const WAIT_MS = 15_000
const ASK_EVERY_MS = 3_000
/** From Play until the game is seen. */
const LAUNCH_MS = 90_000
const TELL_EVERY_MS = 200
/** Whatever is still written to a file that is not complete changes it more often than this. */
const LEFT_MS = 10 * 60_000
const SPARE_BYTES = 200 * 1024 * 1024
const GB = 1024 ** 3
const LONG_WAIT = 'A game is open. Close it first.'

const fail = (error: string): No => ({ ok: false, error })
const OK: Result = { ok: true }
const newId = (): string => randomBytes(6).toString('hex')
const count = (number: number, one: string, many: string): string => `${number.toLocaleString('en')} ${number === 1 ? one : many}`

/** Nothing went wrong: the user stopped it, a game was opened, or the app closes. */
class Stopped extends Error {}

/** Finds the saves of games, copies them when they change, and puts a copy back when the user asks. */
export class Saves {
  private readonly looks = new Map<string, Look>()
  private readonly failed = new Map<string, string>()
  /** Games that are not installed, whose details the user opened. */
  private readonly asked = new Set<string>()
  private subjects: Subject[] = []
  private list: Listed[] = []
  private standing: SavesState['folder']['standing'] = 'new'
  private freeBytes?: number
  private oldBackups = 0
  private homes?: Homes
  private guarded?: Guarded
  private queue: Promise<unknown> = Promise.resolve()
  private looking?: { left: number; waiting?: true }
  private sweeping?: Promise<void>
  private again = false
  private work?: SavesState['work']
  private stuck?: string
  private restoring?: string
  private plan?: Plan
  private picked?: Map<string, string>
  private closed = false
  private wake: () => void = () => undefined
  /** Ends a wait at once when the app closes. */
  private readonly closing = new Promise<void>((resolve) => { this.wake = resolve })
  private halted = 0
  private launchedAt = -Infinity
  private busy = false
  /** Backups that a cloud app brought here for the user. Some of them go on saying that the file takes no space. */
  private readonly fetched = new Set<string>()
  /** Games that were open since their last backup. */
  private readonly played = new Set<string>()
  private playedUnknown = false
  private running: string[] = []
  private timer?: NodeJS.Timeout
  private askedAt = 0
  private toldAt = 0
  private cache?: SavesState
  private readonly prints = new WeakMap<Look, { choices: string; print: string }>()
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  private constructor(private readonly options: SavesOptions, private saved: SavedSaves) {
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  static async open(options: SavesOptions): Promise<Saves> {
    return new Saves(options, await options.file.load())
  }

  /** Undoes a restore that was cut short, and starts to look after the saves. */
  async start(): Promise<void> {
    await this.turn(async () => {
      await rm(this.making, { recursive: true, force: true }).catch(() => undefined)
      await this.recover().catch(() => undefined)
      await this.readFolder()
    }).catch(() => undefined)
    this.changed()
    this.later(FIRST_SWEEP_MS)
  }

  /** Waits for a restore that is under way, so that no game is left with half of its saves. */
  async close(): Promise<void> {
    this.closed = true
    this.wake()
    clearTimeout(this.timer)
    await this.sweeping?.catch(() => undefined)
    await this.queue.catch(() => undefined)
  }

  // Following games

  /** Called with every change in the app. `busy`: a game is open that the app counts hours for. */
  follow(running: string[], busy: boolean): void {
    const isOpen = busy || running.length > 0
    for (const id of running) this.played.add(id)
    if (isOpen && running.length === 0) this.playedUnknown = true
    const hasClosed = (this.busy && !isOpen) || this.running.some((id) => !running.includes(id))
    this.busy = isOpen
    this.running = running
    if (hasClosed) this.later(SETTLE_MS)
  }

  /** Whether a game can open now. Stops copies that are being made by themselves. */
  async beforePlay(gameId: string): Promise<Result> {
    const concerns = (id: string | undefined): boolean => id !== undefined && (id === gameId || id === this.withinOf(gameId))
    if (concerns(this.restoring)) return fail('Its saves are being put back. Wait until that is done.')
    if (concerns(this.saved.work?.gameId)) {
      await this.turn(() => this.recover()).catch(() => undefined)
      this.changed()
      if (this.saved.work) return fail(`A restore of its saves was cut short and is not undone yet, so the game could save over it. ${this.stuck ?? ''} See the Saves tab.`)
    }
    this.launchedAt = this.now()
    return OK
  }

  private withinOf(gameId: string): string | undefined {
    return this.subjects.find(({ id }) => id === gameId)?.within
  }

  private later(ms: number): void {
    if (this.closed) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.sweep().finally(() => this.later(SWEEP_MS)), ms)
    this.timer.unref?.()
  }

  // What the page shows

  get state(): SavesState {
    return (this.cache ??= this.view())
  }

  private view(): SavesState {
    const { seen, on, keep, limitGb, emulated, ignore, folder, old, work } = this.saved
    const backups = this.list.map(({ path: _, digest: _digest, ...one }): Backup => one)
    const bytes = backups.reduce((sum, one) => sum + one.bytes, 0)
    const path = folder ?? this.options.usual
    const cloud = /\\(OneDrive|Google Drive|My Drive|Dropbox|iCloudDrive|Box|MEGA|pCloud ?Drive|Nextcloud)(?: - [^\\]+)?(?:\\|$)/i.exec(path)?.[1]
    return {
      seen, on, keep, limitGb, emulated, ignore,
      folder: { path, usual: folder === undefined, standing: this.standing, ...(this.freeBytes !== undefined && { freeBytes: this.freeBytes }), ...(cloud && { cloud }) },
      ...(old && this.oldBackups > 0 && { old: { path: old, backups: this.oldBackups } }),
      games: this.subjects.flatMap((subject) => this.gameView(subject) ?? []),
      backups, bytes, ...(limitGb > 0 && bytes > limitGb * GB && { over: true as const }),
      ...(this.looking && { looking: this.looking }), ...(this.work && { work: this.work }),
      ...(work && !this.restoring && { stuck: { gameId: work.gameId, title: work.title, text: this.stuck ?? 'The app puts back what was there as soon as it can.' } })
    }
  }

  private gameView(subject: Subject): SaveGame | undefined {
    const { id, title, system, installed, shared, within } = subject
    const look = this.looks.get(id)
    if (!look) return undefined
    const saved = this.saved.games[id]
    const places = look.places.map((one): SavePlace => {
      const { found, collected } = one
      const changedAt = collected.entries.reduce((last, { mtime }) => Math.max(last, mtime), 0)
      return {
        id: one.id, label: saved?.labels[one.id] ?? found.label, path: found.path, is: found.is, from: found.from, on: this.isOn(saved, one),
        files: collected.entries.length + (one.registry ? 1 : 0), bytes: collected.bytes + (one.registry ? Buffer.byteLength(one.registry.text) : 0), ...(changedAt > 0 && { changedAt }), ...(collected.problem && { problem: collected.problem })
      }
    })
    const used = this.usedOf(saved, look)
    const failed = this.failed.get(id)
    const changed = used.length > 0 && (saved?.print !== this.printFor(id, look) || !this.hasBackup(id))
    return {
      id, title, ...(system && { system }), installed, on: !saved?.off, places, ...(changed && { changed: true as const }),
      ...(look.online && { online: true as const }), ...(shared && { shared }), ...(within && { within }), ...(failed && { failed })
    }
  }

  private isOn(saved: SavedGame | undefined, { id, collected }: LookedAt): boolean {
    return !saved?.skip.includes(id) && (collected.problem !== 'large' || saved?.want.includes(id) === true)
  }

  /** What a backup of this game would hold. */
  private usedOf(saved: SavedGame | undefined, look: Look): LookedAt[] {
    return look.places.filter((one) => this.isOn(saved, one) && (one.registry || one.collected.entries.length > 0) && one.collected.problem !== 'most')
  }
  private printOf(used: LookedAt[]): string {
    return printOf(used.map(({ found, collected }) => ({ key: found.key, collected })), used.flatMap(({ registry }) => registry?.hash ?? []))
  }

  /** Worked out once for each look, because a place can have thousands of files. */
  private printFor(id: string, look: Look): string {
    const saved = this.saved.games[id]
    const choices = JSON.stringify([saved?.skip, saved?.want])
    const known = this.prints.get(look)
    if (known?.choices === choices) return known.print
    const print = this.printOf(this.usedOf(saved, look))
    this.prints.set(look, { choices, print })
    return print
  }
  private hasBackup(id: string): boolean {
    return this.list.some((one) => one.gameId === id && !one.damaged)
  }

  private changed(): void {
    this.cache = undefined
    this.toldAt = this.now()
    this.options.onChange()
  }
  /** The page does not need to hear about every single file. */
  private tell(): void {
    this.cache = undefined
    if (this.now() - this.toldAt >= TELL_EVERY_MS) this.changed()
  }

  // Taking turns

  /** One thing at a time. */
  private turn<T>(run: () => Promise<T>): Promise<T> {
    const task = this.queue.then(() => {
      if (this.closed) throw new Stopped()
      return run()
    }).finally(() => {
      this.work = undefined
      this.cache = undefined
    })
    this.queue = task.catch(() => undefined)
    return task
  }

  /** With every reason in words. */
  private async words<T extends { ok: boolean }>(run: () => Promise<T>): Promise<T | No> {
    try {
      return await run()
    } catch (error) {
      return fail(this.reason(error))
    } finally {
      this.changed()
    }
  }

  private reason(error: unknown): string {
    if (error instanceof Stopped) return error.message || 'Stopped.'
    if (error instanceof CannotChange || error instanceof BadBackup) return error.message
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOSPC') return 'The drive is full.'
    console.error(`Something about saves failed: ${describeError(error)}`)
    return `That did not work. ${describeError(error)}`
  }

  /** Whether a game is open, or was started a moment ago. */
  private async isPlaying(): Promise<boolean> {
    return this.now() - this.launchedAt < LAUNCH_MS || (await this.options.gameOpen().catch(() => false))
  }

  /** For work that nobody waits for: waits while a game is open. */
  private rest = async (): Promise<void> => {
    if (this.now() - this.askedAt > ASK_EVERY_MS) {
      while (!this.closed && (await this.isPlaying())) {
        if (this.looking && !this.looking.waiting) {
          this.looking = { ...this.looking, waiting: true }
          this.changed()
        }
        await Promise.race([this.sleep(WAIT_MS), this.closing])
      }
      this.askedAt = this.now()
      if (this.looking?.waiting) this.looking = { left: this.looking.left }
    }
    if (this.closed) throw new Stopped()
  }

  /** For work inside a turn, which others wait for: gives it up when a game opens, because half of one is of no use to anybody. */
  private guard(byHand: boolean): () => Promise<void> {
    const round = this.halted
    let asked = this.now()
    return async () => {
      if (this.closed || (byHand && round !== this.halted)) throw new Stopped('Stopped.')
      if (this.now() - asked < ASK_EVERY_MS && this.now() - this.launchedAt > LAUNCH_MS) return
      asked = this.now()
      if (await this.isPlaying()) throw new Stopped('A game was opened, so the app stopped copying.')
    }
  }

  // Looking

  private get making(): string {
    return win32.join(this.options.folder, 'making')
  }
  private get target(): string {
    return this.saved.folder ?? this.options.usual
  }

  private async save(patch: Partial<SavedSaves>): Promise<void> {
    const next = { ...this.saved, ...patch }
    await this.options.file.save(next)
    this.saved = next
    this.cache = undefined
  }
  private async saveGame(id: string, title: string, patch: Partial<SavedGame>): Promise<void> {
    await this.save({ games: { ...this.saved.games, [id]: { ...(this.saved.games[id] ?? emptyGame(title)), title, ...patch } } })
  }

  private async where(): Promise<Where> {
    this.homes ??= await this.options.homes()
    const [steamRoot, ubisoftRoot] = await Promise.all([this.options.steamRoot().catch(() => undefined), this.options.ubisoftRoot().catch(() => undefined)])
    this.guarded = {
      roots: [...this.options.roots, ...Object.values(this.homes), ...(this.homes.Documents ? [win32.join(this.homes.Documents, 'My Games')] : [])],
      closed: [...this.options.closed, this.options.folder, ...[steamRoot].flatMap((root) => (root ? [win32.join(root, 'config'), win32.join(root, 'userdata')] : []))]
    }
    return { homes: this.homes, ...(steamRoot && { steamRoot }), ...(ubisoftRoot && { ubisoftRoot }) }
  }

  /** Everything that could have saves. */
  private async learn(rest: () => Promise<void> = this.rest): Promise<void> {
    const all = this.options.games()
    const emulated = this.saved.emulated ? await this.options.emulated?.(rest).catch((error: unknown) => {
      if (error instanceof Stopped) throw error
      return undefined
    }) : undefined
    const byId = new Map(all.map((game) => [game.id, game]))
    const subjects = all.filter((game) => game.store !== 'emulator' && ((game.installed && !this.options.isAside(game)) || this.saved.games[game.id] || this.asked.has(game.id))).map((game): Subject => ({
      id: game.id, title: game.title, game, installed: game.installed, programs: game.installed && game.installPath ? [game.installPath] : []
    }))
    for (const { emulator, name, path, program, games } of emulated?.shared ?? []) {
      subjects.push({ id: sharedId(emulator), title: `${name} saves`, system: name, installed: true, programs: [program], shared: { games: games.length }, given: [{ key: `Emulator ${name}`, path, label: 'Saves of all its games', is: 'folder', from: 'emulator' }] })
    }
    const within = new Map((emulated?.shared ?? []).flatMap(({ emulator, games }) => games.map((id) => [id, sharedId(emulator)] as const)))
    for (const { id, folders, program } of emulated?.games ?? []) {
      const game = byId.get(id)
      if (!game || (folders.length === 0 && !within.has(id) && !this.saved.games[id])) continue
      const given = folders.map(({ beside, path, names }): Found => ({ key: beside ? 'Next to the game' : 'Folder of the emulator', path, label: beside ? 'Next to the game' : 'Saves of the emulator', is: 'files', from: 'emulator', names }))
      subjects.push({ id, title: game.title, ...(game.system && { system: game.system }), game, installed: game.installed, given, programs: program ? [program] : [], ...(within.has(id) && { within: within.get(id)! }) })
    }
    this.subjects = subjects
    const known = new Set(subjects.map(({ id }) => id))
    for (const id of this.looks.keys()) if (!known.has(id)) this.looks.delete(id)
  }

  private async lookAt(subject: Subject, where: Where, index: Index, rest: () => Promise<void>): Promise<Look> {
    const saved = this.saved.games[subject.id]
    const own = (saved?.own ?? []).map(({ key, path, is }): Found => ({ key, path, is, label: win32.basename(path), from: 'own' }))
    const found = subject.given ?? (subject.game ? await findPlaces(subject.game, where, index) : [])
    // A place that the user added counts more than one that the app found in it or around it.
    const all = [...own, ...found.filter((one) => one.is === 'registry' || one.is === 'files' || !own.some((mine) => isInside(one.path, mine.path) || isInside(mine.path, one.path)))]
    const ignored = ignores(this.saved.ignore)
    const places: LookedAt[] = []
    for (const one of all) {
      const collected = await collect(one, ignored, rest)
      const registry = one.is === 'registry' ? await readUserKey(this.options.run, one.path, await this.temp('reg')) : undefined
      if (one.is !== 'registry' || registry) places.push({ found: one, id: idOf(one.key), collected, ...(registry && { registry }) })
    }
    const { game } = subject
    const look: Look = { at: this.now(), places, online: game !== undefined && places.length === 0 && (isOnline(game, win32.basename(game.installPath ?? '')) || (game.modes !== undefined && !game.modes.some((mode) => mode === 'single'))) }
    this.looks.set(subject.id, look)
    return look
  }

  private async temp(type: string): Promise<string> {
    await mkdir(this.making, { recursive: true })
    return win32.join(this.making, `${newId()}.${type}`)
  }

  /** Looks at all games, or at one. */
  async check(gameId?: string): Promise<Result> {
    if (gameId === undefined) {
      void this.sweep(true)
      return OK
    }
    // The page asks each time that somebody opens it, which can be during a game.
    if (this.looks.has(gameId) && (await this.isPlaying())) return OK
    return this.words(async () => {
      const subject = await this.turn(async () => {
        const one = await this.subject(gameId)
        await this.readFolder()
        const where = await this.where()
        await this.lookAt(one, where, one.given ? new Map() : await indexHomes(where.homes), async () => undefined)
        return one
      })
      this.failed.delete(subject.id)
      return OK
    })
  }

  private async subject(id: string): Promise<Subject> {
    const known = this.subjects.find((one) => one.id === id)
    if (known && (!known.game || this.options.games().some((game) => game.id === id && game.installed === known.installed))) return known
    this.asked.add(id)
    await this.learn(async () => undefined)
    const found = this.subjects.find((one) => one.id === id)
    if (!found) throw new CannotChange('The app found no saves of this game.')
    return found
  }

  /** Looks at every game and copies the saves that are not the ones in the last backup. */
  private sweep(byHand = false): Promise<void> {
    if (this.sweeping) {
      this.again = true
      return this.sweeping
    }
    const run = async (): Promise<void> => {
      do {
        this.again = false
        await this.sweepOnce(byHand)
      } while (this.again && !this.closed)
    }
    return (this.sweeping = run().catch((error: unknown) => {
      if (!(error instanceof Stopped)) console.error(`Looking for saves failed: ${describeError(error)}`)
    }).finally(() => {
      this.sweeping = undefined
      this.looking = undefined
      this.changed()
    }))
  }

  private async sweepOnce(byHand: boolean): Promise<void> {
    // Nobody has to see the round that comes every few minutes.
    const isShown = byHand || this.looks.size === 0
    if (isShown) this.looking = { left: this.subjects.length }
    this.changed()
    await this.rest()
    if (this.saved.work) await this.turn(() => this.recover()).catch(() => undefined)
    await this.turn(() => this.readFolder())
    await this.learn()
    const [playedUnknown, played] = [this.playedUnknown, new Set(this.played)]
    this.playedUnknown = false
    const where = await this.where()
    const index = await indexHomes(where.homes, this.rest)
    const subjects = [...this.subjects].sort((a, b) => Number(played.has(b.id)) - Number(played.has(a.id)))
    for (const [i, subject] of subjects.entries()) {
      if (isShown) {
        this.looking = { left: subjects.length - i }
        this.tell()
      }
      await this.rest()
      await this.turn(async () => {
        const look = await this.lookAt(subject, where, index, this.guard(false))
        const isPlayed = playedUnknown || played.has(subject.id) || subjects.some(({ id, within }) => within === subject.id && played.has(id))
        if (this.isDue(subject, look, isPlayed)) await this.backUp(subject, 'auto', { look })
        this.played.delete(subject.id)
      }).catch((error: unknown) => {
        if (error instanceof Stopped) {
          if (this.closed) throw error
          // A game was opened. This one comes again after it.
          this.again = true
          return
        }
        this.failed.set(subject.id, this.reason(error))
      })
      await this.sleep(1)
    }
  }

  private isDue(subject: Subject, look: Look, isPlayed: boolean): boolean {
    const saved = this.saved.games[subject.id]
    if (!this.saved.on || saved?.off || this.standing === 'gone') return false
    const used = this.usedOf(saved, look)
    if (used.length === 0) return false
    if (!this.hasBackup(subject.id)) return true
    if (saved?.print === this.printFor(subject.id, look)) return false
    if (!saved?.print || isPlayed) return true
    const last = Math.max(...used.flatMap(({ collected }) => collected.entries.map(({ mtime }) => mtime)), 0)
    return this.now() - (saved.autoAt ?? 0) > UNPLAYED_MS && this.now() - last > QUIET_MS
  }

  // The folder with the backups

  /** Lists the backups. Opens only those that are new and on this PC, so that a cloud app fetches none. */
  private async readFolder(): Promise<void> {
    const root = this.target
    this.standing = await this.standingOfFolder(root)
    this.freeBytes = this.standing === 'gone' ? undefined : await freeOn(root)
    this.oldBackups = this.saved.old ? (await listFiles(this.saved.old)).length : 0
    await removeLeftParts(root, this.now() - LEFT_MS)
    const all = [...this.subjects, ...this.options.games()]
    const owners: Owners = { all, byId: new Map(all.map((one) => [one.id, one])), byHash: new Map(all.map((one) => [idOf(one.id), one])) }
    const list = new Map<string, Listed>()
    const heads: Record<string, SavedHead> = {}
    for (const { path, folder } of await listFiles(root)) {
      const named = readFileName(win32.basename(path))!
      if (list.has(named.id)) continue
      const info = await lstat(path).catch(() => undefined)
      if (!info?.isFile()) continue
      const facts = { ...named, path, bytes: info.size, ...(isAway(info) && !this.fetched.has(named.id) && { online: true as const }) }
      let head = this.saved.heads[named.id]
      if (head && (head.size !== info.size || head.mtime !== info.mtimeMs)) head = undefined
      let damaged: string | undefined
      if (!head && !facts.online) {
        try {
          const manifest = await withBackup(path, async (one) => one)
          if (manifest.id !== named.id) throw new BadBackup('The name of this file belongs to another backup.')
          head = headOf(manifest, info.size, info.mtimeMs)
        } catch (error) {
          damaged = error instanceof BadBackup ? error.message : 'This file could not be read.'
        }
      }
      if (head) heads[named.id] = head
      list.set(named.id, listedOf(facts, head, folder, owners, damaged))
    }
    this.list = [...list.values()].sort((a, b) => b.at - a.at)
    if (this.standing !== 'gone' && JSON.stringify(heads) !== JSON.stringify(this.saved.heads)) await this.save({ heads })
    this.cache = undefined
  }

  private async standingOfFolder(path: string): Promise<SavesState['folder']['standing']> {
    const info = await lstat(path).catch(() => undefined)
    if (info?.isDirectory()) return 'ready'
    // The usual one is made with the first backup. Another one that is not there is on a drive that is not connected.
    return !info && (samePath(path, this.options.usual) || (await lstat(win32.dirname(path)).then((one) => one.isDirectory(), () => false))) ? 'new' : 'gone'
  }

  private async readyFolder(gameId: string, title: string, bytes: number): Promise<string> {
    const root = this.target
    this.standing = await this.standingOfFolder(root)
    if (this.standing === 'gone') throw new CannotChange('The folder for backups is not there now. Connect its drive, or choose another folder.')
    const folder = win32.join(root, folderName(title, idOf(gameId)))
    // The title can have changed since the last one.
    const existing = (await readdir(root).catch(() => [])).find((name) => name.endsWith(idOf(gameId)))
    const path = existing ? win32.join(root, existing) : folder
    await mkdir(path, { recursive: true })
    if (!(await lstat(path)).isDirectory()) throw new CannotChange('The folder for backups is a link to another place. Choose another folder.')
    await needSpace(root, bytes)
    return path
  }

  // Backing up

  /** `look`: when it was just made. Gives undefined when the last backup already has the same. */
  private async backUp(subject: Subject, kind: SaveKind, { look, note, always = false, more = [] }: { look?: Look; note?: string; always?: boolean; more?: Source[] }): Promise<Listed | undefined> {
    const guard = this.guard(kind === 'hand')
    const saved = this.saved.games[subject.id]
    let used = look ? this.usedOf(saved, look) : []
    if (!look) {
      const where = await this.where()
      used = this.usedOf(saved, await this.lookAt(subject, where, subject.given ? new Map() : await indexHomes(where.homes), guard))
    }
    const sources: Source[] = [...more, ...used.filter(({ found }) => !more.some(({ key }) => key === found.key)).map(({ id, found, collected, registry }): Source => ({
      key: found.key, label: saved?.labels[id] ?? found.label, is: found.is, from: found.from, root: collected.root, entries: collected.entries, ...(registry && { text: registry.text })
    }))]
    const print = this.printOf(used)
    if (sources.length === 0) throw new CannotChange('No saves were found for this game. Add the folder that has them.')
    const [bytes, total] = [sources.reduce((sum, { entries }) => sum + entries.reduce((all, one) => all + one.bytes, 0), 0), sources.reduce((sum, { entries }) => sum + entries.length, 0)]
    await mkdir(this.making, { recursive: true })
    await needSpace(this.making, bytes)
    const temp = win32.join(this.making, `${newId()}.zip`)
    this.work = { for: 'backup', title: subject.title, done: 0, total, ...(kind === 'hand' && { stops: true as const }) }
    this.tell()
    try {
      const head = { id: newId(), game: { id: subject.id, title: subject.title, ...(subject.system && { system: subject.system }) }, at: this.now(), kind, ...(note && { note }) }
      const manifest = await writeBackup(temp, head, sources, { missed: used.flatMap(({ collected }) => collected.missed), left: used.reduce((sum, { collected }) => sum + collected.left, 0) }, (done) => {
        this.work = { ...this.work!, done }
        this.tell()
      }, guard)
      const digest = digestOf(manifest)
      const usable = this.list.filter((one) => one.gameId === subject.id && !one.damaged)
      if (!always && manifest.missed.length === 0 && (usable[0]?.digest === digest || (saved?.digest === digest && usable.some((one) => one.digest === digest)))) {
        await this.saveGame(subject.id, subject.title, { print, ...(kind === 'auto' && { autoAt: this.now() }) })
        this.failed.delete(subject.id)
        return undefined
      }
      await checkBackup(temp, guard)
      const listed = await this.put(temp, manifest, subject)
      await this.saveGame(subject.id, subject.title, { digest, ...(manifest.missed.length === 0 && { print }), ...(kind === 'auto' && { autoAt: this.now() }) })
      this.failed.delete(subject.id)
      if (kind !== 'before') await this.prune(subject.id)
      return listed
    } finally {
      await rm(temp, { force: true }).catch(() => undefined)
    }
  }

  /** Copies a finished backup into the folder with a name that says it is not complete, checks it and gives it its name. */
  private async put(from: string, manifest: Manifest, subject: Owner, isPinned = false): Promise<Listed> {
    const { size } = await lstat(from)
    const folder = await this.readyFolder(subject.id, subject.title, size)
    const path = win32.join(folder, fileNameOf(manifest, isPinned))
    const part = `${path}${PART}`
    try {
      const { hash } = await copyWithHash(from, part)
      if ((await hashFile(part)) !== hash) throw new CannotChange('The copy in the folder for backups is not the same as what was written. Check that drive.')
      await rename(part, path)
    } catch (error) {
      await rm(part, { force: true }).catch(() => undefined)
      throw error
    }
    const info = await lstat(path)
    const head = headOf(manifest, info.size, info.mtimeMs)
    const listed = listedOf({ id: manifest.id, at: manifest.at, kind: manifest.kind, pinned: isPinned, path, bytes: info.size }, head, win32.basename(folder), { all: this.options.games(), byId: new Map([[subject.id, subject]]), byHash: new Map() })
    this.list = [listed, ...this.list.filter(({ id }) => id !== listed.id)].sort((a, b) => b.at - a.at)
    await this.save({ heads: { ...this.saved.heads, [manifest.id]: head } })
    return listed
  }

  /** Backs up these games, or all of them. */
  async backUpNow(ids: string[] | undefined, note?: string): Promise<Result> {
    const round = this.halted
    return this.words(async () => {
      if (await this.isPlaying()) return fail(LONG_WAIT)
      const isOne = ids?.length === 1
      const done = { made: 0, same: 0, bytes: 0 }
      const problems: string[] = []
      if (!ids) await this.turn(() => this.learn())
      const wanted = ids ?? this.subjects.filter((one) => !this.saved.games[one.id]?.off && !one.within).map(({ id }) => id)
      for (const id of new Set(wanted)) {
        if (round !== this.halted) break
        try {
          const subject = await this.turn(() => this.subject(id))
          const look = this.looks.get(id)
          // All means all with saves.
          if (!isOne && look && this.usedOf(this.saved.games[id], look).length === 0) continue
          const made = await this.turn(() => this.backUp(subject, 'hand', { always: isOne, ...(note && { note }) }))
          if (made) {
            done.made++
            done.bytes += made.bytes
            if (made.missed) problems.push(`${count(made.missed, 'file', 'files')} of ${made.title} could not be read`)
          } else done.same++
        } catch (error) {
          if (error instanceof Stopped) {
            if (error.message === 'Stopped.') break
            throw error
          }
          if (isOne) throw error
          problems.push(`${this.subjects.find((one) => one.id === id)?.title ?? 'A game'}: ${this.reason(error)}`)
        }
      }
      if (this.closed) throw new Stopped()
      const parts = [
        round !== this.halted && 'Stopped.',
        done.made > 0 && `${count(done.made, 'game was', 'games were')} backed up.`,
        done.same > 0 && `${count(done.same, 'game has', 'games have')} not changed since the last backup.`,
        problems.length > 0 && `${problems.slice(0, 3).join('. ')}${problems.length > 3 ? `. ${problems.length - 3} more did not work` : ''}.`.replace('..', '.')
      ].filter(Boolean)
      if (done.made + done.same === 0 && problems.length > 0) return fail(parts.join(' '))
      return { ok: true, note: parts.join(' ') || 'No saves were found.' }
    })
  }

  async stop(): Promise<Result> {
    this.halted++
    return OK
  }

  // Keeping and deleting

  /** Deletes the backups that are too many. */
  private async prune(gameId?: string, spare?: string): Promise<void> {
    const gone = new Set<string>()
    const stays = new Set(spare ? [spare] : [])
    // Again, because another one can go for the space of a file that Windows did not delete.
    for (let going = surplusOf(this.list, this.saved, gameId, stays); going.length > 0; going = surplusOf(this.list, this.saved, gameId, stays)) {
      for (const one of going) (await deleteBackup(one).then(() => gone, () => stays)).add(one.id)
      this.list = this.list.filter(({ id }) => !gone.has(id))
    }
    if (gone.size === 0) return
    await this.save({ heads: Object.fromEntries(Object.entries(this.saved.heads).filter(([id]) => !gone.has(id))) })
  }

  async remove(ids: string[]): Promise<Result> {
    return this.words(() => this.turn(async () => {
      const chosen = this.list.filter(({ id }) => ids.includes(id))
      if (chosen.length === 0) return fail('These backups are no longer there.')
      const letter = this.target[0]!.toUpperCase()
      const room = await this.options.bin.room(letter).catch(() => undefined)
      if (room !== undefined && room < chosen.reduce((sum, { bytes }) => sum + bytes, 0)) return fail(`The Recycle Bin of ${letter}: has no room for them, so Windows would delete them for good. Delete them in their folder if you want that.`)
      const gone: string[] = []
      for (const one of chosen) {
        const isGone = await isStillThere(one) ? await this.options.bin.put(one.path).then(() => true, () => false) : true
        if (isGone) gone.push(one.id)
      }
      this.list = this.list.filter(({ id }) => !gone.includes(id))
      await this.save({ heads: Object.fromEntries(Object.entries(this.saved.heads).filter(([id]) => !gone.includes(id))) })
      return gone.length === chosen.length ? { ok: true, note: `${count(gone.length, 'backup is', 'backups are')} in the Recycle Bin.` } : fail(`Windows did not move ${count(chosen.length - gone.length, 'backup', 'backups')} to the Recycle Bin.`)
    }))
  }

  // Changing choices

  change(change: SavesChange): Promise<Result> {
    return this.words(async (): Promise<Result> => {
      switch (change.do) {
        case 'seen':
          await this.save({ seen: true })
          return OK
        case 'on':
          await this.save({ on: change.on, seen: true })
          if (change.on) void this.sweep()
          return OK
        case 'emulated':
          await this.save({ emulated: change.on })
          void this.sweep()
          return OK
        case 'keep':
          await this.save({ keep: change.to })
          await this.turn(() => this.prune())
          return OK
        case 'limit':
          await this.save({ limitGb: change.to })
          await this.turn(() => this.prune())
          return OK
        case 'ignore':
          await this.save({ ignore: change.patterns })
          void this.sweep()
          return OK
        case 'game': {
          await this.saveGame(change.id, this.titleOf(change.id), { off: change.on ? undefined : true })
          if (change.on) void this.sweep()
          return OK
        }
        case 'place':
        case 'label':
        case 'dropPlace':
          return this.changePlace(change)
        case 'pin':
          return this.turn(() => this.pin(change.backup, change.on))
        case 'note':
          return this.turn(() => this.changeNote(change.backup, change.note))
        case 'usualFolder':
          return this.turn(() => this.useFolder(undefined))
        case 'forgetOld':
          await this.save({ old: undefined })
          this.oldBackups = 0
          return OK
        case 'copyOld':
          return this.turn(() => this.copyOld())
        case 'finish':
          await this.turn(() => this.recover())
          return { ok: true, note: 'The saves are as they were before the restore.' }
        case 'giveUp':
          return this.turn(() => this.giveUp())
      }
    })
  }

  private titleOf(id: string): string {
    const title = this.subjects.find((one) => one.id === id)?.title ?? this.options.games().find((one) => one.id === id)?.title ?? this.saved.games[id]?.title
    if (!title) throw new CannotChange('This game is no longer in your library.')
    return title
  }

  private async changePlace(change: Extract<SavesChange, { place: string }>): Promise<Result> {
    const title = this.titleOf(change.id)
    const saved = this.saved.games[change.id] ?? emptyGame(title)
    const place = this.looks.get(change.id)?.places.find(({ id }) => id === change.place)
    if (!place) return fail('This place is no longer in the list.')
    const without = (list: string[]): string[] => list.filter((id) => id !== change.place)
    if (change.do === 'place') {
      await this.saveGame(change.id, title, change.on ? { skip: without(saved.skip), want: [...without(saved.want), change.place] } : { skip: [...without(saved.skip), change.place], want: without(saved.want) })
      return OK
    }
    if (change.do === 'label') {
      const { [change.place]: _, ...labels } = saved.labels
      await this.saveGame(change.id, title, { labels: change.label ? { ...labels, [change.place]: change.label } : labels })
      return OK
    }
    if (place.found.from !== 'own') return fail('The app finds this place by itself. Turn it off to leave it out.')
    await this.saveGame(change.id, title, { own: saved.own.filter(({ key }) => key !== place.found.key), skip: without(saved.skip), want: without(saved.want) })
    return this.check(change.id)
  }

  private async pin(id: string, on: boolean): Promise<Result> {
    const one = this.known(id)
    const path = win32.join(win32.dirname(one.path), win32.basename(one.path).replace(/( kept)?( [0-9a-f]{12}\.zip)$/, (_, _kept, rest: string) => `${on ? ' kept' : ''}${rest}`))
    if (!(await isStillThere(one))) throw new CannotChange('This backup is no longer there.')
    if (path !== one.path) await rename(one.path, path)
    const { pinned: _, ...rest } = one
    this.list = this.list.map((other) => (other === one ? { ...rest, path, ...(on && { pinned: true as const }) } : other))
    if (!on) await this.prune(one.gameId, one.id)
    return OK
  }

  /** The note is in the file, so that other PCs have it too. A new file takes the place of the old one, and only after all of it was read. */
  private async changeNote(id: string, note: string | undefined): Promise<Result> {
    if (await this.isPlaying()) return fail(LONG_WAIT)
    const one = await this.here(id)
    if (one.note === note) return OK
    const part = `${one.path}${PART}`
    try {
      const before = await lstat(one.path)
      await needSpace(win32.dirname(one.path), before.size)
      this.work = { for: 'note', title: one.title, done: 0, total: (one.files ?? 0) * 2, stops: true }
      this.tell()
      // What an earlier try left when the app ended there.
      await rm(part, { force: true })
      const manifest = await writeWithNote(one.path, part, note, () => {
        this.work = { ...this.work!, done: this.work!.done + 1 }
        this.tell()
      }, this.guard(true))
      const [info, now] = [await lstat(part), await lstat(one.path)]
      if (now.size !== before.size || now.mtimeMs !== before.mtimeMs) throw new CannotChange('Something else changed this backup in the meantime. Try again.')
      await patiently(() => rename(part, one.path))
      const { note: _, ...rest } = one
      this.list = this.list.map((other) => (other === one ? { ...rest, bytes: info.size, ...(note && { note }) } : other))
      // Without this, the app reads the file again.
      await this.save({ heads: { ...this.saved.heads, [id]: headOf(manifest, info.size, info.mtimeMs) } }).catch(() => undefined)
      return OK
    } catch (error) {
      await rm(part, { force: true }).catch(() => undefined)
      throw new CannotChange(`${this.reason(inWords(error, win32.basename(one.path)))} The backup is as it was.`)
    }
  }

  /** What the user typed for a folder or a file that is there. Nothing opens it before its words have passed. */
  private async findTyped(text: string): Promise<{ path: string; is: 'folder' | 'file' }> {
    const typed = readTyped(text)
    const path = pathOf(typed, (await this.where()).homes)
    try {
      const info = await stat(path)
      if (info.isDirectory() || info.isFile()) return { path, is: info.isFile() ? 'file' : 'folder' }
    } catch (error) {
      if (!isMissing(error)) throw new CannotChange(`Windows does not let the app open ${path}.`)
      const drive = path.slice(0, 3)
      throw new CannotChange(await stat(drive).then(() => `There is no ${path} on this PC.`, () => `The drive ${drive[0]}: is not there now.`))
    }
    throw new CannotChange('This is not a folder or a file.')
  }

  private async findTypedFolder(text: string): Promise<string> {
    const { path, is } = await this.findTyped(text)
    if (is === 'file') throw new CannotChange('This is a file. Enter a folder.')
    return path
  }

  /** The user chooses the folder with the saves of a game, or one file. */
  async pickPlace(gameId: string, choice: PlaceChoice): Promise<Result> {
    return this.words(async () => {
      const title = this.titleOf(gameId)
      const { path: chosen, is } = typeof choice === 'object' ? await this.findTyped(choice.path)
        : { is: choice, path: choice === 'folder' ? await this.options.chooseFolder(`Choose the folder with the saves of ${title}`) : await this.options.chooseFile(`Choose the file with the saves of ${title}`) }
      if (!chosen) return OK
      return this.turn(async () => {
        const path = await this.acceptPlace(chosen, is)
        const { homes } = await this.where()
        const saved = this.saved.games[gameId] ?? emptyGame(title)
        if (saved.own.some((one) => samePath(one.path, path))) return fail('This place is in the list already.')
        const game = this.options.games().find(({ id }) => id === gameId)
        const root = game && (await gameRoot(game))
        const key = portable(path, homes, root ? [['Game', root]] : [])
        await this.saveGame(gameId, title, { own: [...saved.own, { key, path, is }], want: [...saved.want, idOf(key)] })
        const subject = await this.subject(gameId)
        const look = await this.lookAt(subject, await this.where(), new Map(), async () => undefined)
        const place = look.places.find((one) => one.found.key === key)
        // Looks again with everything that is known about the user's folders.
        void this.check(gameId)
        const { problem, entries = [], bytes = 0 } = place?.collected ?? {}
        if (problem === 'most') return { ok: true, note: 'This folder has more files than a backup can hold, so it stays out. Choose the folder that has only the saves.' }
        if (entries.length === 0) return { ok: true, note: 'The place was added. There are no files in it yet that could be saves.' }
        return { ok: true, note: `The place was added: ${count(entries.length, 'file', 'files')}, ${Math.max(1, Math.round(bytes / 1024 ** 2))} MB.` }
      })
    })
  }

  private async acceptPlace(chosen: string, is: 'folder' | 'file'): Promise<string> {
    await this.where()
    const path = (await realpath(chosen)).replace(/(?<!:)\\+$/, '')
    const folder = is === 'file' ? win32.dirname(path) : path
    const info = await lstat(path)
    if (is === 'file' ? !info.isFile() : !info.isDirectory()) throw new CannotChange(`Choose a ${is}.`)
    const why = whyNotPlace(is === 'file' ? path : folder, this.guarded!) ?? ([this.target, this.options.usual].some((one) => isInside(folder, one) || (is === 'folder' && isInside(one, folder))) ? 'The backups are in this folder. Choose the folder that has only the saves.' : undefined)
    if (why) throw new CannotChange(why)
    return path
  }

  // Another folder

  async pickFolder(typed?: string): Promise<Result> {
    return this.words(async () => {
      const chosen = typed !== undefined ? await this.findTypedFolder(typed) : await this.options.chooseFolder('Choose the folder for backups of your saves', this.standing === 'ready' ? this.target : undefined)
      if (!chosen) return OK
      return this.turn(async () => this.useFolder(await this.acceptFolder(chosen)))
    })
  }

  /** A folder with other things in it gets one of its own inside. */
  private async acceptFolder(chosen: string): Promise<string> {
    const { homes } = await this.where()
    const path = (await realpath(chosen)).replace(/\\+$/, '')
    if (!/^[a-z]:(?:\\|$)/i.test(path)) throw new CannotChange('Choose a folder on a drive. For a folder in your network, give it a letter in Windows first.')
    const isOwn = win32.basename(path) === USUAL_FOLDER || (path.length > 3 && ((await readdir(path)).length === 0 || (await listFiles(path)).length > 0))
    const folder = isOwn ? path : win32.join(path, USUAL_FOLDER)
    const data = [homes.AppData, homes.LocalAppData, homes.LocalLow, homes.ProgramData].filter((one) => one !== undefined)
    if ([...this.options.closed, this.options.folder, ...data].some((one) => isInside(folder, one))) throw new CannotChange('Choose a folder that is not of Windows or of a program.')
    const games = this.options.games().flatMap(({ installPath, installed, store }) => (installed && installPath && store !== 'emulator' ? [installPath] : []))
    if (games.some((one) => isInside(folder, one))) throw new CannotChange('This folder is in a game, and goes away when you uninstall that. Choose another one.')
    const places = [...this.looks.values()].flatMap((look) => look.places.filter(({ found }) => found.is === 'folder').map(({ found }) => found.path))
    if (places.some((one) => isInside(folder, one))) throw new CannotChange('A game has its saves in this folder. Choose another one.')
    return folder
  }

  private async useFolder(folder: string | undefined): Promise<Result> {
    const [before, after] = [this.target, folder ?? this.options.usual]
    if (samePath(before, after)) return { ok: true, note: 'This folder is in use already.' }
    try {
      await mkdir(after, { recursive: true })
      const test = win32.join(after, `test ${newId()}${PART}`)
      await (await open(test, 'wx')).close()
      await rm(test)
    } catch {
      return fail('The app cannot write in this folder. Choose another one.')
    }
    const { folder: _folder, old: _old, ...rest } = this.saved
    const old = (await listFiles(before)).length > 0 ? before : undefined
    const next = { ...rest, ...(folder && { folder }), ...(old && { old }) }
    await this.options.file.save(next)
    this.saved = next
    await this.readFolder()
    void this.sweep()
    const found = this.list.length
    return { ok: true, note: found > 0 ? `Backups go to this folder now. It has ${count(found, 'backup', 'backups')} already.` : 'Backups go to this folder now.' }
  }

  private async copyOld(): Promise<Result> {
    const { old } = this.saved
    if (!old) return OK
    if (await this.isPlaying()) return fail(LONG_WAIT)
    const guard = this.guard(true)
    const files = await listFiles(old)
    let copied = 0
    for (const [i, { path, folder }] of files.entries()) {
      this.work = { for: 'copy', title: 'the backups', done: i, total: files.length, stops: true }
      this.tell()
      await guard()
      const id = readFileName(win32.basename(path))!.id
      if (this.list.some((one) => one.id === id)) continue
      const to = win32.join(this.target, folder, win32.basename(path))
      const { size } = await lstat(path)
      await needSpace(this.target, size)
      await mkdir(win32.dirname(to), { recursive: true })
      const part = `${to}${PART}`
      await rm(part, { force: true })
      const { hash } = await copyWithHash(path, part)
      if ((await hashFile(part)) !== hash) throw new CannotChange('A copy is not the same as the backup. Check the drive of the new folder.')
      await rename(part, to)
      copied++
    }
    await this.save({ old: undefined })
    await this.readFolder()
    return { ok: true, note: `${count(copied, 'backup was', 'backups were')} copied. The old folder still has them too.` }
  }

  /** Takes a backup file from anywhere into the folder, for example from another PC. */
  async addFile(): Promise<Result> {
    return this.words(async () => {
      const chosen = await this.options.chooseBackup()
      if (!chosen) return OK
      return this.turn(async () => {
        this.work = { for: 'check', title: win32.basename(chosen).slice(0, 100), done: 0, total: 0 }
        this.changed()
        const manifest = await checkBackup(chosen)
        const same = this.list.find(({ id }) => id === manifest.id)
        if (same) return { ok: true, note: `This backup of ${same.title} is in the list already.` }
        // Pinned, because the user went to get it.
        const listed = await this.put(chosen, manifest, manifest.game, true)
        return { ok: true, note: `The backup of ${listed.title} was added and pinned.` }
      })
    })
  }

  async openLink(link: SavesLink): Promise<Result> {
    return this.words(async () => {
      if (link.to === 'folder') {
        await mkdir(this.target, { recursive: true }).catch(() => undefined)
        if ((await this.standingOfFolder(this.target)) !== 'ready') return fail('The folder for backups is not there now.')
        await this.options.openFolder(this.target)
      } else if (link.to === 'backup') this.options.showFile(this.known(link.id).path)
      else {
        const found = this.looks.get(link.id)?.places.find(({ id }) => id === link.place)?.found
        if (!found || found.is === 'registry') return fail('This place cannot be opened.')
        if (found.is === 'file') this.options.showFile(found.path)
        else await this.options.openFolder(found.path)
      }
      return OK
    })
  }

  // Looking into a backup and restoring

  private known(id: string): Listed {
    const found = this.list.find((one) => one.id === id)
    if (!found) throw new CannotChange('This backup is no longer there.')
    return found
  }

  /** The file, after the cloud app has fetched it if it had to. */
  private async here(id: string): Promise<Listed> {
    const one = this.known(id)
    if (one.damaged) throw new BadBackup(one.damaged)
    const info = await lstat(one.path).catch(() => undefined)
    if (!info?.isFile()) throw new CannotChange('This backup is no longer there.')
    if (!isAway(info) || this.fetched.has(id)) return one
    const guard = this.guard(true)
    this.work = { for: 'cloud', title: one.title, done: 0, total: info.size, stops: true }
    this.changed()
    await fetchFile(one.path, info.size, guard, (done) => {
      this.work = { ...this.work!, done }
      this.tell()
    })
    this.fetched.add(id)
    await this.readFolder()
    this.work = undefined
    return this.here(id)
  }

  async inside(id: string): Promise<InsideResult> {
    return this.words(() => this.turn(async () => {
      const { path } = await this.here(id)
      return withBackup(path, async (manifest): Promise<InsideResult> => {
        const inside: BackupInside = {
          id, ...(manifest.note && { note: manifest.note }), places: partsOf(manifest), files: manifest.files.slice(0, MOST_LISTED).map(({ place, path: file, bytes }) => ({ place, path: file, bytes })),
          total: manifest.files.length, missed: manifest.missed.slice(0, 100), left: manifest.left
        }
        return { ok: true, inside }
      })
    }))
  }

  async planRestore(id: string): Promise<RestorePlanResult> {
    return this.words(() => this.turn(async () => ({ ok: true as const, plan: await this.makePlan(id, new Map()) })))
  }

  /** The user chooses where a place of the backup is on this PC. */
  async pickRestorePlace(token: string, place: number, typed?: string): Promise<RestorePlanResult> {
    return this.words(async (): Promise<RestorePlanResult> => {
      const { plan } = this
      if (plan?.token !== token) return fail('Open the backup again.')
      const chosen = typed !== undefined ? await this.findTypedFolder(typed) : await this.options.chooseFolder('Choose the folder that these saves go into')
      if (!chosen) return { ok: true }
      return this.turn(async () => {
        const folder = await this.acceptPlace(chosen, 'folder')
        if ([...plan.chosen].some(([other, path]) => other !== place && (isInside(path, folder) || isInside(folder, path)))) throw new CannotChange('Another part of this backup goes there already.')
        return { ok: true, plan: await this.makePlan(plan.listed.id, new Map([...plan.chosen, [place, folder]])) }
      })
    })
  }

  private async makePlan(id: string, chosen: Map<number, string>): Promise<RestorePlan> {
    this.plan = undefined
    const listed = await this.here(id)
    return withBackup(listed.path, async (manifest) => {
      const { targets, places } = await this.targetsOf(listed, manifest, chosen)
      const changes = await compare(manifest.files, targets)
      const token = newId()
      this.plan = { token, listed, chosen }
      this.planned = shapeOf(changes)
      const shown = changes.filter((one): one is FileChange & { state: 'new' | 'replace' | 'extra' } => one.state !== 'same')
      const number = (state: FileChange['state']): number => changes.filter((one) => one.state === state).length
      const changedAt = Math.max(0, ...changes.map(({ now }) => now?.mtime ?? 0))
      const subject = this.subjects.find((one) => one.id === listed.gameId)
      return {
        token, backup: id, gameId: listed.gameId, title: listed.title, at: listed.at, places, missed: manifest.missed.length,
        files: [...shown].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)).slice(0, MOST_LISTED).map(({ place, path, state }) => ({ place, path, state })),
        count: { new: number('new'), replace: number('replace'), same: number('same'), extra: number('extra') },
        ...(changedAt > 0 && { changedAt: Math.round(changedAt) }), ...(subject?.shared && { shared: true as const }),
        ...((subject?.game?.store === 'steam' || manifest.places.some(({ from }) => from === 'steam')) && { steam: true as const })
      }
    })
  }
  private planned?: string

  /** Finds each place of a backup on this PC, from what this PC knows and never from what the backup says. */
  private async targetsOf(listed: Listed, manifest: Manifest, chosen: Map<number, string>): Promise<{ targets: Target[]; places: RestorePlace[] }> {
    const subject = await this.subject(listed.gameId).catch(() => undefined)
    const where = await this.where()
    const index = subject && !subject.given ? await indexHomes(where.homes) : new Map()
    const look = subject && (await this.lookAt(subject, where, index, async () => undefined))
    // A game that was never opened here has no folder for its saves yet.
    const expected = subject?.game && !subject.given ? await findPlaces(subject.game, where, index, true) : []
    const targets: Target[] = []
    const places: RestorePlace[] = []
    for (const [place, part] of partsOf(manifest).entries()) {
      const { key, is, from } = manifest.places[place]!
      if (is === 'registry' || from === 'xbox') {
        places.push({ ...part, state: 'never' })
        continue
      }
      const pick = chosen.get(place)
      const known = pick ? undefined : look?.places.map(({ found }) => found).find((one) => one.key === key && one.is === is) ?? expected.find((one) => one.key === key && one.is === is)
      const folder = pick ?? (known && (is === 'file' ? win32.dirname(known.path) : known.path))
      const isFit = !known || is !== 'file' || manifest.files.every((file) => file.place !== place || keyOf(file.path) === keyOf(win32.basename(known.path)))
      if (!folder || !isFit) {
        places.push({ ...part, state: 'ask' })
        continue
      }
      const present = known ? await collect(known, ignores(this.saved.ignore)) : is === 'folder' ? await collect({ path: folder, is: 'folder', from: 'own' }, ignores(this.saved.ignore)) : undefined
      if (present?.problem && present.problem !== 'missing' && present.problem !== 'large') throw new CannotChange(present.problem === 'most' ? `${folder} has far more files than saves need, so the app does not touch it.` : `${folder} cannot be read or leads to another place, so the app does not touch it.`)
      targets.push({ place, folder, present: present?.entries ?? [] })
      places.push({ ...part, state: 'ready', to: is === 'file' && known ? known.path : folder })
    }
    return { targets, places }
  }

  /** Puts a backup back as `planRestore` showed it. */
  async restore(token: string, extras: Extras): Promise<Result> {
    return this.words(() => this.turn(async (): Promise<Result> => {
      const { plan, planned } = this
      if (plan?.token !== token) return fail('Look at the backup again before you restore it.')
      if (this.saved.work) await this.recover()
      const { listed } = plan
      const subject = this.subjects.find((one) => one.id === listed.gameId)
      const programs = subject?.programs ?? []
      await this.mustBeClosed(programs)
      this.restoring = listed.gameId
      this.work = { for: 'restore', title: listed.title, done: 0, total: 0 }
      this.changed()
      const id = newId()
      const vault = win32.join(this.options.folder, 'restoring', id)
      try {
        const { path } = await this.here(listed.id)
        // Every file in it, before anything else happens.
        await checkBackup(path)
        const { note } = await withBackup(path, async (manifest, read) => {
          const { targets } = await this.targetsOf(listed, manifest, plan.chosen)
          const changes = await compare(manifest.files, targets)
          if (shapeOf(changes) !== planned) throw new CannotChange('The saves on this PC have changed since you looked. Look at the backup again.')
          const doing = changes.filter(({ state }) => state === 'new' || state === 'replace' || (state === 'extra' && extras === 'remove'))
          if (doing.length === 0) return { note: 'Nothing had to change. The saves are the same as in this backup.' }
          const going = doing.filter(({ now }) => now !== undefined)
          const safety = going.length > 0 ? await this.keepPresent(listed, subject, manifest, targets, going) : undefined
          const bytes = doing.reduce((sum, { file }) => sum + (file?.bytes ?? 0), 0)
          await mkdir(vault, { recursive: true })
          await needSpace(vault, bytes * 2)
          for (const { folder } of targets) await needSpace(folder, bytes)
          this.work = { for: 'restore', title: listed.title, done: 0, total: doing.length * 2 }
          const step = (): void => {
            this.work = { ...this.work!, done: this.work!.done + 1 }
            this.tell()
          }
          const steps = await prepare(changes, targets, extras === 'remove', vault, read, step)
          await this.mustBeClosed(programs)
          await this.save({ work: { gameId: listed.gameId, title: listed.title, vault: id, programs, ...steps } })
          try {
            await run(this.saved.work!, vault, step)
          } catch (error) {
            const problem = await this.recover().then(() => undefined, (again: unknown) => again)
            throw new CannotChange(problem ? `${this.reason(error)} Not everything could be put back yet. The app has copies of all files and tries again by itself.` : `${this.reason(error)} Everything is as it was before.`)
          }
          await this.save({ work: undefined })
          return { note: [`${count(doing.filter(({ file }) => file).length, 'file was', 'files were')} put back.`, extras === 'remove' && going.some(({ state }) => state === 'extra') && 'Newer files were removed.', safety && 'What was there before is in a backup.'].filter(Boolean).join(' ') }
        })
        if (subject) {
          const where = await this.where()
          const look = await this.lookAt(subject, where, subject.given ? new Map() : await indexHomes(where.homes), async () => undefined)
          // These saves are in a backup already, so nothing needs a new one until they change again.
          await this.saveGame(subject.id, subject.title, { print: this.printOf(this.usedOf(this.saved.games[subject.id], look)), ...(listed.digest && { digest: listed.digest }) })
        }
        await this.prune(listed.gameId, listed.id)
        return { ok: true, note }
      } finally {
        this.restoring = undefined
        this.plan = undefined
        if (!this.saved.work) await rm(vault, { recursive: true, force: true }).catch(() => undefined)
      }
    }))
  }

  /** A complete copy of what a restore changes. Without it, there is no restore. */
  private async keepPresent(listed: Listed, subject: Subject | undefined, manifest: Manifest, targets: Target[], going: FileChange[]): Promise<Listed> {
    const more: Source[] = []
    for (const { place, folder, present } of targets) {
      const { key, label, is, from } = manifest.places[place]!
      // Also the files that are left out of other backups, because they can be replaced now.
      const entries = new Map(present.map((one) => [keyOf(one.path), one]))
      for (const { path } of going.filter((one) => one.place === place)) {
        const info = await lstat(win32.join(folder, path))
        entries.set(keyOf(path), { path, bytes: info.size, mtime: Math.round(info.mtimeMs) })
      }
      if (entries.size > 0) more.push({ key, label, is, from, root: folder, entries: [...entries.values()] })
    }
    const made = await this.backUp(subject ?? { id: listed.gameId, title: listed.title, ...(listed.system && { system: listed.system }), installed: false, programs: [] }, 'before', { always: true, more, look: this.looks.get(listed.gameId) ?? { at: 0, places: [], online: false } })
    if (!made || made.missed) {
      throw new CannotChange('The app could not copy all of the present saves first, so nothing was changed. Close the programs that use them, and try again.')
    }
    await withBackup(made.path, async (copy) => {
      const kept = new Set(copy.files.map(({ place, path, hash }) => `${copy.places[place]!.key}|${keyOf(path)}|${hash}`))
      if (going.some(({ place, path, now }) => !kept.has(`${manifest.places[place]!.key}|${keyOf(path)}|${now!.hash}`))) throw new CannotChange('The saves changed while they were copied, so nothing was changed. Try again.')
    })
    return made
  }

  private async mustBeClosed(programs: string[]): Promise<void> {
    if (await this.options.gameOpen()) throw new CannotChange(LONG_WAIT)
    for (const folder of programs) {
      if (!(await lstat(folder).catch(() => undefined))) continue
      const runs = await this.options.runsFrom(folder).catch(() => {
        throw new CannotChange('Windows did not say whether this game is open, so nothing was changed. Try again.')
      })
      if (runs) throw new CannotChange('A program in the folder of this game is open. Close it first.')
    }
  }

  /** Puts everything back that a restore which was cut short has done. Can be done again. */
  private async recover(): Promise<void> {
    const { work } = this.saved
    if (!work) {
      await rm(win32.join(this.options.folder, 'restoring'), { recursive: true, force: true }).catch(() => undefined)
      return
    }
    const vault = win32.join(this.options.folder, 'restoring', work.vault)
    try {
      await this.mustBeClosed(work.programs)
      await undo(work, vault)
      await this.save({ work: undefined })
      this.stuck = undefined
      await rm(vault, { recursive: true, force: true }).catch(() => undefined)
    } catch (error) {
      this.stuck = this.reason(error)
      throw error
    }
  }

  /** The user keeps the files as they are now. The copies go to the Recycle Bin. */
  private async giveUp(): Promise<Result> {
    const { work } = this.saved
    if (!work) return OK
    await this.options.bin.put(win32.join(this.options.folder, 'restoring', work.vault)).catch(() => undefined)
    await this.save({ work: undefined })
    this.stuck = undefined
    return { ok: true, note: 'The files stay as they are now. The backup from before the restore is still in the list.' }
  }
}

const ORDER = ['extra', 'replace', 'new']
const sharedId = (emulator: string): string => `other:saves-${emulator}`

/** Tells two plans apart. */
const shapeOf = (changes: FileChange[]): string => changes.map(({ place, path, state, now }) => `${place}|${path}|${state}|${now?.hash ?? ''}`).sort().join('\n')

/** Who the backups can belong to. */
interface Owners {
  all: Owner[]
  byId: Map<string, Owner>
  byHash: Map<string, Owner>
}
type Owner = Pick<Subject, 'id' | 'title' | 'system'>

function listedOf(facts: { id: string; at: number; kind: SaveKind; pinned: boolean; path: string; bytes: number; online?: true }, head: SavedHead | undefined, folder: string, { all, byId, byHash }: Owners, damaged?: string): Listed {
  const { id, at, kind, pinned, path, bytes, online } = facts
  // Without a head, only the name of the folder says which game it is.
  const hash = folder.slice(-12)
  const owner = head ? byId.get(head.game.id) ?? sameElsewhere(head, all) : byHash.get(hash)
  const system = owner?.system ?? head?.game.system
  return {
    id, path, gameId: owner?.id ?? head?.game.id ?? `other:unknown-${hash}`, title: owner?.title ?? head?.game.title ?? (folder.slice(0, -13).trim() || 'Unknown game'), ...(system && { system }),
    at: head?.at ?? at, kind: head?.kind ?? kind, bytes, ...(pinned && { pinned: true as const }), ...(online && { online }), ...(damaged && { damaged }),
    ...(head && { files: head.files, digest: head.digest, ...(head.note && { note: head.note }), ...(head.missed > 0 && { missed: head.missed }) })
  }
}

const headOf = (manifest: Manifest, size: number, mtime: number): SavedHead => ({
  id: manifest.id, game: manifest.game, at: manifest.at, kind: manifest.kind, ...(manifest.note && { note: manifest.note }), size, mtime, files: manifest.files.length, missed: manifest.missed.length, digest: digestOf(manifest)
})

/** Games that the user added and emulated ones have another id on every PC. */
function sameElsewhere({ game }: SavedHead, all: Owner[]): Owner | undefined {
  if (!game.id.startsWith('other:')) return undefined
  const same = all.filter((one) => one.id.startsWith('other:') && one.system === game.system && titleKey(one.title) === titleKey(game.title))
  return new Set(same.map(({ id }) => id)).size === 1 ? same[0] : undefined
}

const IS_GAME_FOLDER = /(?:^| )[0-9a-f]{12}$/

/** Files that are named like backups, in the folders of the games. A link is no folder here. */
async function listFiles(root: string): Promise<{ path: string; folder: string }[]> {
  const found: { path: string; folder: string }[] = []
  for (const one of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!one.isDirectory() || !IS_GAME_FOLDER.test(one.name)) continue
    for (const file of await readdir(win32.join(root, one.name), { withFileTypes: true }).catch(() => [])) {
      if (file.isFile() && readFileName(file.name)) found.push({ path: win32.join(root, one.name, file.name), folder: one.name })
    }
  }
  return found
}

/** Removes files that the app did not finish, because it or the PC ended there. Newer ones can be of another PC that uses the same folder. */
async function removeLeftParts(root: string, before: number): Promise<void> {
  for (const one of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!one.isDirectory() || !IS_GAME_FOLDER.test(one.name)) continue
    for (const name of await readdir(win32.join(root, one.name)).catch(() => [])) {
      if (!name.endsWith(PART) || !readFileName(name.slice(0, -PART.length))) continue
      const path = win32.join(root, one.name, name)
      const info = await lstat(path).catch(() => undefined)
      if (info?.isFile() && info.mtimeMs < before) await rm(path, { force: true }).catch(() => undefined)
    }
  }
}

/** Whether this is still the file that was listed. */
const isStillThere = (one: Listed): Promise<boolean> => lstat(one.path).then((info) => info.isFile() && info.size === one.bytes, (error: unknown) => {
  if (isMissing(error)) return false
  throw error
})

async function deleteBackup(one: Listed): Promise<void> {
  if (one.files === undefined || readFileName(win32.basename(one.path))?.id !== one.id) throw new Error('not a backup of this app')
  if (await isStillThere(one)) await rm(one.path)
}

/** Of the drive with this folder, also when the folder is not there yet. */
async function freeOn(folder: string): Promise<number | undefined> {
  for (let path = folder; ; path = win32.dirname(path)) {
    const space = await statfs(path).catch(() => undefined)
    if (space) return space.bsize * space.bavail
    if (win32.dirname(path) === path) return undefined
  }
}
async function needSpace(folder: string, bytes: number): Promise<void> {
  const free = await freeOn(folder)
  if (free !== undefined && free < bytes + SPARE_BYTES) throw new CannotChange(`There is not enough space on ${folder[0]!.toUpperCase()}: for this.`)
}
