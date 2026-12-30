import { isKeep, KIND_TEXT, SAVE_KINDS, standingOf, surplusOf, usedPlaces, type Backup, type SaveGame, type SaveKind, type SavePlace, type SavesState, type Standing } from '../../shared/saves'
import type { LibraryApi } from '../../shared/types'
import { formatDate, formatDay, formatSize } from './format'
import { compareNames } from './library'

/** What the Saves page shows, and in which order. */

export type SavesSection = 'games' | 'backups' | 'settings'
export type SavesApi = Pick<LibraryApi, 'checkSaves' | 'backUpSaves' | 'stopSaves' | 'changeSaves' | 'pickSavePlace' | 'pickSavesFolder' | 'addBackupFile' | 'removeBackups' | 'readBackup' | 'planRestore' | 'pickRestorePlace' | 'restoreSaves' | 'openSavesLink'>

/** What is open in front of a page. */
export type SaveAsking =
  | { kind: 'note'; gameId: string; title: string }
  | { kind: 'editNote'; backup: Backup }
  /** For a place with the saves of a game, or without one, for the folder with the backups. */
  | { kind: 'path'; game?: { id: string; title: string } }
  | { kind: 'all'; ids: string[] | undefined }
  | { kind: 'inside' | 'restore'; backup: Backup }
  | { kind: 'delete'; backups: Backup[] }
  | { kind: 'label'; gameId: string; place: SavePlace }

export interface GameRow {
  game: SaveGame
  /** The newest first. */
  backups: Backup[]
  standing: Standing
  bytes: number
  /** When the last usable backup was made. */
  at?: number
}

/** Saves can be a few kilobytes. */
export const formatBytes = (bytes: number): string => (bytes >= 1024 ** 2 ? formatSize(bytes) : bytes === 0 ? 'Empty' : `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('en')} KB`)
export const fileCount = (n: number): string => (n === 1 ? '1 file' : `${n.toLocaleString('en')} files`)
export const backupCount = (n: number): string => (n === 1 ? '1 backup' : `${n.toLocaleString('en')} backups`)
const clock = (at: number): string => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export const dayOf = (at: number, now: number): string => formatDay(new Date(at).toISOString(), now)
/** For example `Yesterday, 21:05`. */
export const formatWhen = (at: number, now: number): string => `${dayOf(at, now)}, ${clock(at)}`
/** Inside a sentence. */
export const inWords = (at: number, now: number): string => formatWhen(at, now).replace(/^(?:Today|Yesterday)/, (day) => day.toLowerCase())
/** The same everywhere, for a question that has to be exact. */
export const formatExact = (at: number): string => `${formatDate(at)}, ${clock(at)}`

/** One line for each game, also for those that are gone and still have backups. */
export function rowsOf(state: SavesState): GameRow[] {
  const backups = groupBy(state.backups, ({ gameId }) => gameId)
  const known = new Set(state.games.map(({ id }) => id))
  const gone = [...backups].filter(([id]) => !known.has(id)).map(([id, [first]]): SaveGame => ({ id, title: first!.title, ...(first!.system && { system: first!.system }), installed: false, on: true, places: [] }))
  return [...state.games, ...gone].map((game) => {
    const own = [...(backups.get(game.id) ?? [])].sort((a, b) => b.at - a.at)
    const usable = own.filter(({ damaged }) => !damaged)
    return { game, backups: own, standing: standingOf(game, usable.length), bytes: own.reduce((sum, one) => sum + one.bytes, 0), ...(usable[0] && { at: usable[0].at }) }
  })
}

export type Show = 'all' | 'saved' | 'waiting' | 'attention'
export const SHOWS: Record<Show, string> = { all: 'All', saved: 'Up to date', waiting: 'Needs a backup', attention: 'Needs attention' }
export const ROW_SORTS = { attention: 'Attention first', recent: 'Last backup', name: 'Name', backups: 'Most backups', size: 'Largest' } as const
export type RowSort = keyof typeof ROW_SORTS
const URGENCY: Record<Standing, number> = { attention: 0, never: 1, changed: 2, idle: 3, off: 4, none: 5 }

/** Nothing to back up, and nothing to restore. */
export const isEmpty = ({ standing, backups }: GameRow): boolean => standing === 'none' && backups.length === 0
export const showsIn = ({ standing }: GameRow, show: Show): boolean =>
  show === 'all' || (show === 'saved' ? standing === 'idle' : show === 'waiting' ? standing === 'never' || standing === 'changed' : standing === 'attention')

export function showRows(rows: GameRow[], show: Show, sort: RowSort, search: string): GameRow[] {
  const wanted = search.trim().toLowerCase()
  const by: Record<RowSort, (a: GameRow, b: GameRow) => number> = {
    attention: (a, b) => URGENCY[a.standing] - URGENCY[b.standing],
    recent: (a, b) => (b.at ?? 0) - (a.at ?? 0),
    name: () => 0,
    backups: (a, b) => b.backups.length - a.backups.length,
    size: (a, b) => b.bytes - a.bytes
  }
  return rows.filter((row) => showsIn(row, show) && row.game.title.toLowerCase().includes(wanted)).sort((a, b) => by[sort](a, b) || compareNames(a.game.title, b.game.title))
}

const PROBLEMS: Record<NonNullable<SavePlace['problem']>, string> = {
  missing: 'Not there now',
  large: 'Far too much to be saves. Turn it on if they are.',
  most: 'More than a backup can hold: 20,000 files or 2 GB',
  unreadable: 'Windows does not let the app read it',
  link: 'Leads to another place, so the app does not follow it'
}
export const problemText = ({ problem }: SavePlace): string | undefined => problem && PROBLEMS[problem]

/** What a game needs, in a few words. */
export function standingText({ game, standing, at, backups }: GameRow, now: number): string {
  switch (standing) {
    case 'attention': return game.failed ?? problemText(game.places.find(({ on, from, problem }) => on && problem && (problem !== 'missing' || from === 'own'))!) ?? 'Needs attention'
    case 'never': return 'Not backed up yet'
    case 'changed': return `Changed since the backup ${inWords(at!, now)}`
    case 'off': return 'Backups are off'
    case 'idle': return `Backed up ${inWords(at!, now)}`
    case 'none':
      if (backups.length > 0) return 'Its backups cannot be used'
      return game.within ? 'Kept with the other games of its emulator' : game.online ? 'Online game, nothing to back up' : 'No saves found'
  }
}

export function figuresOf(rows: GameRow[], state: SavesState) {
  const withSaves = rows.filter((row) => row.standing !== 'none')
  const last = Math.max(0, ...state.backups.filter(({ damaged }) => !damaged).map(({ at }) => at))
  return { games: withSaves.length, saved: withSaves.filter(({ at }) => at !== undefined).length, attention: rows.filter(({ standing }) => standing === 'attention').length, places: state.games.reduce((sum, game) => sum + usedPlaces(game).length, 0), ...(last > 0 && { last }) }
}

export interface BackupFilters {
  gameId: string
  kind: SaveKind | ''
}
export const ALL_BACKUPS: BackupFilters = { gameId: '', kind: '' }
export const BACKUP_SORTS = { newest: 'Newest first', oldest: 'Oldest first', largest: 'Largest first' } as const
export type BackupSort = keyof typeof BACKUP_SORTS

/** The order of both lists, which the app remembers. */
export interface SaveSorts {
  games: RowSort
  backups: BackupSort
}
export const FIRST_SORTS: SaveSorts = { games: 'attention', backups: 'newest' }
export function parseSaveSorts(value: unknown): SaveSorts {
  const saved = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  return {
    games: (Object.keys(ROW_SORTS) as RowSort[]).find((one) => one === saved.games) ?? FIRST_SORTS.games,
    backups: (Object.keys(BACKUP_SORTS) as BackupSort[]).find((one) => one === saved.backups) ?? FIRST_SORTS.backups
  }
}

export function showBackups(backups: Backup[], { gameId, kind }: BackupFilters, sort: BackupSort, search: string): Backup[] {
  const wanted = search.trim().toLowerCase()
  return backups
    .filter((one) => (!gameId || one.gameId === gameId) && (!kind || one.kind === kind) && (!wanted || `${one.title}\n${one.note ?? ''}`.toLowerCase().includes(wanted)))
    .sort((a, b) => (sort === 'largest' ? b.bytes - a.bytes : sort === 'oldest' ? a.at - b.at : b.at - a.at))
}
/** For the choices, with how many each one has. */
export const kindsOf = (backups: Backup[]): [SaveKind, string, number][] => SAVE_KINDS.map((kind): [SaveKind, string, number] => [kind, KIND_TEXT[kind], backups.filter((one) => one.kind === kind).length]).filter(([, , count]) => count > 0)

/** By day, while they are in the order of time. */
export function byDay(backups: Backup[], now: number): [day: string, backups: Backup[]][] {
  return [...groupBy(backups, ({ at }) => dayOf(at, now))]
}

/** How many backups to keep, from what the user typed. */
export function readKeep(text: string): number | undefined {
  const number = /^\d+$/.test(text.trim()) ? Number(text) : 0
  return number > 0 && isKeep(number) ? number : undefined
}
export interface Loss { backups: number; games: number; bytesLeft: number; isOver: boolean }
/** What the app deletes at once with another choice, and whether what is left still takes more than the limit. */
export function lossOf({ backups, keep, limitGb }: Pick<SavesState, 'backups' | 'keep' | 'limitGb'>, change: Partial<Pick<SavesState, 'keep' | 'limitGb'>>): Loss {
  const choice = { keep, limitGb, ...change }
  const going = new Set(surplusOf(backups, choice))
  const bytesLeft = backups.reduce((sum, one) => sum + (going.has(one) ? 0 : one.bytes), 0)
  return { backups: going.size, games: new Set([...going].map(({ gameId }) => gameId)).size, bytesLeft, isOver: choice.limitGb > 0 && bytesLeft > choice.limitGb * 1024 ** 3 }
}
export const patternsOf = (text: string): string[] => [...new Set(text.split(/[\n,]/).map((one) => one.trim()).filter(Boolean))]
/** The games that Back up all takes. */
export const usableIds = (state: SavesState): string[] => state.games.filter((game) => game.on && usedPlaces(game).length > 0).map(({ id }) => id)

export function groupBy<T, K>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}
