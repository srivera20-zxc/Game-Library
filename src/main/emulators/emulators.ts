import { createHash, randomBytes } from 'node:crypto'
import { open as openFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { watch } from 'node:fs'
import { win32 } from 'node:path'
import {
  argumentsProblem, emulatorFor, EMULATORS, knownOf, MIXED, SYSTEM_IDS, SYSTEMS, systemName, typesOf,
  type EmulatedGame, type Emulator, type EmulatorChange, type EmulatorKind, type EmulatorLink, type EmulatorsState, type GameDetails, type GameFolder, type PickedChoice, type PickedResult, type SavesResult, type SystemFiles, type SystemId
} from '../../shared/emulators'
import type { Game, Result } from '../../shared/types'
import { readExeInfo } from '../added/exe-info'
import { isLocalProgram } from '../added/folder'
import { describeError } from '../errors'
import type { GameFiles } from '../hdr/game-files'
import type { Process } from '../hdr/helper'
import { sameShortName } from '../hdr/processes'
import { measureFolder } from '../providers/folder-size'
import { isInside, samePath } from '../storage/steam-leftovers'
import { findCores, isFile, isFolder, kindOf } from './finder'
import { buildCommand, isReally, startProgram, type Command, type Started } from './launch'
import { groupBy, hintOf, isGameType, systemOfType, titleKey } from './names'
import { checkSystemFiles, filesIn, findSaves, isNamedAfter, plainName, SAVE_TYPES, usualSaves, type Homes } from './places'
import { isLocalPath, parseEmulators, readChoice, type Choice, type SavedEmulator, type SavedEmulators, type SavedFolder, type SavedGame } from './record'
import { distinctTitles, scan, type ScannedGame } from './scan'
import { Unpacked } from './unpacked'

export interface EmulatorsOptions {
  file: { load(): Promise<SavedEmulators>; save(saved: SavedEmulators): Promise<void> }
  /** The app's own folder, for unpacked games and lists of discs. */
  folder: string
  homes: Homes
  /** The programs of known emulators on this PC. */
  find(rest: () => Promise<void>): Promise<{ kind: EmulatorKind; exe: string }[]>
  /** Whether any game is open. Looking then waits. */
  gameOpen(): Promise<boolean>
  /** The user shows these games in the library. */
  isOn(): boolean
  /** The rest of the library, for covers and details of the same games. */
  library(): Game[]
  /** These ask the user, with a window of Windows. */
  chooseProgram(): Promise<string | undefined>
  chooseFolder(title: string): Promise<string | undefined>
  chooseGame(): Promise<string | undefined>
  chooseExport(): Promise<string | undefined>
  chooseImport(): Promise<string | undefined>
  /** Asks whether to go on. */
  confirm(message: string, detail: string): Promise<boolean>
  openFolder(path: string): Promise<void>
  /** Shows a file in its folder. */
  showFile(path: string): void
  openUri(address: string): Promise<void>
  onChange(): void
  start?(command: Command): Promise<Started>
  /** Calls with the name of what changed. Throws when the folder is not there. */
  watch?(path: string, onChange: (name: string | undefined) => void, onGone: () => void): { close(): void }
  now?(): number
  sleep?(ms: number): Promise<void>
}

/** What `beforePlay` gives. `started`: this program is the game. */
export interface Launch {
  note?: string
  /** The game must not start, and this is the answer. */
  stop?: Result
  cancel(): Promise<void>
  started(pid: number): void
}

/** What was found out about an emulator since the app started. */
interface Facts {
  gone: boolean
  version?: string
  cores?: Record<SystemId, string>
  needs: SystemFiles[]
  files?: string
  saves?: { path: string; shared?: true }
  bytes?: number
}

const FRESH_MS = 60_000
const WAIT_MS = 10_000
/** How often a long look asks whether a game was opened. */
const ASK_EVERY_MS = 5_000
const TELL_EVERY_MS = 300
/** Copying many files changes a folder all the time. */
const QUIET_MS = 8_000
const LONGEST_WAIT_MS = 60_000
/** Windows' list of programs can be older than a game that was just started. */
const JUST_STARTED_MS = 5_000
const WHOLE_BYTES = 32 * 1024 * 1024
const SAMPLE_BYTES = 1024 * 1024
const MOST_IMPORT_BYTES = 20 * 1024 * 1024
const MOST_SUGGESTED = 6

/** Where emulated games keep their saves. */
export interface EmulatedSaves {
  /** `folders`: folders with the names of the files that are of this game. */
  games: { id: string; folders: { beside?: true; path: string; names: string[] }[]; program?: string }[]
  /** Folders whose files do not say which game they are of, so they are one place for all games of the emulator. */
  shared: { emulator: string; name: string; path: string; program: string; games: string[] }[]
}

/** Emulators that open these themselves. For all others the app unpacks an archive. Their saves can go next to it then. */
const READS: Partial<Record<EmulatorKind, string[]>> = {
  mgba: ['zip', '7z'], mesen: ['zip', '7z'], bizhawk: ['zip', '7z'], melonds: ['zip', '7z'], project64: ['zip', '7z'], retroarch: ['zip', '7z'],
  snes9x: ['zip'], fceux: ['zip'], stella: ['zip'], ares: ['zip'], mednafen: ['zip'], desmume: ['zip'], bsnes: ['zip'], blastem: ['zip']
}

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const OK: Result = { ok: true }
const newId = (): string => randomBytes(6).toString('hex')
const count = (number: number, one: string, many: string): string => (number === 1 ? `1 ${one}` : `${number.toLocaleString('en')} ${many}`)
const gameId = (key: string): string => `other:emu-${createHash('sha256').update(key).digest('hex').slice(0, 16)}`
const GONE = 'This is no longer in the list.'
const NOT_THERE = 'This game is no longer in your library.'

class Stopped extends Error {}
type Work = NonNullable<EmulatorsState['looking']>['for']

const watchFolder: NonNullable<EmulatorsOptions['watch']> = (path, onChange, onGone) => {
  const watcher = watch(path, { persistent: false, recursive: true }, (_, name) => onChange(name ?? undefined))
  watcher.on('error', onGone)
  return watcher
}

/** Knows the emulators and the game folders of the user, and starts games. Never changes a file of either. */
export class Emulators {
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly unpacked: Unpacked
  private readonly facts = new Map<string, Facts>()
  private readonly problems = new Map<string, GameFolder['problem']>()
  private readonly changedFolders = new Set<string>()
  private readonly watchers = new Map<string, { path: string; close(): void }>()
  private readonly settling = new Map<string, { timer: NodeJS.Timeout; since: number }>()
  private picked = new Map<string, { what: 'emulator' | 'folder' | 'file'; path: string }>()
  private suggested: EmulatorsState['suggested'] = []
  private looking?: EmulatorsState['looking']
  private unpacking?: string
  private unpackedBytes?: number
  private copies?: EmulatorsState['copies']
  private lookedAt?: number
  private shown = new Map<string, { path: string }[]>()
  private queue: Promise<unknown> = Promise.resolve()
  /** Changes when the user stops, so that everything in the queue ends. */
  private round = 0
  private askedAt = -Infinity
  private toldAt = 0
  private starting = false
  private closed = false
  private started = false
  private cache?: { titles: Map<string, string>; games: Game[]; view: EmulatedGame[] }

  private constructor(private readonly options: EmulatorsOptions, private saved: SavedEmulators) {
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.unpacked = new Unpacked(win32.join(options.folder, 'unpacked'))
  }

  static async open(options: EmulatorsOptions): Promise<Emulators> {
    return new Emulators(options, await options.file.load())
  }

  /** Looks whether the folders are there, and watches them. */
  async start(): Promise<void> {
    await this.refresh()
  }

  close(): void {
    this.closed = true
    this.round++
    for (const { timer } of this.settling.values()) clearTimeout(timer)
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
  }

  /** For the library. */
  get games(): Game[] {
    return this.options.isOn() ? this.views().games : []
  }

  /** Missing until the page was opened once, unless there is something. */
  get state(): EmulatorsState | undefined {
    const { emulators, folders, plays, systems } = this.saved
    if (!this.started && emulators.length === 0 && folders.length === 0) return undefined
    return {
      emulators: emulators.map((one) => this.viewOf(one)),
      folders: folders.map(({ id, path, single, system, watch: watched, lookedAt, unsure, cut }) => ({
        id, path, system, watch: watched, ...(single && { single }), ...(lookedAt !== undefined && { lookedAt }), ...(unsure && { unsure }), ...(cut && { cut }),
        ...(this.problems.get(id) && { problem: this.problems.get(id) }), ...(this.changedFolders.has(id) && { changed: true as const })
      })),
      games: this.views().view,
      systems, plays, suggested: this.suggested,
      ...(this.looking && { looking: this.looking }), ...(this.unpacking && { unpacking: this.unpacking }), ...(this.unpackedBytes && { unpacked: this.unpackedBytes }),
      ...(this.copies && { copies: this.copies }), ...(this.lookedAt !== undefined && { lookedAt: this.lookedAt })
    }
  }

  /** Looks for emulators and in every folder. Without `again`, only when the last look is a while ago. */
  check(again: boolean): Result {
    this.started = true
    if (!again && this.lookedAt !== undefined && this.now() - this.lookedAt < FRESH_MS) return OK
    if (this.looking) return OK
    this.looking = { for: 'emulators' }
    this.changed()
    void this.job(async () => {
      await this.lookForEmulators()
      await this.lookInFolders(this.saved.folders.map(({ id }) => id))
      this.lookedAt = this.now()
    })
    return OK
  }

  /** Looks whether the folders are there, for example after a drive was connected. */
  async refresh(): Promise<void> {
    let news = false
    for (const folder of this.saved.folders) {
      const isThere = await (folder.single ? isFile(folder.path) : isFolder(folder.path))
      const before = this.problems.get(folder.id)
      if (isThere ? before !== 'gone' : before === 'gone') continue
      if (isThere) this.problems.delete(folder.id)
      else this.problems.set(folder.id, 'gone')
      news = true
    }
    this.watchFolders()
    if (news) this.changed()
  }

  /** Asks for a program, a folder or a file, and says what it seems to be. `token`: a folder that was suggested. */
  async pick(what: 'emulator' | 'folder' | 'file', token?: string): Promise<PickedResult> {
    const suggested = token === undefined ? undefined : this.suggested.find((one) => one.token === token)
    if (token !== undefined && !suggested) return fail(GONE)
    const path = suggested?.path ?? (await (what === 'emulator' ? this.options.chooseProgram() : what === 'file' ? this.options.chooseGame() : this.options.chooseFolder('Choose a folder with your games')))
    if (path === undefined) return { ok: true }
    const problem = what === 'emulator' ? this.programProblem(path) : this.folderProblem(path, what === 'file')
    if (problem) return fail(problem)
    const id = newId()
    this.picked = new Map([[id, { what, path }]])
    if (what === 'emulator') {
      const kind = kindOf(path)
      const info = await readExeInfo(path)
      return { ok: true, picked: { what, token: id, file: win32.basename(path), folder: win32.dirname(path), name: (knownOf(kind)?.name ?? info.product ?? win32.basename(path, win32.extname(path))).slice(0, 60), ...(kind && { kind }) } }
    }
    return { ok: true, picked: { what, token: id, name: win32.basename(path) || path, path, ...(await this.guess(path, what === 'file')) } }
  }

  async add(token: string, choice: PickedChoice): Promise<Result> {
    const picked = this.picked.get(token)
    if (!picked || picked.what !== choice.what) return fail('Choose it again.')
    const { path } = picked
    if (choice.what === 'emulator') {
      const problem = this.programProblem(path) ?? this.choiceProblem(choice.systems, choice.args, true)
      if (problem) return fail(problem)
      const kind = kindOf(path)
      const one: SavedEmulator = { id: newId(), ...(kind && { kind }), name: choice.name, exe: path, ...this.ownSystems(kind, choice.systems), ...(choice.args && { args: choice.args }) }
      const saved = await this.save({ emulators: [...this.saved.emulators, one], ignored: this.saved.ignored.filter((exe) => !samePath(exe, path)) })
      this.picked.clear()
      await this.examine(one.id)
      this.changed()
      return saved
    }
    const problem = this.folderProblem(path, choice.what === 'file') ?? this.choiceProblem([choice.system], undefined, false, choice.what === 'folder')
    if (problem) return fail(problem)
    const folder: SavedFolder = { id: newId(), path: path.replace(/(?<!:)\\+$/, ''), ...(choice.what === 'file' && { single: true as const }), system: choice.system, watch: choice.watch }
    const saved = await this.save({ folders: [...this.saved.folders, folder] })
    this.picked.clear()
    this.suggested = this.suggested.filter((one) => !samePath(one.path, path))
    this.watchFolders()
    this.lookSoon([folder.id])
    return saved
  }

  async change(change: EmulatorChange): Promise<Result> {
    const { emulators, folders, plays, systems } = this.saved
    const emulator = 'id' in change ? emulators.find(({ id }) => id === change.id) : undefined
    const folder = 'id' in change ? folders.find(({ id }) => id === change.id) : undefined
    const setEmulator = (id: string, patch: Partial<SavedEmulator>): Promise<Result> => this.save({ emulators: this.saved.emulators.map((one) => (one.id === id ? { ...one, ...patch } : one)) })
    const setFolder = (id: string, patch: Partial<SavedFolder>): Promise<Result> => this.save({ folders: this.saved.folders.map((one) => (one.id === id ? { ...one, ...patch } : one)) })
    switch (change.kind) {
      case 'emulator': {
        if (!emulator) return fail(GONE)
        const problem = this.choiceProblem(change.systems, change.args, true)
        if (problem) return fail(problem)
        const saved = await setEmulator(emulator.id, { name: change.name, systems: sameSet(change.systems, this.systemsOf(emulator)) ? emulator.systems : this.ownSystems(emulator.kind, change.systems).systems, args: change.args, fullscreen: change.fullscreen || undefined, notes: change.notes })
        await this.examine(emulator.id)
        this.changed()
        return saved
      }
      case 'removeEmulator': {
        if (!emulator) return fail(GONE)
        return this.save({
          emulators: emulators.filter((one) => one !== emulator),
          // Or the next look would bring it back.
          ignored: emulator.kind ? [...this.saved.ignored, emulator.exe] : this.saved.ignored,
          plays: Object.fromEntries(Object.entries(plays).filter(([, id]) => id !== emulator.id))
        })
      }
      case 'locateEmulator': {
        if (!emulator) return fail(GONE)
        const exe = await this.options.chooseProgram()
        if (exe === undefined || samePath(exe, emulator.exe)) return OK
        const problem = this.programProblem(exe)
        if (problem) return fail(problem)
        const saved = await setEmulator(emulator.id, { exe, kind: kindOf(exe) ?? emulator.kind, found: undefined })
        this.facts.delete(emulator.id)
        await this.examine(emulator.id)
        this.changed()
        return saved
      }
      case 'place': {
        if (!emulator) return fail(GONE)
        const path = change.usual ? undefined : await this.options.chooseFolder(change.what === 'files' ? 'Choose the folder with its system files' : 'Choose the folder with its saves')
        if (path === undefined && !change.usual) return OK
        if (path !== undefined && !isLocalPath(path)) return fail('Choose a folder on a drive of this PC.')
        const saved = await setEmulator(emulator.id, { [change.what]: path })
        await this.examine(emulator.id)
        this.changed()
        return saved
      }
      case 'measure': {
        if (!emulator) return fail(GONE)
        void this.job(async (rest) => {
          const size = await measureFolder(win32.dirname(emulator.exe), () => rest()).catch((error: unknown) => {
            if (error instanceof Stopped) throw error
            return undefined
          })
          const facts = this.facts.get(emulator.id)
          if (size && facts) this.facts.set(emulator.id, { ...facts, bytes: size.bytes })
        })
        return OK
      }
      case 'play': {
        if (!this.isSystem(change.system) || (change.emulator && !emulators.some(({ id }) => id === change.emulator))) return fail(GONE)
        const { [change.system]: _, ...others } = plays
        return this.save({ plays: change.emulator ? { ...others, [change.system]: change.emulator } : others })
      }
      case 'folder': {
        if (!folder) return fail(GONE)
        const problem = this.choiceProblem([change.system], undefined, false, !folder.single)
        if (problem) return fail(problem)
        const saved = await setFolder(folder.id, { system: change.system, watch: change.watch })
        if (change.system !== folder.system || (change.watch && this.changedFolders.has(folder.id))) this.lookSoon([folder.id])
        return saved
      }
      case 'removeFolder': {
        if (!folder) return fail(GONE)
        const saved = await this.save({ folders: folders.filter((one) => one !== folder), games: this.saved.games.filter((game) => game.folder !== folder.id) })
        this.watchFolders()
        return saved
      }
      case 'locateFolder': {
        if (!folder) return fail(GONE)
        const path = await (folder.single ? this.options.chooseGame() : this.options.chooseFolder('Choose where the folder is now'))
        if (path === undefined || samePath(path, folder.path)) return OK
        const problem = this.folderProblem(path, !!folder.single, folder.id)
        if (problem) return fail(problem)
        const saved = await setFolder(folder.id, { path })
        this.problems.delete(folder.id)
        this.watchFolders()
        this.lookSoon([folder.id])
        return saved
      }
      case 'look':
        if (!folder) return fail(GONE)
        this.lookSoon([folder.id])
        return OK
      case 'games': {
        const ids = change.ids.filter((id) => this.saved.games.some((game) => game.id === id))
        if (ids.length === 0 || (change.emulator && !emulators.some(({ id }) => id === change.emulator))) return fail(NOT_THERE)
        return this.choose(ids, { ...(change.leftOut !== undefined && { leftOut: change.leftOut || undefined }), ...(change.emulator !== undefined && { emulator: change.emulator ?? undefined }) })
      }
      case 'game': {
        if (!this.saved.games.some(({ id }) => id === change.id)) return fail(NOT_THERE)
        if (change.emulator && !emulators.some(({ id }) => id === change.emulator)) return fail(GONE)
        const problem = change.args && argumentsProblem(change.args, false)
        return problem ? fail(problem) : this.choose([change.id], { emulator: change.emulator, args: change.args, fullscreen: change.fullscreen, notes: change.notes })
      }
      case 'details':
        if (!this.saved.games.some(({ id }) => id === change.id)) return fail(NOT_THERE)
        return this.choose([change.id], { details: Object.keys(change.details).length > 0 ? change.details : undefined, ...(!change.details.coverUrl && { heroUrl: undefined }) })
      case 'fill':
        return this.fill(change.ids)
      case 'addSystem': {
        if ([...SYSTEM_IDS.map((id) => systemName(id)), ...systems.map(({ name }) => name)].some((name) => name.toLowerCase() === change.name.toLowerCase())) return fail(`${change.name} is already in the list.`)
        return this.save({ systems: [...systems, { id: `own-${newId()}`, name: change.name, types: change.types }] })
      }
      case 'removeSystem': {
        const system = systems.find(({ id }) => id === change.id)
        if (!system) return fail(GONE)
        if (folders.some((one) => one.system === change.id) || emulators.some((one) => one.systems?.includes(change.id))) return fail(`${system.name} is still in use. Remove it from its folders and emulators first.`)
        return this.save({ systems: systems.filter((one) => one !== system) })
      }
      case 'findCopies':
        void this.job((rest) => this.findCopies(rest))
        return OK
      case 'stop':
        this.round++
        this.looking = undefined
        this.changed()
        return OK
      case 'clearUnpacked': {
        if (this.unpacking || this.saved.sessions.length > 0) return fail('A game is open. Close it first.')
        const left = await this.unpacked.clear()
        this.unpackedBytes = await this.unpacked.size()
        this.changed()
        return { ok: true, ...(left > 0 && { note: `Done. ${count(left, 'game has', 'games have')} other files next to it, such as saves, so those stay.` }) }
      }
      case 'export':
        return this.export()
      case 'import':
        return this.import()
    }
  }

  async openLink(link: EmulatorLink): Promise<Result> {
    try {
      if (link.to === 'site') {
        const { site } = EMULATORS[link.kind] as { site?: string }
        if (!site) return fail('This emulator has no page to open.')
        await this.options.openUri(site)
        return OK
      }
      if (link.to === 'game' || link.to === 'save') {
        const path = link.to === 'game' ? this.saved.games.find(({ id }) => id === link.id)?.path : this.shown.get(link.id)?.[link.save]?.path
        if (!path || !(await isFile(path))) return fail('This file is no longer there. Look again.')
        this.options.showFile(path)
        return OK
      }
      if (link.to === 'folder') {
        const folder = this.saved.folders.find(({ id }) => id === link.id)
        if (!folder || !(await (folder.single ? isFile(folder.path) : isFolder(folder.path)))) return fail('This folder is not there now.')
        if (folder.single) this.options.showFile(folder.path)
        else await this.options.openFolder(folder.path)
        return OK
      }
      const emulator = this.saved.emulators.find(({ id }) => id === link.id)
      if (!emulator) return fail(GONE)
      if (link.to === 'start') {
        if (!(await isFile(emulator.exe))) return fail(`${emulator.name} is not there any more. Choose its program again.`)
        await (this.options.start ?? startProgram)({ exe: emulator.exe, args: [] })
        return OK
      }
      const facts = this.facts.get(emulator.id) ?? (await this.examine(emulator.id))
      const path = link.to === 'emulator' ? win32.dirname(emulator.exe) : link.to === 'files' ? facts?.files : facts?.saves?.path
      if (!path || !(await isFolder(path))) return fail('This folder is not there.')
      await this.options.openFolder(path)
      return OK
    } catch (error) {
      return fail(`Windows could not open this. ${describeError(error)}`)
    }
  }

  async findSaves(id: string): Promise<SavesResult> {
    const game = this.saved.games.find((one) => one.id === id)
    if (!game) return fail(NOT_THERE)
    const emulator = await this.emulatorOf(game)
    const facts = emulator && (this.facts.get(emulator.id) ?? (await this.examine(emulator.id)))
    const files = [game.path, ...(game.discs ?? []).map(({ path }) => path)].map((path) => win32.basename(path, win32.extname(path)))
    const saves = await findSaves([...files, game.title], game, facts?.saves)
    this.shown = new Map([[id, saves]])
    return { ok: true, saves: saves.map(({ name, bytes, changedAt }) => ({ name, bytes, changedAt })), ...(!facts?.saves && { unknown: true as const }), ...(facts?.saves?.shared && { shared: true as const }) }
  }

  /** The saves of all games. Lists each folder once, because there can be thousands of games. */
  async savePlaces(rest: () => Promise<void>): Promise<EmulatedSaves> {
    const result: EmulatedSaves = { games: [], shared: [] }
    const { emulators, games, plays, choices } = this.saved
    await Promise.all(emulators.map(({ id }) => this.facts.get(id) ?? this.examine(id)))
    const all = emulators.map((one) => this.viewOf(one))
    const lists = new Map<string, Promise<string[]>>()
    const list = (path: string, depth: number): Promise<string[]> => {
      if (!lists.has(path)) lists.set(path, filesIn(path, depth))
      return lists.get(path)!
    }
    const names = new Map<string, string>()
    const plain = (path: string): string => {
      if (!names.has(path)) names.set(path, plainName(path))
      return names.get(path)!
    }
    for (const game of games) {
      if (choices[game.id]?.leftOut) continue
      await rest()
      const emulator = emulatorFor(all, plays, game.system, choices[game.id]?.emulator)
      const saves = emulator && this.facts.get(emulator.id)?.saves
      const program = emulator && win32.dirname(emulators.find(({ id }) => id === emulator.id)!.exe)
      if (saves?.shared) {
        const known = result.shared.find((one) => one.emulator === emulator!.id)
        if (known) known.games.push(game.id)
        else result.shared.push({ emulator: emulator!.id, name: emulator!.name, path: saves.path, program: program!, games: [game.id] })
      }
      const isOwn = isNamedAfter([...[game.path, ...(game.discs ?? []).map(({ path }) => path)].map((path) => win32.basename(path, win32.extname(path))), game.title, choices[game.id]?.details?.title ?? game.title], plain)
      const folders: EmulatedSaves['games'][number]['folders'] = []
      if (saves && !saves.shared) {
        const own = (await list(saves.path, 2)).filter(isOwn).map((path) => win32.relative(saves.path, path))
        if (own.length > 0) folders.push({ path: saves.path, names: own })
      }
      const beside = win32.dirname(game.path)
      const near = (await list(beside, 0)).filter((path) => SAVE_TYPES.test(win32.extname(path)) && isOwn(path)).map((path) => win32.basename(path))
      if (near.length > 0 && !(saves && isInside(beside, saves.path))) folders.push({ beside: true, path: beside, names: near })
      result.games.push({ id: game.id, folders, ...(program && { program }) })
    }
    return result
  }

  /** Starts the emulator with the game. `before` runs right before that, with the program that will open. */
  async play(id: string, disc: number | undefined, before: (game: Game) => Promise<Launch>): Promise<Result> {
    if (this.starting) return fail('Another game is about to start.')
    this.starting = true
    try {
      return await this.open(id, disc, before)
    } catch (error) {
      return fail(describeError(error))
    } finally {
      this.starting = false
      if (this.unpacking) {
        this.unpacking = undefined
        this.unpackedBytes = await this.unpacked.size().catch(() => undefined)
        this.changed()
      }
    }
  }

  private async open(id: string, disc: number | undefined, before: (game: Game) => Promise<Launch>): Promise<Result> {
    const game = this.saved.games.find((one) => one.id === id)
    const shown = this.views().games.find((one) => one.id === id)
    const folder = this.saved.folders.find((one) => one.id === game?.folder)
    if (!game || !shown || !folder) return fail(NOT_THERE)
    const name = systemName(game.system, this.saved.systems)
    const emulator = await this.emulatorOf(game)
    if (!emulator) return fail(`No emulator on this PC plays ${name} games. Add one in the Emulators tab.`)
    const saved = this.saved.emulators.find((one) => one.id === emulator.id)!
    if (emulator.problem === 'gone' || !isLocalProgram(saved.exe)) return fail(`${emulator.name} is not there any more. Open the Emulators tab and choose its program again.`)
    const choice = this.saved.choices[id] ?? {}
    const known = knownOf(emulator.kind)

    const chosen = disc === undefined ? undefined : game.discs?.find((one) => one.disc === disc)
    if (disc !== undefined && !chosen) return fail('This disc is no longer there. Look again in the Emulators tab.')
    const root = folder.single ? win32.dirname(folder.path) : folder.path
    const files = chosen ? [chosen.path] : (game.discs?.map(({ path }) => path) ?? [game.path])
    for (const path of files) {
      if (await isReally(path, root)) continue
      return fail((await isFolder(root)) ? `The file of ${shown.title} is no longer there. Look again in the Emulators tab.` : `The folder with ${shown.title} is not there now. Connect its drive, or choose the folder again in the Emulators tab.`)
    }

    let path = files[0]!
    const type = win32.extname(path).slice(1).toLowerCase()
    if (game.archive && !(emulator.kind && READS[emulator.kind]?.includes(type) && !saved.args)) {
      this.unpacking = id
      this.changed()
      path = await this.unpacked.open(chosen ? `${id} ${chosen.disc}` : id, path, game.system, this.saved.systems)
    } else if (!chosen && /\.m3u$/i.test(game.path)) {
      // A list of the user's own. Not every emulator takes one.
      if (!known || known.playlist || emulator.kind === 'mednafen') path = game.path
    } else if (files.length > 1 && known?.playlist) path = await this.playlist(id, files)

    const core = emulator.cores?.[game.system]
    const command = buildCommand({
      ...(emulator.kind && { kind: emulator.kind }), exe: saved.exe, args: choice.args ?? saved.args, fullscreen: choice.fullscreen ?? saved.fullscreen ?? false, path, ...(game.root && !chosen && { root: game.root }),
      ...(core && { core: win32.join(win32.dirname(saved.exe), 'cores', core) })
    })
    if (typeof command === 'string') return fail(command)
    const missing = this.facts.get(emulator.id)?.needs.find(({ system, state }) => system === game.system && state === 'missing')
    const launch = await before({ ...shown, launch: { ...shown.launch, exe: saved.exe } })
    if (launch.stop) return launch.stop
    try {
      const { pid, ended } = await (this.options.start ?? startProgram)(command)
      launch.started(pid)
      const session = { game: id, pid, exe: saved.exe, at: this.now() }
      void this.save({ sessions: [...this.saved.sessions.filter((one) => one.pid !== pid), session] })
      void ended.then(() => this.endSessions((one) => one === session))
    } catch (error) {
      void launch.cancel().catch(() => undefined)
      return fail(`${emulator.name} did not start. ${describeError(error)}`)
    }
    const note = launch.note ?? (missing && `${emulator.name} still needs a system file for ${name}. See the Emulators tab.`)
    return { ok: true, ...(note && { note }) }
  }

  /** Which of the games that this app started are open. `asked`: when the list was asked for. */
  openGames(list: Process[], asked: number): string[] {
    const isOpen = ({ pid, exe, at }: SavedEmulators['sessions'][number]): boolean => at > asked - JUST_STARTED_MS || list.some((one) => one.pid === pid && sameShortName(one.name, win32.basename(exe)))
    if (!this.saved.sessions.every(isOpen)) this.endSessions((one) => !isOpen(one))
    return [...new Set(this.saved.sessions.map(({ game }) => game))]
  }

  /** The game that this program was started with, by this app. */
  gameOf(pid: number): string | undefined {
    return this.saved.sessions.find((one) => one.pid === pid)?.game
  }

  /** What the overlay knows a program by. Its notes are about the emulator, whichever game is open. */
  programOf(pid: number): Pick<Game, 'id' | 'title' | 'installed'> | undefined {
    const session = this.saved.sessions.find((one) => one.pid === pid)
    const emulator = session && this.saved.emulators.find(({ exe }) => samePath(exe, session.exe))
    return emulator && { id: session.game, title: emulator.name, installed: true }
  }

  /** The program of an open game, to close it. */
  filesOf(id: string): GameFiles {
    const session = this.saved.sessions.findLast(({ game }) => game === id)
    return session ? { folders: [], programs: [win32.basename(session.exe)], pid: session.pid } : { folders: [], programs: [] }
  }

  private endSessions(isOver: (session: SavedEmulators['sessions'][number]) => boolean): void {
    const sessions = this.saved.sessions.filter((one) => !isOver(one))
    if (sessions.length < this.saved.sessions.length) void this.save({ sessions })
  }

  private views(): NonNullable<Emulators['cache']> {
    if (this.cache) return this.cache
    const { games, choices, systems, folders } = this.saved
    const titles = new Map(distinctTitles([...games].sort((a, b) => a.path.localeCompare(b.path))).map(({ id, title }) => [id, choices[id]?.details?.title ?? title]))
    const gone = new Set(folders.filter(({ id }) => this.problems.get(id) === 'gone').map(({ id }) => id))
    const toGame = (game: SavedGame): Game => {
      const { details = {}, heroUrl } = choices[game.id] ?? {}
      const { coverUrl, description, developer, publisher, released, genres } = details
      const companies = [...new Set([developer, publisher].filter((one) => one !== undefined))]
      return {
        id: game.id, store: 'emulator', storeGameId: game.id.slice(6), title: titles.get(game.id)!, access: 'local', kind: 'game', installed: !gone.has(game.folder), system: systemName(game.system, systems),
        installPath: game.root ?? win32.dirname(game.path), sizeBytes: game.bytes, addedAt: new Date(game.addedAt).toISOString(), launch: { file: game.root ?? game.path },
        ...(coverUrl && { coverUrl }), ...(heroUrl && { heroUrl }), ...(description && { description }), ...(released && { released }), ...(genres && { genres }), ...(companies.length > 0 && { companies })
      }
    }
    return (this.cache = {
      titles,
      games: games.filter(({ id }) => !choices[id]?.leftOut).map(toGame),
      view: games.map((game) => {
        const { emulator, args, fullscreen, leftOut, notes, details } = choices[game.id] ?? {}
        const { id, system, folder, path, root, bytes, region, languages, discs, archive, empty, addedAt } = game
        const own = details?.languages?.split(/\s*,\s*/).filter(Boolean) ?? languages
        return {
          id, title: titles.get(id)!, system, folder, file: win32.basename(root ?? path), path: root ?? path, bytes, addedAt,
          ...((details?.region ?? region) && { region: details?.region ?? region }), ...(own && { languages: own }), ...(discs && { discs: discs.map(({ disc }) => disc) }), ...(archive && { archive }), ...(empty && { empty }),
          ...(emulator && { emulator }), ...(args && { args }), ...(fullscreen !== undefined && { fullscreen }), ...(leftOut && { leftOut }), ...(notes && { notes }), ...(details && { details })
        }
      })
    })
  }

  private systemsOf({ kind, systems, args, id }: SavedEmulator): SystemId[] {
    const all = systems ?? [...(knownOf(kind)?.systems ?? [])]
    const cores = this.facts.get(id)?.cores
    return kind === 'retroarch' && cores && !args ? all.filter((system) => Object.hasOwn(cores, system)) : all
  }

  private viewOf(one: SavedEmulator): Emulator {
    const { id, kind, name, exe, args, fullscreen, notes, found, files, saves } = one
    const facts = this.facts.get(id)
    const problem = facts?.gone ? 'gone' : facts?.cores && Object.keys(facts.cores).length === 0 && !args ? 'cores' : undefined
    return {
      id, name, file: win32.basename(exe), folder: win32.dirname(exe), systems: this.systemsOf(one), needs: facts?.needs ?? [],
      ...(kind && { kind }), ...(facts?.version && { version: facts.version }), ...(args && { args }), ...(fullscreen && { fullscreen }), ...(notes && { notes }), ...(found && { found }), ...(problem && { problem }),
      ...(facts?.cores && { cores: facts.cores }), ...(facts?.files && { files: { path: facts.files, ...(files && { own: true as const }) } }),
      ...(facts?.saves && { saves: { path: facts.saves.path, ...(saves && { own: true as const }) } }), ...(facts?.bytes !== undefined && { bytes: facts.bytes })
    }
  }

  /** Looks at the programs that could play it first, because one can have gone since the last look. */
  private async emulatorOf(game: SavedGame): Promise<Emulator | undefined> {
    const able = this.saved.emulators.filter((one) => (one.systems ?? knownOf(one.kind)?.systems ?? []).includes(game.system as never))
    await Promise.all(able.map(({ id }) => this.examine(id)))
    return emulatorFor(able.map((one) => this.viewOf(one)), this.saved.plays, game.system, this.saved.choices[game.id]?.emulator)
  }

  private async examine(id: string): Promise<Facts | undefined> {
    const one = this.saved.emulators.find((other) => other.id === id)
    if (!one) return undefined
    const before = this.facts.get(id)
    if (!(await isFile(one.exe))) {
      const facts: Facts = { gone: true, needs: [] }
      this.facts.set(id, facts)
      return facts
    }
    const cores = one.kind === 'retroarch' ? await findCores(one.exe) : undefined
    const place = { ...(one.kind && { kind: one.kind }), exe: one.exe, systems: [...(one.systems ?? knownOf(one.kind)?.systems ?? [])].filter((system) => !cores || system in cores), ...(one.files && { files: one.files }) }
    const neoGeo = this.saved.folders.filter(({ system, single }) => (system === 'neogeo' || system === 'arcade') && !single).map(({ path }) => path)
    const [info, system, saves] = await Promise.all([
      before && !before.gone ? { version: before.version } : readExeInfo(one.exe),
      checkSystemFiles(place, this.options.homes, neoGeo),
      one.saves ? { path: one.saves } : usualSaves(place, this.options.homes)
    ])
    const version = info.version?.replace(/[^\w.+ ()-]/g, '').slice(0, 40)
    const facts: Facts = { gone: false, ...(version && { version }), ...(cores && { cores }), needs: system.needs, ...(system.files && { files: system.files }), ...(saves && { saves }), ...(before?.bytes !== undefined && { bytes: before.bytes }) }
    this.facts.set(id, facts)
    return facts
  }

  private async lookForEmulators(): Promise<void> {
    const found = await this.options.find(() => this.rest('emulators'))
    const { emulators, ignored, choices, plays } = this.saved
    const isUsed = (id: string): boolean => Object.values(plays).includes(id) || Object.values(choices).some(({ emulator }) => emulator === id)
    // One that went away and that the user never changed says nothing any more. An update can put it in another folder.
    const isThere = new Map(await Promise.all(emulators.map(async (one) => [one.id, await isFile(one.exe)] as const)))
    const kept = emulators.filter((one) => isThere.get(one.id) || !one.found || one.args || one.notes || one.files || one.saves || one.systems || isUsed(one.id))
    const fresh = found.filter(({ exe }) => ![...kept.map((one) => one.exe), ...ignored].some((other) => samePath(other, exe)))
    if (fresh.length > 0 || kept.length < emulators.length) {
      await this.save({ emulators: [...kept, ...fresh.map(({ kind, exe }): SavedEmulator => ({ id: newId(), kind, name: EMULATORS[kind].name, exe, found: true }))] })
    }
    for (const { id } of this.saved.emulators) await this.examine(id)
    this.unpackedBytes = await this.unpacked.size().catch(() => undefined)
    await this.suggestFolders()
    this.tell()
  }

  /** Folders near the emulators and in the user's own that are named after games, as GameIndex does it. */
  private async suggestFolders(): Promise<void> {
    const { home } = this.options.homes
    const near = this.saved.emulators.flatMap(({ exe }) => [win32.dirname(exe), win32.dirname(win32.dirname(exe))])
    const paths = [
      ...near.flatMap((folder) => ['roms', 'games'].map((name) => win32.join(folder, name))),
      ...['ROMs', 'Emulation\\roms', 'Games\\ROMs', 'Documents\\ROMs'].map((name) => win32.join(home, name))
    ]
    const unique = [...new Map(paths.map((path) => [path.toLowerCase(), path])).values()]
    const suggested: EmulatorsState['suggested'] = []
    for (const path of unique) {
      if (suggested.length >= MOST_SUGGESTED) break
      if (this.folderProblem(path, false) || !(await isFolder(path))) continue
      suggested.push({ token: this.suggested.find((one) => samePath(one.path, path))?.token ?? newId(), path })
    }
    this.suggested = suggested
  }

  private lookSoon(ids: string[]): void {
    void this.job(() => this.lookInFolders(ids))
  }

  private async lookInFolders(ids: string[]): Promise<void> {
    for (const [done, id] of ids.entries()) {
      const folder = this.saved.folders.find((one) => one.id === id)
      if (!folder) continue
      this.looking = { for: 'games', done, total: ids.length }
      this.changed()
      const known = new Map(this.saved.games.map((game) => [game.path.toLowerCase(), game.bytes]))
      const result = await scan(folder, { systems: this.saved.systems, rest: () => this.rest('games', { done, total: ids.length }), isKnown: (path, bytes) => known.get(path.toLowerCase()) === bytes })
      const now = this.saved.folders.find((one) => one.id === id)
      // Changed or removed during the look.
      if (!now || now.system !== folder.system || !samePath(now.path, folder.path)) continue
      if (result.problem) {
        this.problems.set(id, result.problem)
        this.changed()
        continue
      }
      this.problems.delete(id)
      this.changedFolders.delete(id)
      await this.save({
        games: this.merged(id, result.games),
        folders: this.saved.folders.map((one) => (one.id === id ? { ...one, lookedAt: this.now(), unsure: result.unsure || undefined, cut: result.cut || undefined } : one))
      })
    }
    this.watchFolders()
  }

  /** A game keeps its id, and with it everything that the user chose for it. */
  private merged(folder: string, found: ScannedGame[]): SavedGame[] {
    const others = this.saved.games.filter((game) => game.folder !== folder)
    const before = new Map(this.saved.games.filter((game) => game.folder === folder).map((game) => [game.path.toLowerCase(), game]))
    const taken = new Set(others.map(({ id }) => id))
    const old = (one: ScannedGame): SavedGame | undefined => {
      const game = before.get(one.path.toLowerCase())
      return game?.system === one.system ? game : undefined
    }
    for (const one of found) if (old(one)) taken.add(old(one)!.id)
    const at = this.now()
    return [...others, ...found.map((one): SavedGame => {
      const { key, title, ...rest } = one
      const same = old(one)
      const usual = gameId(key)
      const id = same?.id ?? (taken.has(usual) ? gameId(`${key}|${one.path.toLowerCase()}`) : usual)
      taken.add(id)
      return { ...rest, id, title, folder, addedAt: same?.addedAt ?? this.saved.games.find((game) => game.id === id)?.addedAt ?? at }
    })]
  }

  private async findCopies(rest: (what?: Work, done?: { done: number; total: number }) => Promise<void>): Promise<void> {
    const sizes = groupBy(this.saved.games.filter(({ bytes, root }) => bytes > 0 && !root), ({ bytes }) => bytes)
    const likely = [...sizes.values()].filter((group) => group.length > 1).flat()
    const hashes = new Map<string, SavedGame[]>()
    for (const [done, game] of likely.entries()) {
      await rest('copies', { done, total: likely.length })
      const hash = await hashOf(game.path).catch(() => undefined)
      if (hash) hashes.set(hash, [...(hashes.get(hash) ?? []), game])
    }
    this.copies = [...hashes.values()].filter((group) => group.length > 1).map((group) => ({ bytes: group[0]!.bytes, games: group.map(({ id }) => id) })).sort((a, b) => b.bytes * b.games.length - a.bytes * a.games.length)
  }

  /** One after another. A second look at the same waits for the first. */
  private job(work: (rest: (what?: Work, done?: { done: number; total: number }) => Promise<void>) => Promise<void>): Promise<void> {
    const { round } = this
    const run = this.queue.then(async () => {
      if (this.closed || round !== this.round) return
      try {
        await work((what = 'games', done) => this.rest(what, done))
      } catch (error) {
        if (!(error instanceof Stopped)) console.error(`Emulators: ${describeError(error)}`)
      }
      if (round === this.round) this.looking = undefined
      this.changed()
    })
    this.queue = run
    return run
  }

  /** Waits while a game is open, so that looking does not slow it down. */
  private async rest(what: Work, done?: { done: number; total: number }): Promise<void> {
    const { round } = this
    const check = (): void => {
      if (this.closed || round !== this.round) throw new Stopped()
    }
    check()
    const looking = { for: what, ...done }
    if (this.now() - this.askedAt >= ASK_EVERY_MS) {
      while (await this.options.gameOpen().catch(() => false)) {
        this.looking = { ...looking, waiting: true }
        this.changed()
        await this.sleep(WAIT_MS)
        check()
      }
      this.askedAt = this.now()
    }
    this.looking = looking
    this.tell()
    await this.sleep(1)
    check()
  }

  private watchFolders(): void {
    if (this.closed) return
    const wanted = new Map(this.saved.folders.filter(({ single, id }) => !single && !this.problems.has(id)).map((one) => [one.id, one]))
    for (const [id, watcher] of this.watchers) {
      if (this.options.isOn() && wanted.get(id)?.path === watcher.path) continue
      watcher.close()
      this.watchers.delete(id)
    }
    if (!this.options.isOn()) return
    for (const [id, { path }] of wanted) {
      if (this.watchers.has(id)) continue
      try {
        const watcher = (this.options.watch ?? watchFolder)(path, (name) => this.heard(id, name), () => {
          watcher.close()
          this.watchers.delete(id)
          void this.refresh()
        })
        this.watchers.set(id, { path, close: () => watcher.close() })
      } catch {
        // Not there now. The next look tries again.
      }
    }
  }

  /** Something in a folder changed. Saves next to games change all the time and mean nothing here. */
  private heard(id: string, name: string | undefined): void {
    const folder = this.saved.folders.find((one) => one.id === id)
    if (!folder || this.closed) return
    const type = name === undefined ? '' : win32.extname(name).slice(1).toLowerCase()
    if (type && !isGameType(type, folder.system, this.saved.systems)) return
    const waiting = this.settling.get(id)
    clearTimeout(waiting?.timer)
    const since = waiting?.since ?? this.now()
    const timer = setTimeout(() => {
      this.settling.delete(id)
      const now = this.saved.folders.find((one) => one.id === id)
      if (now?.watch) return this.lookSoon([id])
      this.changedFolders.add(id)
      this.changed()
    }, Math.max(0, Math.min(QUIET_MS, since + LONGEST_WAIT_MS - this.now())))
    timer.unref?.()
    this.settling.set(id, { timer, since })
  }

  /** The user turned these games on or off. */
  settingsChanged(): void {
    this.watchFolders()
  }

  private isSystem(id: SystemId): boolean {
    return Object.hasOwn(SYSTEMS, id) || this.saved.systems.some((one) => one.id === id)
  }

  /** Only what differs from the usual is saved, so that a newer version of the app can add systems. */
  private ownSystems(kind: EmulatorKind | undefined, systems: SystemId[]): { systems?: SystemId[] } {
    return kind && sameSet(systems, EMULATORS[kind].systems) ? {} : { systems }
  }

  private choiceProblem(systems: SystemId[], args: string | undefined, needSystem: boolean, mayMix = false): string | undefined {
    if (needSystem && systems.length === 0) return 'Choose at least one system.'
    if (!systems.every((id) => this.isSystem(id) || (mayMix && id === MIXED))) return 'This system is no longer in the list.'
    return args && argumentsProblem(args, true)
  }

  private programProblem(path: string): string | undefined {
    if (!isLocalProgram(path)) return 'Choose a program that ends in .exe, on a drive of this PC.'
    const same = this.saved.emulators.find(({ exe }) => samePath(exe, path))
    return same && `${same.name} is already in the list.`
  }

  /** `but`: the folder that is moved. */
  private folderProblem(path: string, single: boolean, but?: string): string | undefined {
    if (!isLocalPath(path)) return 'Choose a folder on a drive of this PC. A folder in your network works once it has a letter.'
    const windows = process.env.SystemRoot ?? 'C:\\Windows'
    if (!single && (isInside(path, windows) || isInside(windows, path))) return 'Choose the folder that holds your games, not the whole Windows drive.'
    if (isInside(path, this.options.folder)) return 'This folder belongs to Game Library.'
    for (const one of this.saved.folders) {
      if (one.id === but) continue
      if (samePath(one.path, path)) return `${single ? 'This file' : 'This folder'} is already in the list.`
      if (!one.single && isInside(path, one.path)) return `${single ? 'This file' : 'This folder'} is inside ${one.path}, which is already in the list.`
      if (!single && !one.single && isInside(one.path, path)) return `${one.path} is inside this folder and already in the list. Remove that one first.`
    }
    return undefined
  }

  /** By the names of folders, and by types of files that only one system has. */
  private async guess(path: string, single: boolean): Promise<{ system?: SystemId; found: Record<SystemId, number>; files: number }> {
    const { systems } = this.saved
    const folder = single ? win32.dirname(path) : path
    const named = hintOf(win32.basename(folder), systems)
    const type = win32.extname(path).slice(1).toLowerCase()
    if (single) {
      const system = systemOfType(type, systems) ?? (named && typesOf(named, systems).includes(type) ? named : undefined)
      return { ...(system && { system }), found: system ? { [system]: 1 } : {}, files: 1 }
    }
    let steps = 0
    // Enough to say what it is. The real look comes later.
    const seen = await scan({ path, system: named ?? MIXED }, { systems, rest: async () => {
      if (++steps > 30) throw new Stopped()
    } }).catch(() => undefined)
    const found: Record<SystemId, number> = {}
    for (const { system } of seen?.games ?? []) found[system] = (found[system] ?? 0) + 1
    const kinds = Object.keys(found)
    const system = named ?? (kinds.length === 1 && !seen?.unsure ? kinds[0] : kinds.length > 1 ? MIXED : hintOf(win32.basename(win32.dirname(path)), systems))
    return { ...(system && { system }), found, files: (seen?.games.length ?? 0) + (seen?.unsure ?? 0) }
  }

  private choose(ids: string[], patch: Partial<Choice>): Promise<Result> {
    const choices = { ...this.saved.choices }
    for (const id of ids) {
      const next = readChoice({ ...choices[id], ...patch })
      if (next) choices[id] = next
      else delete choices[id]
    }
    return this.save({ choices })
  }

  private async fill(ids: string[]): Promise<Result> {
    const known = groupBy(this.options.library().filter((game) => game.store !== 'emulator' && (game.coverUrl || game.description)), ({ title }) => titleKey(title))
    const { titles } = this.views()
    const choices = { ...this.saved.choices }
    let filled = 0
    for (const game of this.saved.games.filter(({ id }) => ids.includes(id))) {
      const { title: own, ...before } = choices[game.id]?.details ?? {}
      const same = [titles.get(game.id)!, game.title].flatMap((title) => known.get(titleKey(title)) ?? [])
      const [best] = same.sort((a, b) => worth(b) - worth(a))
      if (!best) continue
      const [developer, publisher] = best.companies ?? []
      const { coverUrl, description, genres, released, heroUrl } = best
      const taken: GameDetails = { ...(coverUrl && { coverUrl }), ...(description && { description }), ...(genres && { genres }), ...(released && { released }), ...(developer && { developer }), ...(publisher && { publisher }) }
      const next = readChoice({ ...choices[game.id], details: { ...taken, ...before, ...(own && { title: own }) }, heroUrl })
      if (next) choices[game.id] = next
      filled++
    }
    if (filled === 0) return { ok: true, note: ids.length === 1 ? 'No other game in your library has exactly this title.' : 'No other games in your library have exactly these titles.' }
    const saved = await this.save({ choices })
    return saved.ok ? { ok: true, note: ids.length === 1 ? 'The cover and details come from the same game in your library.' : `${count(filled, 'game', 'games')} of ${ids.length.toLocaleString('en')} got a cover and details from your library.` } : saved
  }

  private async playlist(id: string, files: string[]): Promise<string> {
    const folder = win32.join(this.options.folder, 'discs')
    await mkdir(folder, { recursive: true })
    const path = win32.join(folder, `${id.slice(-16)}.m3u`)
    await writeFile(path, `${files.join('\n')}\n`)
    return path
  }

  private async export(): Promise<Result> {
    const path = await this.options.chooseExport()
    if (path === undefined) return OK
    const { emulators, folders, plays, choices, systems } = this.saved
    try {
      await writeFile(path, `${JSON.stringify({ app: 'Game Library', emulators, folders, plays, choices, systems }, undefined, 2)}\n`)
      return { ok: true, note: 'Exported. The file says where your emulators and games are, and holds no games.' }
    } catch (error) {
      return fail(`The file could not be written. ${describeError(error)}`)
    }
  }

  /** Adds what is not there yet. What the user has here wins. */
  private async import(): Promise<Result> {
    const path = await this.options.chooseImport()
    if (path === undefined) return OK
    let read: SavedEmulators | undefined
    try {
      if ((await stat(path)).size <= MOST_IMPORT_BYTES) read = parseEmulators({ ...JSON.parse(await readFile(path, 'utf8')), games: [], sessions: [] })
    } catch {
      // The same as a file that holds something else.
    }
    if (!read) return fail('This is not a file that Game Library exported from the Emulators tab.')
    const now = this.saved
    const names = new Map(now.systems.map(({ id, name }) => [name.toLowerCase(), id]))
    const systems = read.systems.filter((one) => !now.systems.some(({ id }) => id === one.id) && !names.has(one.name.toLowerCase()))
    const isKnown = (id: SystemId): boolean => id === MIXED || Object.hasOwn(SYSTEMS, id) || [...now.systems, ...systems].some((one) => one.id === id)
    const emulators = read.emulators.filter((one) => !this.programProblem(one.exe) && !now.emulators.some(({ id }) => id === one.id)).map((one) => ({ ...one, ...(one.systems && { systems: one.systems.filter(isKnown) }) }))
    const folders = read.folders.filter((one) => isKnown(one.system) && !this.folderProblem(one.path, !!one.single) && !now.folders.some(({ id }) => id === one.id))
    const choices = Object.entries(read.choices).filter(([id]) => !now.choices[id])
    if (emulators.length + folders.length + choices.length + systems.length === 0) return { ok: true, note: 'Everything in this file is here already.' }
    const commands = [...emulators.map((one) => `${one.exe}${one.args ? `  ${one.args}` : ''}`), ...new Set(choices.flatMap(([, { args }]) => args ?? []))]
    const more = commands.length > 12 ? `\nand ${commands.length - 12} more` : ''
    const isWanted = await this.options.confirm(
      `Import ${count(emulators.length, 'emulator', 'emulators')}, ${count(folders.length, 'folder', 'folders')} and choices for ${count(choices.length, 'game', 'games')}?`,
      `Play starts the programs in this file with its arguments, so import only a file that you exported yourself.${commands.length > 0 ? `\n\n${commands.slice(0, 12).join('\n')}${more}` : ''}`
    )
    if (!isWanted) return OK
    const all = [...now.emulators, ...emulators]
    const saved = await this.save({
      systems: [...now.systems, ...systems], emulators: all, folders: [...now.folders, ...folders], choices: { ...Object.fromEntries(choices), ...this.saved.choices },
      plays: { ...Object.fromEntries(Object.entries(read.plays).filter(([, id]) => all.some((one) => one.id === id))), ...this.saved.plays }
    })
    await this.refresh()
    void this.job(async () => {
      for (const { id } of emulators) await this.examine(id)
      await this.lookInFolders(folders.map(({ id }) => id))
    })
    return saved
  }

  private async save(patch: Partial<SavedEmulators>): Promise<Result> {
    this.saved = { ...this.saved, ...patch }
    this.changed()
    try {
      await this.options.file.save(this.saved)
      return OK
    } catch (error) {
      return fail(`Could not save this change. ${describeError(error)}`)
    }
  }

  private changed(): void {
    this.cache = undefined
    this.toldAt = this.now()
    if (!this.closed) this.options.onChange()
  }

  /** For progress. Not more often than people can see. */
  private tell(): void {
    if (this.now() - this.toldAt >= TELL_EVERY_MS) {
      this.toldAt = this.now()
      if (!this.closed) this.options.onChange()
    }
  }
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one) => b.includes(one))
const worth = ({ coverUrl, description, heroUrl, genres }: Game): number => (coverUrl ? 4 : 0) + (description ? 2 : 0) + (heroUrl ? 1 : 0) + (genres ? 1 : 0)

/** Of the whole file, or of its size and three parts of a large one. */
async function hashOf(path: string): Promise<string> {
  const file = await openFile(path, 'r')
  try {
    const { size } = await file.stat()
    const hash = createHash('sha256').update(`${size} `)
    const parts = size <= WHOLE_BYTES ? Array.from({ length: Math.ceil(size / SAMPLE_BYTES) }, (_, i) => i * SAMPLE_BYTES) : [0, Math.floor(size / 2), size - SAMPLE_BYTES]
    const buffer = Buffer.alloc(SAMPLE_BYTES)
    for (const at of parts) {
      const { bytesRead } = await file.read(buffer, 0, SAMPLE_BYTES, at)
      hash.update(buffer.subarray(0, bytesRead))
    }
    return hash.digest('hex')
  } finally {
    await file.close()
  }
}

