import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseFocusApps } from '../shared/focus'
import { isLayoutId, isShortcut, parseLayouts, upgradeOverlay } from '../shared/overlay'
import { isCoverEffect } from '../shared/covers'
import { isAccent, isThemeChoice } from '../shared/themes'
import type { Access, InstalledGame, LibraryGame, Settings, StoreId, SyncedStore } from '../shared/types'
import { parseDealSettings } from '../shared/deals'
import { noPrices, parseSeen, type SeenPrices } from './deals/history'
import { parseCharts, type SavedCharts } from './deals/itad'
import { parseSavedAnswers, type SavedAnswers } from './deals/service'
import { emptyWishlist, parseWishlist, type SavedWishlist } from './deals/wishlist'
import type { AddedGame } from './added/added-games'
import { EMPTY, parseEmulators, type SavedEmulators } from './emulators/record'
import { isLocalProgram } from './added/folder'
import { EMPTY as NO_AUTOMATIONS, parseAutomations, type SavedAutomations } from './automations/record'
import { parseHdrRecord, type HdrRecord } from './hdr/record'
import { eachStore, isGameId, isStoreId } from './ids'
import type { FirstSeen } from './library'
import { parseGameRecords, type GameRecords } from './overlay/games'
import { emptyPlaytime, parsePlaytime, type PlaytimeRecord } from './playtime/record'
import { parseSavedSizes, type SavedSizes } from './providers/folder-size'
import { parseSavedLookups, type SavedLookups } from './providers/steam-lookup'
import { parseSavedLengths, type SavedLengths } from './providers/steam-length'
import type { XboxCatalogue } from './providers/xbox'
import { emptyUserData, parseUserData, type UserData } from './user-data'
import { NO_NEXUS, parseSavedNexus, type SavedNexus } from './nexus/saved'
import { parseSavedMods, type SavedMods } from './mods/record'
import { emptySaves, parseSaves, type SavedSaves } from './saves/record'
import { parseSavedMeasures, type SavedMeasures } from './storage/storage'
import { parseWindowState, type WindowState } from './window-state'

/** Everything saved about one store. Scan and library results stay separate so either can fail alone. */
export interface StoreData {
  /** null until the first successful fetch. */
  library: LibraryGame[] | null
  installed: InstalledGame[]
  launcherInstalled: boolean
  lastSyncAt?: string
  scanError?: string
  libraryError?: string
  /** Missing in data from earlier versions. */
  firstSeen?: FirstSeen
}

const STORE_NAMES: Record<SyncedStore, string> = { steam: 'Steam', epic: 'Epic', xbox: 'Xbox and Game Pass', gog: 'GOG', ubisoft: 'Ubisoft', ea: 'EA', battlenet: 'Battle.net' }

export const DEFAULT_SETTINGS: Settings = { market: 'US', language: 'en-us', hdrOffAfter: true, gameLengths: true }

export function emptyStoreData(): StoreData {
  return { library: null, installed: [], launcherInstalled: false }
}

/** One JSON file. `parse` returns undefined when the content does not have the expected shape. */
export class JsonFile<T> {
  private queue: Promise<unknown> = Promise.resolve()
  private damage?: 'set aside' | 'left in place'

  constructor(
    private readonly path: string,
    private readonly parse: (raw: unknown) => T | undefined,
    private readonly fallback: () => T,
    /** Plain name for the user, for example `your settings`. */
    private readonly label: string
  ) {}

  /** Set when loading found a file it could not use. */
  get notice(): string | undefined {
    if (!this.damage) return undefined
    return this.damage === 'set aside'
      ? `The file with ${this.label} was damaged. A copy was kept in the app's data folder, and the app started a new one.`
      : `The file with ${this.label} could not be read. It was left untouched, so changes will not be saved until you restart the app.`
  }

  async exists(): Promise<boolean> {
    return stat(this.path).then(
      () => true,
      (error: NodeJS.ErrnoException) => error.code !== 'ENOENT'
    )
  }

  async load(): Promise<T> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') await this.setAside()
      return this.fallback()
    }
    try {
      const value = this.parse(JSON.parse(text))
      if (value !== undefined) return value
    } catch {
      // Not JSON: handled like any other unusable content.
    }
    await this.setAside()
    return this.fallback()
  }

  /** Writes happen in call order. The value is captured now, so later changes to it are not saved. */
  save(value: T): Promise<void> {
    const text = JSON.stringify(value)
    const write = this.queue.then(() => this.write(text))
    this.queue = write.catch(() => undefined)
    return write
  }

  /** Resolves when every save so far has finished, whether or not it worked. */
  async flush(): Promise<void> {
    await this.queue
  }

  private async write(text: string): Promise<void> {
    if (this.damage === 'left in place') throw new Error('A saved file could not be read, so it was left untouched.')
    await writeAtomically(this.path, text)
  }

  private async setAside(): Promise<void> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    try {
      await renameWithRetry(this.path, `${this.path}.corrupt-${stamp}-${randomUUID().slice(0, 8)}`)
      this.damage = 'set aside'
    } catch {
      // Without a backup, saving would destroy the only copy.
      this.damage = 'left in place'
    }
  }
}

/** Readers see the old content or the new content, never a part of it. Calls for one path must not overlap. */
export async function writeAtomically(path: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.tmp`
  const handle = await open(temp, 'w')
  try {
    await handle.writeFile(content)
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await renameWithRetry(temp, path)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

/** Antivirus and indexers on Windows briefly lock files that were just written. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw error
      await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt))
    }
  }
}

export interface AppStore {
  /** One file per store, so a damaged file or failed write affects only that store. */
  library: Record<SyncedStore, JsonFile<StoreData>>
  /** Games the user added from a program. */
  added: JsonFile<AddedGame[]>
  userData: JsonFile<UserData>
  settings: JsonFile<Settings>
  /** null when there is none. Losing it only means downloading it again. */
  gamePass: JsonFile<XboxCatalogue | null>
  xboxSizes: JsonFile<SavedSizes>
  steamLookups: JsonFile<SavedLookups>
  steamLengths: JsonFile<SavedLengths>
  /** null unless this app has turned HDR on and not off again. */
  hdr: JsonFile<HdrRecord | null>
  /** What this app counted itself. Kept apart from what the stores say. */
  playtime: JsonFile<PlaytimeRecord>
  /** Games that may not show the overlay, and what was done about it. */
  overlayGames: JsonFile<GameRecords>
  wishlist: JsonFile<SavedWishlist>
  /** Answers about prices. Losing them only means asking again. */
  deals: JsonFile<SavedAnswers>
  /** Prices that the app saw itself. */
  seenPrices: JsonFile<SeenPrices>
  /** Answers of IsThereAnyDeal. */
  priceCharts: JsonFile<SavedCharts>
  /** How large folders are that their store gives no size for. */
  storageSizes: JsonFile<SavedMeasures>
  /** Which mods the app has put into games, and what was there before. */
  mods: JsonFile<SavedMods>
  /** Which game is which on Nexus Mods, and newer versions that were found. */
  nexus: JsonFile<SavedNexus>
  /** Where games keep their saves, and the choices for their backups. */
  saves: JsonFile<SavedSaves>
  /** The user's emulators, the folders with games for them, and what is in those. */
  emulators: JsonFile<SavedEmulators>
  /** Programs and scripts that run before and after games, and what is still to run. */
  automations: JsonFile<SavedAutomations>
  /** null until the window has been open once. */
  window: JsonFile<WindowState | null>
  /** True when no earlier run saved anything. Ask before loading, which sets damaged files aside. */
  isFirstRun(): Promise<boolean>
  /** Problems found while loading, in plain language. */
  notices(): string[]
  flush(): Promise<void>
}

export function openStore(directory: string): AppStore {
  const added = new JsonFile<AddedGame[]>(join(directory, 'added-games.json'), parseAdded, () => [], 'the games you added')
  const libraryFile = (store: SyncedStore) =>
    new JsonFile(join(directory, `library-${store}.json`), (raw) => parseStoreData(raw, store), emptyStoreData, `your ${STORE_NAMES[store]} games`)
  const library = eachStore(libraryFile)
  const userData = new JsonFile<UserData>(join(directory, 'user-data.json'), parseUserData, emptyUserData, 'your favourites, finished games and collections')
  const settings = new JsonFile<Settings>(
    join(directory, 'settings.json'),
    parseSettings,
    () => ({ ...DEFAULT_SETTINGS }),
    'your settings'
  )
  const gamePass = new JsonFile<XboxCatalogue | null>(
    join(directory, 'gamepass-catalogue.json'),
    parseCatalogue,
    () => null,
    'the Game Pass catalogue'
  )
  const xboxSizes = new JsonFile<SavedSizes>(join(directory, 'xbox-sizes.json'), parseSavedSizes, () => ({}), 'Xbox install sizes')
  const steamLookups = new JsonFile<SavedLookups>(
    join(directory, 'steam-lookups.json'),
    parseSavedLookups,
    () => ({ matches: {}, declared: {} }),
    'details from Steam'
  )
  const steamLengths = new JsonFile<SavedLengths>(join(directory, 'steam-lengths.json'), parseSavedLengths, () => ({}), 'game lengths')
  const hdr = new JsonFile<HdrRecord | null>(join(directory, 'hdr.json'), parseHdrRecord, () => null, 'the HDR state')
  const playtime = new JsonFile<PlaytimeRecord>(join(directory, 'playtime.json'), parsePlaytime, emptyPlaytime, 'the hours that this app counted')
  const overlayGames = new JsonFile<GameRecords>(join(directory, 'overlay-games.json'), parseGameRecords, () => ({}), 'what was changed for the overlay')
  const window = new JsonFile<WindowState | null>(join(directory, 'window.json'), parseWindowState, () => null, 'the window position')
  const wishlist = new JsonFile<SavedWishlist>(join(directory, 'wishlist.json'), parseWishlist, emptyWishlist, 'your wishlist')
  const deals = new JsonFile<SavedAnswers>(join(directory, 'deals.json'), parseSavedAnswers, () => ({}), 'prices')
  const seenPrices = new JsonFile<SeenPrices>(join(directory, 'price-history.json'), parseSeen, noPrices, 'the prices that this app saw')
  const priceCharts = new JsonFile<SavedCharts>(join(directory, 'price-charts.json'), parseCharts, () => ({}), 'price charts')
  const storageSizes = new JsonFile<SavedMeasures>(join(directory, 'storage-sizes.json'), parseSavedMeasures, () => ({}), 'measured folders')
  const mods = new JsonFile<SavedMods>(join(directory, 'mods.json'), parseSavedMods, () => ({}), 'your mods')
  const nexus = new JsonFile<SavedNexus>(join(directory, 'nexus.json'), parseSavedNexus, NO_NEXUS, 'the choices for Nexus Mods')
  const saves = new JsonFile<SavedSaves>(join(directory, 'saves.json'), parseSaves, emptySaves, 'the choices for backups of your saves')
  const emulators = new JsonFile<SavedEmulators>(join(directory, 'emulators.json'), parseEmulators, () => EMPTY, 'your emulators and their games')
  const automations = new JsonFile<SavedAutomations>(join(directory, 'automations.json'), parseAutomations, () => NO_AUTOMATIONS, 'your automations')
  const userFiles = [...Object.values(library), added, userData, settings]
  return {
    library,
    added,
    userData,
    settings,
    gamePass,
    xboxSizes,
    steamLookups,
    steamLengths,
    hdr,
    playtime,
    overlayGames,
    wishlist,
    deals,
    seenPrices,
    priceCharts,
    storageSizes,
    mods,
    nexus,
    saves,
    emulators,
    automations,
    window,
    isFirstRun: async () => !(await Promise.all(userFiles.map((file) => file.exists()))).includes(true),
    notices: () => [...userFiles, playtime, overlayGames, wishlist, seenPrices, mods, nexus, saves, emulators, automations].flatMap((file) => file.notice ?? []),
    flush: async () => void (await Promise.all([...userFiles, gamePass, xboxSizes, steamLookups, steamLengths, hdr, playtime, overlayGames, wishlist, deals, seenPrices, priceCharts, storageSizes, mods, nexus, saves, emulators, automations, window].map((file) => file.flush())))
  }
}

type Fields = Record<string, unknown>

function isObject(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optional(type: 'string' | 'number' | 'boolean', fields: Fields, keys: string[]): boolean {
  return keys.every((key) => fields[key] === undefined || typeof fields[key] === type)
}

const ACCESS: readonly Access[] = ['owned', 'gamepass', 'local']

const isTexts = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))

function isStoredGame(value: unknown, store: StoreId): value is Fields {
  return (
    isObject(value) &&
    isGameId(value.id) &&
    value.store === store &&
    typeof value.storeGameId === 'string' &&
    value.id === `${store}:${value.storeGameId}` &&
    typeof value.title === 'string' &&
    optional('string', value, ['installPath', 'lastPlayedAt', 'coverUrl', 'heroUrl', 'description', 'released']) &&
    optional('number', value, ['sizeBytes', 'playtimeMinutes']) &&
    optional('boolean', value, ['indie', 'neverPlayed']) &&
    [undefined, 'game', 'extra'].includes(value.kind as string | undefined) &&
    [undefined, 'none', 'supported', 'only'].includes(value.vr as string | undefined) &&
    isTexts(value.genres) &&
    isTexts(value.modes) &&
    isTexts(value.companies) &&
    (value.launch === undefined ||
      (isObject(value.launch) && Object.values(value.launch).every((entry) => typeof entry === 'string')))
  )
}

function parseStoreData(raw: unknown, store: StoreId): StoreData | undefined {
  if (!isObject(raw)) return undefined
  const { library, installed } = raw
  const libraryOk =
    library === null ||
    (Array.isArray(library) &&
      library.every((game) => isStoredGame(game, store) && ACCESS.includes(game.access as Access)))
  const installedOk = Array.isArray(installed) && installed.every((game) => isStoredGame(game, store))
  const restOk =
    typeof raw.launcherInstalled === 'boolean' && optional('string', raw, ['lastSyncAt', 'scanError', 'libraryError'])
  const seenOk = raw.firstSeen === undefined || (isObject(raw.firstSeen) && Object.values(raw.firstSeen).every((at) => typeof at === 'string'))
  return libraryOk && installedOk && restOk && seenOk ? (raw as unknown as StoreData) : undefined
}

function parseAdded(raw: unknown): AddedGame[] | undefined {
  const ok = Array.isArray(raw) && raw.every((game) => isStoredGame(game, 'other') && isObject(game.launch) && isLocalProgram(game.launch.exe))
  return ok ? (raw as AddedGame[]) : undefined
}

function parseCatalogue(raw: unknown): XboxCatalogue | undefined {
  if (!isObject(raw) || typeof raw.key !== 'string' || typeof raw.at !== 'number') return undefined
  const ok = Array.isArray(raw.games) && raw.games.every((game) => isStoredGame(game, 'xbox') && game.access === 'gamepass')
  return ok ? (raw as unknown as XboxCatalogue) : undefined
}

export function isMarket(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{2}$/.test(value)
}

export function isLanguage(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/.test(value)
}

function parseSettings(raw: unknown): Settings | undefined {
  if (!isObject(raw)) return undefined
  const { market, language } = raw
  if (!isMarket(market) || !isLanguage(language)) return undefined
  const overlay = upgradeOverlay(raw.overlay)
  const overlayLayouts = parseLayouts(raw.overlayLayouts)
  const hiddenStores = Array.isArray(raw.hiddenStores) ? [...new Set(raw.hiddenStores.filter(isStoreId))] : []
  const focusApps = parseFocusApps(raw.focusApps)
  // Files from earlier versions do not have the rest.
  return {
    market,
    language,
    hdrOffAfter: raw.hdrOffAfter !== false,
    gameLengths: raw.gameLengths !== false,
    ...(raw.countPlaytime === false && { countPlaytime: false }),
    ...(raw.startInTray === false && { startInTray: false }),
    ...(raw.closeToTray === false && { closeToTray: false }),
    ...(raw.minimiseToTray === true && { minimiseToTray: true }),
    ...(raw.gamePassCatalogue === false && { gamePassCatalogue: false }),
    ...(raw.hasGamePass === true && { hasGamePass: true }),
    ...(isObject(raw.deals) && { deals: parseDealSettings(raw.deals) }),
    ...(raw.emulators === false && { emulators: false }),
    ...(hiddenStores.length > 0 && { hiddenStores }),
    ...(raw.checkUpdates === false && { checkUpdates: false }),
    ...(raw.animatedArt === false && { animatedArt: false }),
    ...(raw.focusMode === true && { focusMode: true }),
    ...((raw.focusShortcut === '' || isShortcut(raw.focusShortcut)) && { focusShortcut: raw.focusShortcut }),
    ...(focusApps.length > 0 && { focusApps }),
    ...(raw.focusFade === false && { focusFade: false }),
    ...(raw.controller === false && { controller: false }),
    ...(isThemeChoice(raw.theme) && { theme: raw.theme }),
    ...(isAccent(raw.accent) && { accent: raw.accent }),
    ...(isCoverEffect(raw.coverEffect) && { coverEffect: raw.coverEffect }),
    ...(overlay && { overlay }),
    ...(raw.overlayOn === true && { overlayOn: true }),
    ...(overlayLayouts.length > 0 && { overlayLayouts }),
    ...(isLayoutId(raw.overlayLayout) && { overlayLayout: raw.overlayLayout })
  }
}
