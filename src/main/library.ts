import type {
  Game,
  InstalledGame,
  LibraryGame,
  Provider,
  Result,
  Settings,
  SyncedStore
} from '../shared/types'
import { win32 } from 'node:path'
import { isCatalogueOnly, normalise } from '../shared/collections'
import { describeError } from './errors'
import { eachStore, isAccountStore, STORES } from './ids'
import { NotNow } from './providers/system'
import { emptyStoreData, type StoreData } from './store'

/** One game on this PC that two launchers know. `from`: the ids that its own launcher gives it. `to`: the store that it was bought in. */
export interface Double {
  from: string[]
  to: string
}

/** When each game was first seen, by id. Kept even for games that are gone, in case they return. */
export type FirstSeen = Record<string, string>

/** Combines what a store says you have with what is on this PC. */
export function mergeGames(library: LibraryGame[], installed: InstalledGame[], firstSeen: FirstSeen = {}): Game[] {
  const games = new Map<string, Game>()
  const idByPackage = new Map<string, string>()
  for (const entry of library) {
    games.set(entry.id, { ...entry, installed: false, addedAt: firstSeen[entry.id] })
    const packageName = entry.launch?.packageFamilyName
    if (packageName) idByPackage.set(packageName.toLowerCase(), entry.id)
  }
  for (const found of installed) {
    // An Xbox game scanned before the catalogue arrived is known only by its package name.
    const packageName = found.launch?.packageFamilyName?.toLowerCase()
    const id = games.has(found.id) ? found.id : ((packageName && idByPackage.get(packageName)) ?? (found.store === 'ea' && sameEdition(games, found.title)) ?? found.id) || found.id
    const known = games.get(id)
    const addedAt = firstSeen[found.id]
    games.set(id, known ? overlay(known, found, addedAt) : { ...found, access: 'local', installed: true, addedAt })
  }
  return [...games.values()]
}

/** EA sells one game under several offers, and the account can name another than the one installed. */
function sameEdition(games: ReadonlyMap<string, Game>, title: string): string | undefined {
  const wanted = normalise(title)
  return [...games.values()].find((game) => !game.installed && normalise(game.title) === wanted)?.id
}

const folderOf = (path: string): string => `${win32.normalize(path).toLowerCase().replace(/\\+$/, '')}\\`

function overlay(known: Game, found: InstalledGame, foundAt: string | undefined): Game {
  return {
    ...known,
    installed: true,
    kind: known.kind ?? found.kind,
    installPath: found.installPath,
    sizeBytes: found.sizeBytes,
    // What the store counts online includes other PCs, so the local figure only fills a gap.
    playtimeMinutes: known.playtimeMinutes ?? found.playtimeMinutes,
    lastPlayedAt: latest(known.lastPlayedAt, found.lastPlayedAt),
    neverPlayed: found.neverPlayed,
    coverUrl: known.coverUrl ?? found.coverUrl,
    heroUrl: known.heroUrl ?? found.heroUrl,
    genres: known.genres ?? found.genres,
    modes: known.modes ?? found.modes,
    vr: known.vr ?? found.vr,
    indie: known.indie ?? found.indie,
    released: known.released ?? found.released,
    addedAt: earliest(known.addedAt, foundAt),
    launch: known.launch || found.launch ? { ...known.launch, ...found.launch } : undefined
  }
}

/** ISO times from this app all have the same form, so they sort as text. */
function earliest(a: string | undefined, b: string | undefined): string | undefined {
  if (!a || !b) return a ?? b
  return a < b ? a : b
}

export function latest(a: string | undefined, b: string | undefined): string | undefined {
  if (!a || !b) return a ?? b
  return Date.parse(b) > Date.parse(a) ? b : a
}

/** Notes the time for games that have none yet. */
function noteFirstSeen(data: StoreData, at: string): StoreData {
  const known = data.firstSeen ?? {}
  const fresh = [...(data.library ?? []), ...data.installed].filter(({ id }) => known[id] === undefined)
  return fresh.length === 0 ? data : { ...data, firstSeen: { ...known, ...Object.fromEntries(fresh.map(({ id }) => [id, at])) } }
}

/** These come from a separate request that can fail alone. That must not empty the user's automatic collections. */
function keepDetails<T extends LibraryGame | InstalledGame>(before: readonly T[], after: T[]): T[] {
  const known = new Map(before.map((game) => [game.id, game]))
  return after.map((game) => {
    const old = known.get(game.id)
    return old ? { ...game, kind: game.kind ?? old.kind, genres: game.genres ?? old.genres, modes: game.modes ?? old.modes, vr: game.vr ?? old.vr, indie: game.indie ?? old.indie, released: game.released ?? old.released } : game
  })
}

/** scan: installed games only. full: also the launcher check and the online library. */
type JobKind = 'scan' | 'full'

interface Job {
  kind: JobKind
  promise: Promise<Result>
}

interface StoreState {
  data: StoreData
  active?: Job
  /** At most one job waits. Later requests join it. */
  queued?: Job
  /** Rises when the library is forgotten, so a fetch that started earlier cannot bring it back. */
  epoch: number
}

export interface SyncOptions {
  providers: Provider[]
  initial: Record<SyncedStore, StoreData>
  save(store: SyncedStore, data: StoreData): Promise<void>
  settings(): Settings
  onChange(): void
  now?(): Date
}

/** Runs one job per store at a time. Stores never wait for each other. Knows nothing about user data. */
export class SyncCoordinator {
  private readonly providers: Map<SyncedStore, Provider>
  private readonly states: Record<SyncedStore, StoreState>
  /** Asked for many times a second, and the same until some data or setting changes. */
  private known?: { from: unknown[]; games: Game[]; doubles: Double[] }

  constructor(private readonly options: SyncOptions) {
    this.providers = new Map(options.providers.map((provider) => [provider.store, provider]))
    const state = (store: SyncedStore): StoreState => {
      const data = options.initial[store]
      // Data from a version without these times: its games are as old as its last sync, at least.
      return { data: data.lastSyncAt ? noteFirstSeen(data, data.lastSyncAt) : data, epoch: 0 }
    }
    this.states = eachStore(state)
  }

  data(store: SyncedStore): StoreData {
    return this.states[store].data
  }

  isSyncing(store: SyncedStore): boolean {
    return this.states[store].active?.kind === 'full'
  }

  games(): Game[] {
    return this.look().games
  }

  /** For what was saved under the other id. */
  doubles(): Double[] {
    return this.look().doubles
  }

  private look(): { games: Game[]; doubles: Double[] } {
    const settings = this.options.settings()
    const from = [...STORES.map((store) => this.data(store)), settings.gamePassCatalogue, settings.hiddenStores]
    if (!this.known || from.some((value, index) => value !== this.known!.from[index])) this.known = { from, ...this.merge(settings) }
    return this.known
  }

  private merge({ gamePassCatalogue, hiddenStores = [] }: Settings): { games: Game[]; doubles: Double[] } {
    const shops = STORES.filter((store) => !isAccountStore(store))
    // EA and Ubisoft games bought elsewhere are installed by that store, and also known to their own launcher.
    const taken = shops.flatMap((store) => this.data(store).installed.flatMap(({ installPath }) => (installPath ? [folderOf(installPath)] : [])))
    const isTaken = ({ installPath }: InstalledGame): boolean => installPath !== undefined && taken.some((folder) => folderOf(installPath).startsWith(folder))
    const byFolder = new Map(shops.filter((store) => !hiddenStores.includes(store)).flatMap((store) => this.data(store).installed.flatMap((game) => (game.installPath ? [[folderOf(game.installPath), game] as const] : []))))
    const doubles: Double[] = []
    /** Of the game that a store installed, where only its own launcher knows it. */
    const sizes = new Map<string, number>()
    for (const store of STORES.filter(isAccountStore)) {
      const { library, installed } = this.data(store)
      for (const { id, title, installPath, sizeBytes } of installed) {
        const shop = installPath && byFolder.get(folderOf(installPath))
        if (!shop) continue
        doubles.push({ from: [...new Set([id, ...(library ?? []).filter((game) => normalise(game.title) === normalise(title)).map((game) => game.id)])], to: shop.id })
        if (sizeBytes !== undefined) sizes.set(shop.id, sizeBytes)
      }
    }
    const replaced = new Set(doubles.flatMap(({ from }) => from))
    let owned: Set<string> | undefined
    const isOwned = (title: string): boolean =>
      (owned ??= new Set([...(this.data('steam').library ?? []), ...(this.data('epic').library ?? [])].map((game) => normalise(game.title)))).has(normalise(title))
    const games = STORES.flatMap((store) => {
      if (hiddenStores.includes(store)) return []
      const { library, installed, firstSeen } = this.data(store)
      const games = mergeGames(library ?? [], isAccountStore(store) ? installed.filter((game) => !isTaken(game)) : installed, firstSeen)
        .filter((game) => game.installed || !replaced.has(game.id))
        .map((game) => (game.sizeBytes === undefined && sizes.has(game.id) ? { ...game, sizeBytes: sizes.get(game.id) } : game))
      if (store === 'xbox' && gamePassCatalogue === false) return games.filter((game) => !isCatalogueOnly(game))
      return store === 'ubisoft' ? games.filter((game) => game.installed || !isOwned(game.title)) : games
    })
    return { games, doubles }
  }

  /** Joins a full sync that is already running. */
  sync(store: SyncedStore): Promise<Result> {
    const { active } = this.states[store]
    return active?.kind === 'full' ? active.promise : this.request(store, 'full')
  }

  /** Like sync, but never joins one that started before a change to the Steam key or settings. */
  syncAfterChange(store: SyncedStore): Promise<Result> {
    return this.request(store, 'full')
  }

  /** Never joins a running job, which may have read the disk before the change that caused this. */
  rescan(store: SyncedStore): Promise<Result> {
    return this.request(store, 'scan')
  }

  /** Clears an account's cached library. Installed games stay. */
  async forgetLibrary(store: SyncedStore): Promise<Result> {
    this.states[store].epoch++
    return toResult([await this.update(store, { library: null, libraryError: undefined })])
  }

  private request(store: SyncedStore, kind: JobKind): Promise<Result> {
    const state = this.states[store]
    if (!state.active) return this.start(store, kind)
    if (state.queued) {
      if (kind === 'full') state.queued.kind = 'full'
      return state.queued.promise
    }
    const queued: Job = {
      kind,
      promise: state.active.promise.then(() => {
        state.queued = undefined
        return this.start(store, queued.kind)
      })
    }
    state.queued = queued
    return queued.promise
  }

  private start(store: SyncedStore, kind: JobKind): Promise<Result> {
    const state = this.states[store]
    const job: Job = {
      kind,
      promise: this.run(store, kind).then((result) => {
        state.active = undefined
        if (kind === 'full') this.options.onChange()
        return result
      })
    }
    state.active = job
    if (kind === 'full') this.options.onChange()
    return job.promise
  }

  /** Never rejects: every failure becomes part of the result. */
  private async run(store: SyncedStore, kind: JobKind): Promise<Result> {
    // Lets start() record the job before any provider code runs.
    await Promise.resolve()
    const provider = this.providers.get(store)
    if (!provider) return { ok: false, error: 'This store is not supported yet.' }
    // One time for the whole job, so games from a store's first sync count as equally new.
    const at = this.now()
    if (kind === 'scan') return toResult([await this.scan(provider, at)])

    const errors = await Promise.all([this.checkLauncher(provider), this.scan(provider, at), this.fetch(provider, at)])
    if (errors.every((error) => error === undefined)) {
      errors.push(await this.update(store, { lastSyncAt: this.now() }))
    }
    return toResult(errors)
  }

  private async checkLauncher(provider: Provider): Promise<string | undefined> {
    try {
      return await this.update(provider.store, { launcherInstalled: await provider.isLauncherInstalled() })
    } catch {
      // Keep the last known answer. Actions check again before using a launcher.
      return undefined
    }
  }

  private async scan(provider: Provider, at: string): Promise<string | undefined> {
    let patch: Partial<StoreData>
    try {
      const installed = await provider.scanInstalled()
      patch = { installed: keepDetails(this.data(provider.store).installed, installed), scanError: undefined }
    } catch (error) {
      if (error instanceof NotNow) return undefined
      patch = { scanError: `Could not check installed games. ${describeError(error)}` }
    }
    return (await this.update(provider.store, patch, at)) ?? patch.scanError
  }

  private async fetch(provider: Provider, at: string): Promise<string | undefined> {
    const state = this.states[provider.store]
    const { epoch } = state
    let patch: Partial<StoreData>
    try {
      const settings = this.options.settings()
      // Not deleted, so that it is there at once when the user wants it again.
      const library = provider.store === 'xbox' && settings.gamePassCatalogue === false ? null : await provider.fetchLibrary(settings)
      // null means there is no Steam key, no Epic list or no sign-in, which says nothing about what the account owns.
      patch = library === null ? { libraryError: undefined } : { library: keepDetails(state.data.library ?? [], library), libraryError: undefined }
    } catch (error) {
      patch = { libraryError: `Could not update the online library. ${describeError(error)}` }
    }
    if (state.epoch !== epoch) return undefined
    return (await this.update(provider.store, patch, at)) ?? patch.libraryError
  }

  private now(): string {
    return (this.options.now?.() ?? new Date()).toISOString()
  }

  /** Changes memory at once, then saves. Returns an error message if saving failed. */
  private async update(store: SyncedStore, patch: Partial<StoreData>, at = this.now()): Promise<string | undefined> {
    const state = this.states[store]
    const before = JSON.stringify(state.data)
    state.data = noteFirstSeen({ ...state.data, ...patch }, at)
    if (JSON.stringify(state.data) === before) return undefined
    this.options.onChange()
    try {
      await this.options.save(store, state.data)
      return undefined
    } catch (error) {
      return `Could not save the library. ${describeError(error)}`
    }
  }
}

export function toResult(errors: (string | undefined)[]): Result {
  const found = [...new Set(errors.filter((error) => error !== undefined))]
  return found.length > 0 ? { ok: false, error: found.join(' ') } : { ok: true }
}

export function emptyLibrary(): Record<SyncedStore, StoreData> {
  return eachStore(emptyStoreData)
}
