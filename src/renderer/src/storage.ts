import { isNeverPlayed, normalise } from '../../shared/collections'
import type { Drive, StorageState, StoredGame } from '../../shared/storage'
import type { Game, LibrarySnapshot, StoreId } from '../../shared/types'
import { formatDate, formatSize, STORE_IDS, STORES } from './format'

const GB = 1024 ** 3
const DAY = 86_400_000

/** Whole drives need TB, which the size of one game never does. */
export const formatSpace = (bytes: number): string => (bytes >= 1000 * GB ? `${(bytes / 1024 ** 4).toFixed(1)} TB` : formatSize(bytes))

export interface Row {
  game: Game
  stored: StoredGame
}

export const storedRows = (state: StorageState, games: Game[]): Row[] =>
  games.flatMap((game) => (game.installed && state.games[game.id] ? [{ game, stored: state.games[game.id]! }] : []))

export interface StoreUse {
  store: StoreId
  bytes: number
  games: number
}
export interface DriveUse {
  drive: Drive
  games: number
  stores: StoreUse[]
  /** Everything that is not a game with a known size. Missing when the drive did not answer. */
  rest?: number
  /** Games whose size is not known, so they are part of `rest`. */
  unknown: number
  full: boolean
}

/** Windows and stores need room to unpack updates. On a very large drive a tenth is still a lot. */
export const isNearlyFull = ({ total, free }: Drive): boolean => total !== undefined && free !== undefined && free < total * 0.1 && free < 100 * GB

/** In the fixed order of the stores, so a store keeps its place on every drive. */
const storesOf = (rows: Row[]): StoreUse[] => STORE_IDS.flatMap((store) => {
  const own = rows.filter(({ game }) => game.store === store)
  const bytes = own.reduce((sum, { stored }) => sum + (stored.shared ? 0 : (stored.bytes ?? 0)), 0)
  return own.length > 0 ? [{ store, bytes, games: own.length }] : []
})

/** What part of the space for games each store takes, on one drive or on all. `part`: from 0 to 1. */
export function storeShares(rows: Row[], letter?: string): (StoreUse & { part: number })[] {
  const stores = storesOf(findRows(rows, { search: '', ...(letter && { letter }) }))
  const all = stores.reduce((sum, { bytes }) => sum + bytes, 0)
  return stores.filter(({ bytes }) => bytes > 0).map((one) => ({ ...one, part: one.bytes / all }))
}
/** A store with little does not read as nothing. */
export const formatPart = (part: number): string => (part < 0.01 ? '<1%' : `${Math.round(part * 100)}%`)

export function driveUses({ drives }: Pick<StorageState, 'drives'>, rows: Row[]): DriveUse[] {
  return drives.map((drive) => {
    const here = rows.filter(({ stored }) => stored.letter === drive.letter)
    const stores = storesOf(here)
    const used = drive.total === undefined || drive.free === undefined ? undefined : drive.total - drive.free
    const known = stores.reduce((sum, { bytes }) => sum + bytes, 0)
    return { drive, games: here.length, stores, unknown: here.filter(({ stored }) => stored.bytes === undefined).length, full: isNearlyFull(drive), ...(used !== undefined && { rest: Math.max(0, used - known) }) }
  })
}

export const SORTS = ['title', 'store', 'drive', 'played', 'size'] as const
export type SortBy = (typeof SORTS)[number]
export interface RowSort { by: SortBy; down: boolean }
/** What each column starts with: the largest, and the longest ago. */
export const firstSort = (by: SortBy): RowSort => ({ by, down: by === 'size' })

/** -1: never. undefined: nobody knows. */
export function playedAt(game: Game): number | undefined {
  if (isNeverPlayed(game)) return -1
  const time = Date.parse(game.lastPlayedAt ?? '')
  return Number.isNaN(time) ? undefined : time
}

export function sortRows(rows: Row[], { by, down }: RowSort): Row[] {
  const value = ({ game, stored }: Row): string | number | undefined => {
    switch (by) {
      case 'title': return undefined
      case 'store': return STORES[game.store].name
      case 'drive': return stored.letter
      case 'played': return playedAt(game)
      case 'size': return stored.bytes
    }
  }
  const byTitle = (a: Row, b: Row) => a.game.title.localeCompare(b.game.title, 'en', { sensitivity: 'base', numeric: true })
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (by === 'title') return down ? byTitle(b, a) : byTitle(a, b)
    // What is not known stays at the end, whichever way the rest goes.
    if (x === undefined || y === undefined) return x === y ? byTitle(a, b) : x === undefined ? 1 : -1
    const order = x < y ? -1 : x > y ? 1 : 0
    return (down ? -order : order) || byTitle(a, b)
  })
}

export function findRows(rows: Row[], { search, letter, store }: { search: string; letter?: string; store?: StoreId }): Row[] {
  const words = normalise(search)
  return rows.filter(({ game, stored }) => (!letter || stored.letter === letter) && (!store || game.store === store) && normalise(game.title).includes(words))
}

/** Amounts to choose from, in GB. */
export const AMOUNTS = [25, 50, 100, 200, 500] as const

export interface Choice extends Row {
  bytes: number
  why: string
}
export interface Room {
  /** Enough for what is wanted if `reached`, with as few games as that takes. */
  picks: Choice[]
  /** The other games that were not played for long. */
  others: Choice[]
  /** Nobody knows when these were last played. */
  unsure: Choice[]
  freed: number
  reached: boolean
}

const LONG_AGO = 90 * DAY
/** Just finished, or just installed. */
const RECENT = 14 * DAY

/** What the user could uninstall on a drive to get `wanted` bytes. Leaves out favourites, open games and games no store can uninstall. */
export function makeRoom(rows: Row[], userData: LibrarySnapshot['userData'], running: ReadonlySet<string>, letter: string, wanted: number, now: number): Room {
  const unsure: Choice[] = []
  /** Beyond what is wanted, size is no reason to choose a game over one that was not played for longer. */
  const sure: (Choice & { score: number })[] = []
  for (const { game, stored } of rows) {
    const { bytes } = stored
    const data = userData[game.id]
    if (stored.letter !== letter || !bytes || stored.shared || game.store === 'other' || game.store === 'emulator' || data?.favourite || running.has(game.id)) continue
    const at = playedAt(game)
    const age = at === undefined || at < 0 ? undefined : now - at
    const add = (why: string, weight: number) => sure.push({ game, stored, bytes, why, score: Math.min(bytes, wanted) * weight })
    if (data?.finished) {
      if (age === undefined || age >= RECENT) add(age === undefined ? 'Finished' : `Finished, last played ${formatDate(at!)}`, 1.5)
    } else if (at === -1) {
      if (!game.addedAt || now - Date.parse(game.addedAt) >= RECENT) add('Never played', 1)
    } else if (age === undefined) unsure.push({ game, stored, bytes, why: 'No date for when you last played it' })
    else if (age >= LONG_AGO) add(`Last played ${formatDate(at!)}`, Math.min(1.4, 0.6 + age / (730 * DAY)))
  }
  const largest = (a: Choice, b: Choice) => b.bytes - a.bytes
  let picks: Choice[] = []
  let freed = 0
  for (const one of sure.sort((a, b) => b.score - a.score)) {
    if (freed >= wanted) break
    picks.push(one)
    freed += one.bytes
  }
  // An earlier one can be more than is needed once a large one is in.
  for (const one of [...picks].sort((a, b) => a.bytes - b.bytes)) {
    if (freed - one.bytes < wanted) continue
    picks = picks.filter((other) => other !== one)
    freed -= one.bytes
  }
  return { picks: picks.sort(largest), others: sure.filter((one) => !picks.includes(one)).sort(largest), unsure: unsure.sort(largest), freed, reached: freed >= wanted }
}

export const NO_SIZE: Record<NonNullable<StoredGame['why']>, [text: string, hint: string]> = {
  waiting: ['Not measured yet', 'The store does not say how large this game is'],
  missing: ['Folder not found', 'The store lists this game, but its folder is not there'],
  unreadable: ['Cannot be read', 'Windows does not let the app read all of this folder'],
  mixed: ['Not known', 'Its folder holds other things too']
}

/** How each store moves a game to another drive. `opens`: missing when no store can help. */
export function moveHelp(game: Game): { how: string[]; opens?: string } {
  const again = (store: string, opens: string) => ({ opens, how: [`${store} has no button for this. Uninstall the game, then install it again and choose a folder on the other drive.`, 'Check first that your saves are in the cloud, or make a copy of them.'] })
  switch (game.store) {
    case 'steam': return { opens: 'Steam', how: ['Steam moves the game for you, with everything in its folder.', 'Steam opens at Settings, Storage. Choose the drive, select the game, then Move. If you do not see the other drive, add it there first.'] }
    case 'xbox': return { opens: 'Xbox app', how: ['The Xbox app moves the game for you.', 'Select the game there, then the three dots, Manage, Files and Change drive.'] }
    case 'epic': return again('Epic', 'Epic Games Launcher')
    case 'gog': return again('GOG Galaxy', 'GOG Galaxy')
    case 'ubisoft': return again('Ubisoft Connect', 'Ubisoft Connect')
    case 'ea': return again('The EA app', 'EA app')
    case 'battlenet': return again('Battle.net', 'Battle.net')
    case 'other': return { how: ['You added this game yourself, so no store can move it.', 'Move its folder in Explorer. Then open its details here and select Find the program.'] }
    case 'emulator': return { how: ['This is a file in one of your own folders, so you move it yourself.', 'Move it in Explorer. If you move the whole folder, tell the app in the Emulators tab, under Folders: Choose where it is.'] }
  }
}
