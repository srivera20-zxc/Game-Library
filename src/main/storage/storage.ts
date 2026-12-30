import { lstat, readFile, realpath, statfs } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { Drive, Leftover, StorageState, StoredGame } from '../../shared/storage'
import type { Game, Result } from '../../shared/types'
import { isShared } from '../added/folder'
import { describeError } from '../errors'
import { measureFolder } from '../providers/folder-size'
import { asCount, asObject, isMissing } from '../providers/system'
import type { RecycleBin } from './recycle'
import { findSteamLeftovers, isInside, isPlainFolder, readLibraryList, samePath, type SteamSearchResult } from './steam-leftovers'

/** By lower-case path. `folderAt`: when the folder itself last changed. */
export type SavedMeasures = Record<string, { bytes: number; at: number; folderAt: number }>

export function parseSavedMeasures(raw: unknown): SavedMeasures | undefined {
  const ok = raw === asObject(raw) && Object.values(asObject(raw)).every((value) => ['bytes', 'at', 'folderAt'].every((key) => asCount(asObject(value)[key]) !== undefined))
  return ok ? (raw as SavedMeasures) : undefined
}

export interface StorageOptions {
  games(): Game[]
  /** Every folder that a store has a game in, also of stores that the user turned off. */
  folders(): string[]
  /** How many mods the app has put into this folder. */
  modsIn?(folder: string): number
  /** Whether a game is open. Heavy disk work then waits. */
  gameOpen(): Promise<boolean>
  steamRoot(): Promise<string | undefined>
  bin: RecycleBin
  cache: { load(): Promise<SavedMeasures>; save(sizes: SavedMeasures): Promise<void> }
  openFolder(path: string): Promise<void>
  onChange(): void
  now?(): number
  sleep?(ms: number): Promise<void>
  /** Rejects when the drive is not there. */
  space?(letter: string): Promise<{ total: number; free: number }>
}

const WEEK_MS = 7 * 24 * 60 * 60_000
const RETRY_MS = 60 * 60_000
const REST_MS = 5
/** How often a long folder asks whether a game was opened. */
const LOOK_EVERY_MS = 5_000
const WAIT_MS = 10_000
/** Something may still be writing to a folder that changed later than this. */
const SETTLE_MS = 60 * 60_000
/** A drive that is asleep or on the network can take long to answer. */
const DRIVE_MS = 6_000
/** In the bin a path starts with about 75 characters of its own, and Windows does not take more than 259. */
const LONGEST_INSIDE = 180

class Stopped extends Error {}

interface Job {
  path: string
  name: string
  done(facts: Awaited<ReturnType<typeof measureFolder>> | undefined): Promise<void> | void
}

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const BIN_FULL = 'Nothing was removed.'
const letterOf = (path: string): string => path[0]!.toUpperCase()
const isLocal = (path: string | undefined): path is string => path !== undefined && /^[a-z]:[\\/]/i.test(path)

async function readSpace(letter: string): Promise<{ total: number; free: number }> {
  const { bsize, blocks, bavail } = await statfs(`${letter}:\\`)
  return { total: bsize * blocks, free: bsize * bavail }
}

/** Knows how full the drives are and by what. Measures one folder at a time, and moves leftovers of Steam to the Recycle Bin when the user says so. */
export class Storage {
  /** Missing until the page was opened once. */
  state?: StorageState
  private sizes: SavedMeasures = {}
  private loaded?: Promise<void>
  /** Where each installed game really is. */
  private places = new Map<string, { path: string; folderAt: number; title: string }>()
  private paths = new Map<string, string>()
  /** Folders that could not be measured, and when. Something may only have been in the way. */
  private readonly failed = new Map<string, number>()
  private current?: { name: string; waiting?: true }
  private working = false
  private halted = false
  private removing = false
  private closed = false
  private checking?: Promise<void>
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly options: StorageOptions) {
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  /** Looks at the drives and folders again, and then measures the games that have no size. */
  async check(): Promise<Result> {
    this.checking ??= this.look().finally(() => (this.checking = undefined))
    await this.checking
    void this.work()
    return { ok: true }
  }

  /** Stops the measuring, or goes on with it. What was measured stays. */
  async measure(on: boolean): Promise<Result> {
    this.halted = !on
    this.publish()
    if (on) void this.work()
    return { ok: true }
  }

  async findLeftovers(): Promise<Result> {
    const { state } = this
    if (!state) return fail('Open the Storage page again.')
    if (this.removing || state.leftovers?.state === 'looking') return { ok: true }
    const before = state.leftovers
    this.change({ leftovers: { state: 'looking', libraries: before?.libraries ?? 0, items: before?.items ?? [], problems: [] } })
    const { found, searched, problems } = await this.search()
    this.paths = new Map(found.map(({ id, path }) => [id, path]))
    this.change({ leftovers: { state: 'done', libraries: searched, problems, items: found.map((one) => this.toItem(one)) } })
    void this.work()
    return { ok: true }
  }

  async openLeftover(id: string): Promise<Result> {
    const path = this.paths.get(id)
    if (!path || !(await isPlainFolder(win32.dirname(path), win32.basename(path)))) return fail('This folder is no longer there. Look for leftovers again.')
    try {
      await this.options.openFolder(path)
      return { ok: true }
    } catch (error) {
      return fail(`Windows could not open the folder. ${describeError(error)}`)
    }
  }

  /** Checks each one again and moves it to the Recycle Bin. Stops at the first that does not go. */
  async removeLeftovers(ids: string[]): Promise<Result> {
    if (this.removing) return fail('Leftovers are already being removed.')
    const list = this.state?.leftovers
    const items = ids.map((id) => list?.items.find((item) => item.id === id))
    if (list?.state !== 'done' || !items.every((item) => item !== undefined)) return fail('This list is not up to date. Look for leftovers again.')
    this.removing = true
    try {
      return await this.remove(items)
    } finally {
      this.removing = false
      await this.check()
    }
  }

  close(): void {
    this.closed = true
  }

  private async remove(items: Leftover[]): Promise<Result> {
    if (items.some(({ bytes, unreadable }) => bytes === undefined || unreadable)) return fail(`Wait until everything that you chose has a size. ${BIN_FULL}`)
    const noRoom = await this.binProblem(items)
    if (noRoom) return fail(`${noRoom} ${BIN_FULL}`)
    let gone = 0
    for (const item of items) {
      const problem = await this.removeOne(item)
      if (problem) return fail(`${problem} ${gone === 0 ? BIN_FULL : `Before that, ${gone === 1 ? '1 item went' : `${gone} items went`} to the Recycle Bin.`}`)
      gone++
      const { leftovers } = this.state!
      this.change({ leftovers: { ...leftovers!, items: leftovers!.items.filter(({ id }) => id !== item.id) } })
    }
    return { ok: true, note: `${gone === 1 ? '1 item is' : `${gone} items are`} in the Recycle Bin. The space is free once you empty it.` }
  }

  /** Windows would delete for good what does not fit. */
  private async binProblem(items: Leftover[]): Promise<string | undefined> {
    for (const letter of new Set(items.map((item) => item.letter))) {
      const size = items.reduce((sum, item) => sum + (item.letter === letter ? item.bytes! : 0), 0)
      // Windows uses at least this much unless the user chose otherwise, and then it says so.
      const room = (await this.options.bin.room(letter)) ?? (this.state!.drives.find((drive) => drive.letter === letter)?.total ?? 0) * 0.05
      if (room === 0) return `Windows is set to delete at once on ${letter}:, without the Recycle Bin.`
      if (size > room) return `The Recycle Bin on ${letter}: holds up to ${gigabytes(room)}, and this is ${gigabytes(size)}. Choose less, or select Look inside and delete it yourself.`
    }
    return undefined
  }

  /** Says why it did not work. */
  private async removeOne(item: Leftover): Promise<string | undefined> {
    const path = this.paths.get(item.id)
    if (!path) return `${item.name} is no longer in the list.`
    if (await this.options.gameOpen()) return 'A game is open. Close it first, so that this does not slow it down.'
    const facts = await measureFolder(path).catch(() => undefined)
    if (!facts || facts.bytes !== item.bytes) return `${item.name} has changed since you looked. Look for leftovers again.`
    if (facts.longest > LONGEST_INSIDE) return `Some file names in ${item.name} are too long for the Recycle Bin.`
    // Last, so that nothing can come between this and the removal.
    const again = (await this.search()).found.find(({ id }) => id === item.id)
    if (!again || !samePath(again.path, path) || !(await isPlainFolder(win32.dirname(path), win32.basename(path)))) return `${item.name} is not a leftover any more.`
    try {
      await this.options.bin.put(path)
    } catch {
      return `Windows could not put ${item.name} in the Recycle Bin. A program may be using it.`
    }
    const left = await lstat(path).then(() => true, (error: unknown) => !isMissing(error))
    return left ? `Windows could not move all of ${item.name} to the Recycle Bin.` : undefined
  }

  private async search(): Promise<SteamSearchResult> {
    const programs = this.options.games().flatMap(({ installPath, launch }) => [installPath, launch?.exe, launch?.folder])
    const inUse = [...this.options.folders(), ...programs, ...[...this.places.values()].map(({ path }) => path)].filter(isLocal)
    return findSteamLeftovers(await this.options.steamRoot().catch(() => undefined), inUse)
  }

  private toItem({ id, kind, name, path, usedOn }: SteamSearchResult['found'][number]): Leftover {
    const title = kind === 'folder' ? name : (this.options.games().find((game) => game.id === `steam:${name}`)?.title ?? `Steam game ${name}`)
    const mods = this.options.modsIn?.(path)
    return { id, kind, name: title, path, letter: letterOf(path), ...(usedOn && { usedOn }), ...(mods && { mods }) }
  }

  private async look(): Promise<void> {
    await (this.loaded ??= this.options.cache.load().catch(() => ({})).then((sizes) => void (this.sizes = sizes)))
    for (const [path, at] of this.failed) if (this.now() - at > RETRY_MS) this.failed.delete(path)
    const installed = this.options.games().filter((game) => game.installed)
    const found = await Promise.all(installed.map(async (game) => ({ game, place: await placeOf(placeIn(game)) })))
    this.places = new Map(found.flatMap(({ game, place }) => (place && 'path' in place ? [[game.id, { ...place, title: game.title }]] : [])))
    const letters = new Set(found.flatMap(({ game, place }) => (place ? ['path' in place ? letterOf(place.path) : letterOf(placeIn(game)!)] : [])))
    for (const root of await this.steamRoots()) letters.add(letterOf(root))
    const drives = await Promise.all([...letters].sort().map((letter) => this.driveOf(letter)))
    this.state = { ...this.state, drives, games: {} }
    this.publish()
  }

  /** Also a library without games is a place for them. */
  private async steamRoots(): Promise<string[]> {
    const root = await this.options.steamRoot().catch(() => undefined)
    if (!root) return []
    const listed = await readFile(win32.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8').then(readLibraryList).catch(() => [])
    return [root, ...listed.map((one) => one.root)]
  }

  private async driveOf(letter: string): Promise<Drive> {
    let cancel = (): void => {}
    const late = new Promise<undefined>((resolve) => {
      const timer = setTimeout(() => resolve(undefined), DRIVE_MS)
      cancel = () => clearTimeout(timer)
    })
    const space = await Promise.race([(this.options.space ?? readSpace)(letter).catch(() => undefined), late])
    cancel()
    return { letter, ...(space && space.total > 0 && space) }
  }

  private gamesNow(): Record<string, StoredGame> {
    const counted: string[] = []
    const depth = ({ id }: Game): number => this.places.get(id)?.path.length ?? 0
    // Outer folders first, so that a game inside another one is the one that does not count.
    const all: [string, StoredGame][] = this.options.games().filter((game) => game.installed).sort((a, b) => depth(a) - depth(b)).map((game) => {
      const place = this.places.get(game.id)
      const letter = place ? letterOf(place.path) : letterIn(placeIn(game))
      const base = { ...(letter && { letter }) }
      if (!place) return [game.id, { ...base, ...(game.sizeBytes ? { bytes: game.sizeBytes } : { why: 'missing' as const }) }]
      const bytes = game.sizeBytes || this.sizes[place.path.toLowerCase()]?.bytes
      if (bytes !== undefined) {
        const shared = counted.some((path) => isInside(place.path, path))
        if (!isShared(place.path)) counted.push(place.path)
        return [game.id, { ...base, bytes, ...(shared && { shared }) }]
      }
      return [game.id, { ...base, why: isShared(place.path) ? 'mixed' : this.failed.has(place.path) ? 'unreadable' : 'waiting' }]
    })
    return Object.fromEntries(all)
  }

  /** What still has to be measured. The leftovers come first, because the user is looking at them. */
  private jobs(): Job[] {
    const leftovers = (this.state?.leftovers?.items ?? []).filter((item) => item.bytes === undefined && !item.unreadable).flatMap((item): Job[] => {
      const path = this.paths.get(item.id)
      return path ? [{ path, name: item.name, done: (facts) => this.measured(item, facts) }] : []
    })
    const seen = new Set<string>()
    const games = this.options.games().flatMap(({ id, installed, sizeBytes }): Job[] => {
      const place = this.places.get(id)
      if (!installed || sizeBytes || !place || isShared(place.path) || this.failed.has(place.path)) return []
      const key = place.path.toLowerCase()
      const known = this.sizes[key]
      const age = known ? this.now() - known.at : Infinity
      if (seen.has(key) || (known?.folderAt === place.folderAt && age >= 0 && age < WEEK_MS)) return []
      seen.add(key)
      return [{
        path: place.path,
        name: place.title,
        done: async (facts) => {
          if (!facts) return void this.failed.set(place.path, this.now())
          this.sizes[key] = { bytes: facts.bytes, at: this.now(), folderAt: place.folderAt }
          // Failing to save only means measuring again after a restart.
          await this.options.cache.save(this.sizes).catch(() => undefined)
        }
      }]
    })
    return [...leftovers, ...games]
  }

  private measured(item: Leftover, facts: Awaited<ReturnType<typeof measureFolder>> | undefined): void {
    const { leftovers } = this.state!
    if (!leftovers) return
    // An empty folder is not worth a question.
    const gone = facts?.bytes === 0
    const fresh = facts !== undefined && !gone && this.now() - facts.changedAt < SETTLE_MS
    const items = leftovers.items.flatMap((one) => (one.id !== item.id ? [one] : gone || fresh ? [] : [{ ...one, ...(facts ? { bytes: facts.bytes } : { unreadable: true as const }) }]))
    const problems = fresh ? [...leftovers.problems, `${item.name} changed in the last hour, so it is not listed. Something may still be using it.`] : leftovers.problems
    this.change({ leftovers: { ...leftovers, items, problems } })
  }

  private async work(): Promise<void> {
    if (this.working) return
    this.working = true
    try {
      for (let job = this.jobs()[0]; job && !this.halted && !this.closed; job = this.jobs()[0]) {
        this.current = { name: job.name }
        this.publish()
        await this.rest(true)
        let lookedAt = this.now()
        const facts = await measureFolder(job.path, async () => {
          const due = this.now() - lookedAt >= LOOK_EVERY_MS
          if (due) lookedAt = this.now()
          await this.rest(due)
        }).catch((error: unknown) => {
          if (error instanceof Stopped) throw error
          return undefined
        })
        await job.done(facts)
      }
    } catch (error) {
      if (!(error instanceof Stopped)) console.error(`Measuring failed: ${describeError(error)}`)
    } finally {
      this.working = false
      this.current = undefined
      this.publish()
    }
  }

  /** Leaves the disk alone for a moment, and for as long as a game is open. */
  private async rest(look: boolean): Promise<void> {
    const check = (): void => {
      if (this.halted || this.closed) throw new Stopped()
    }
    check()
    while (look && (await this.options.gameOpen().catch(() => false))) {
      check()
      if (!this.current?.waiting) {
        this.current = { name: this.current?.name ?? '', waiting: true }
        this.publish()
      }
      await this.sleep(WAIT_MS)
      check()
    }
    if (this.current?.waiting) {
      this.current = { name: this.current.name }
      this.publish()
    }
    await this.sleep(REST_MS)
  }

  private change(patch: Partial<StorageState>): void {
    this.state = { ...this.state!, ...patch }
    this.publish()
  }

  private publish(): void {
    if (!this.state || this.closed) return
    const { drives, leftovers } = this.state
    const left = this.jobs().length
    this.state = {
      drives,
      games: this.gamesNow(),
      ...(leftovers && { leftovers }),
      ...(this.current && !this.halted && { measuring: { ...this.current, left: Math.max(1, left) } }),
      ...(this.halted && left > 0 && { stopped: left })
    }
    this.options.onChange()
  }
}

const gigabytes = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GB`

/** Follows links to where the files are. undefined: not on a drive of this PC. `missing`: the folder is not there. */
/** A game for an emulator shares its folder with others, so it is only its file. */
const placeIn = ({ installPath, launch }: Game): string | undefined => launch?.file ?? installPath
const letterIn = (path: string | undefined): string | undefined => (isLocal(path) ? letterOf(path) : undefined)

async function placeOf(installPath: string | undefined): Promise<{ path: string; folderAt: number } | { missing: true } | undefined> {
  if (!isLocal(installPath)) return undefined
  try {
    const path = await realpath(installPath).catch((error: unknown) => {
      if (isMissing(error)) throw error
      // Windows protects some folders of Xbox games.
      return win32.normalize(installPath)
    })
    if (!isLocal(path)) return undefined
    return { path: path.replace(/\\+$/, ''), folderAt: await lstat(path).then(({ mtimeMs }) => mtimeMs, () => 0) }
  } catch {
    return { missing: true }
  }
}
