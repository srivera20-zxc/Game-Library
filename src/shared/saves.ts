/**
 * Copies of save games and how to put them back.
 * The main process finds and reads everything. The interface answers with ids and choices.
 * It sends a path only when the user typed one, as the words that they typed. The main process checks those before it touches the disk.
 */

/** `hand`: the user asked for it. `auto`: made by itself. `before`: made right before a restore. */
export type SaveKind = 'hand' | 'auto' | 'before'
export const SAVE_KINDS: readonly SaveKind[] = ['hand', 'auto', 'before']
export const KIND_TEXT: Record<SaveKind, string> = { hand: 'By hand', auto: 'Automatic', before: 'Before a restore' }

/** How the app knows a place. */
export type PlaceFrom = 'known' | 'steam' | 'ubisoft' | 'gog' | 'engine' | 'game' | 'name' | 'xbox' | 'registry' | 'emulator' | 'own'
export const FROM_TEXT: Record<PlaceFrom, string> = {
  known: 'Known place',
  steam: 'Steam Cloud',
  ubisoft: 'Ubisoft Connect',
  gog: 'GOG Galaxy',
  engine: 'Usual place for its engine',
  game: 'In the folder of the game',
  name: 'Found by name',
  xbox: 'Xbox app',
  registry: 'Windows registry',
  emulator: 'Emulator',
  own: 'Added by you'
}

/** `files`: only some files of a folder, for emulators that name them after the game. */
export type PlaceIs = 'folder' | 'file' | 'files' | 'registry'

export interface SavePlace {
  id: string
  label: string
  /** Only to show it. */
  path: string
  is: PlaceIs
  from: PlaceFrom
  /** Whether it goes into backups. */
  on: boolean
  files: number
  bytes: number
  changedAt?: number
  /** `large`: far too much to be saves, so the user has to turn it on. `most`: more than a backup can hold. */
  problem?: 'missing' | 'large' | 'most' | 'unreadable' | 'link'
}

export interface SaveGame {
  id: string
  title: string
  system?: string
  installed: boolean
  /** Whether it is backed up by itself. */
  on: boolean
  places: SavePlace[]
  /** Its saves are not the ones in the last backup. */
  changed?: true
  /** Nothing was found because its progress is kept online. */
  online?: true
  /** An emulator that keeps the saves of all its games together. */
  shared?: { games: number }
  /** For an emulated game whose saves are with those of others: the entry that has them. */
  within?: string
  /** Why the last try to back it up did not work. */
  failed?: string
}

export interface Backup {
  id: string
  gameId: string
  title: string
  system?: string
  at: number
  kind: SaveKind
  note?: string
  pinned?: true
  /** Missing when the app has not read the file, because it is only in the cloud or damaged. Then it never deletes it by itself. */
  files?: number
  /** Of the backup file. */
  bytes: number
  /** How many files could not be read when it was made. */
  missed?: number
  /** Only in the cloud: the app of the cloud has to fetch it first. */
  online?: true
  /** Why it cannot be used. */
  damaged?: string
}

export interface SavesState {
  /** Off until the user has seen what it does. */
  seen: boolean
  on: boolean
  /** For each game. 0 keeps all. */
  keep: number
  /** For all games together, in GB. 0 is no limit. */
  limitGb: number
  emulated: boolean
  ignore: string[]
  folder: { path: string; usual: boolean; standing: 'ready' | 'new' | 'gone'; freeBytes?: number; cloud?: string }
  /** The folder that was in use before, while it still has backups. */
  old?: { path: string; backups: number }
  games: SaveGame[]
  backups: Backup[]
  bytes: number
  /** More than the limit, although nothing else can go. */
  over?: true
  looking?: { left: number; waiting?: true }
  work?: { for: 'backup' | 'restore' | 'cloud' | 'copy' | 'check' | 'note'; title: string; done: number; total: number; stops?: true }
  /** A restore that was cut short and could not be undone yet. */
  stuck?: { gameId: string; title: string; text: string }
}

export type SavesChange =
  | { do: 'seen' | 'usualFolder' | 'copyOld' | 'forgetOld' | 'finish' | 'giveUp' }
  | { do: 'on' | 'emulated'; on: boolean }
  | { do: 'keep' | 'limit'; to: number }
  | { do: 'ignore'; patterns: string[] }
  | { do: 'game'; id: string; on: boolean }
  | { do: 'place'; id: string; place: string; on: boolean }
  | { do: 'label'; id: string; place: string; label: string }
  | { do: 'dropPlace'; id: string; place: string }
  | { do: 'pin'; backup: string; on: boolean }
  /** Without a note, the backup has none after it. */
  | { do: 'note'; backup: string; note?: string }

/** Where a place comes from that the user adds: a window of Windows for a folder or a file, or what they typed. */
export type PlaceChoice = 'folder' | 'file' | { path: string }

export type SavesLink = { to: 'folder' } | { to: 'backup'; id: string } | { to: 'place'; id: string; place: string }

type No = { ok: false; error: string }

export interface BackupPlace {
  label: string
  is: PlaceIs
  from: PlaceFrom
  /** Where it was on the PC that made the backup, with names such as %AppData%. */
  was: string
  files: number
  bytes: number
}
export interface BackupInside {
  id: string
  note?: string
  places: BackupPlace[]
  /** The first ones, up to MOST_LISTED. */
  files: { place: number; path: string; bytes: number }[]
  total: number
  missed: string[]
  /** How many were left out on purpose. */
  left: number
}
export type InsideResult = { ok: true; inside: BackupInside } | No

export interface RestorePlace extends BackupPlace {
  /** `ask`: this PC does not know the place, so the user chooses it. `never`: the app does not write there. */
  state: 'ready' | 'ask' | 'never'
  to?: string
}
export interface RestorePlan {
  /** Changes with every look, so that nothing else is restored than what was shown. */
  token: string
  backup: string
  gameId: string
  title: string
  at: number
  places: RestorePlace[]
  /** `extra`: came after the backup. The first ones, up to MOST_LISTED. */
  files: { place: number; path: string; state: 'new' | 'replace' | 'extra' }[]
  count: { new: number; replace: number; same: number; extra: number }
  /** When the saves on this PC were last changed. */
  changedAt?: number
  /** Steam can ask afterwards which saves to keep. */
  steam?: true
  /** Files of other games are in it too. */
  shared?: true
  missed: number
}
export type RestorePlanResult = { ok: true; plan?: RestorePlan } | No
export type Extras = 'keep' | 'remove'

export const USUAL_FOLDER = 'Game Library Saves'
/** The quick choices. Any other whole number up to MOST_KEPT is fine too. */
export const KEEPS: readonly number[] = [3, 5, 10, 20, 50, 0]
export const MOST_KEPT = 1_000
export const isKeep = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MOST_KEPT
export const LIMITS = [1, 2, 5, 10, 25, 50, 100, 0] as const
export const MOST_LISTED = 1_000
export const MOST_NOTE = 200
export const MOST_LABEL = 60
export const MOST_PATTERNS = 50
export const LONGEST_PATTERN = 100
/** The same as GameIndex starts with. */
export const USUAL_IGNORE = ['*.tmp', '*.temp', '*.log', '*.dmp', '*.cache', '*.pid', 'thumbs.db', '.ds_store']

/** `idle`: the saves are the same as in the last backup. */
export type Standing = 'off' | 'never' | 'changed' | 'idle' | 'attention' | 'none'

export const usedPlaces = ({ places }: Pick<SaveGame, 'places'>): SavePlace[] => places.filter(({ on, files }) => on && files > 0)

/**
 * The backups that the app deletes by itself with these choices. The page counts them before a change, and the main process deletes them.
 * Never a pinned one, the newest of a game, a damaged one, or one that the app has not read.
 * `backups`: the newest first. `gameId`: counts only those of this game. `spare`: ids that stay whatever else is true.
 */
export function surplusOf<T extends Backup>(backups: readonly T[], { keep, limitGb }: Pick<SavesState, 'keep' | 'limitGb'>, gameId?: string, spare: ReadonlySet<string> = new Set()): T[] {
  const usable = backups.filter(({ damaged }) => !damaged)
  const newest = new Map([...usable].reverse().map((one) => [one.gameId, one]))
  const canGo = (one: T): boolean => one.files !== undefined && !one.pinned && newest.get(one.gameId) !== one && !spare.has(one.id)
  const going = new Set<T>()
  if (keep > 0) {
    const counts = new Map<string, number>()
    for (const one of usable) {
      if (one.pinned || (gameId !== undefined && one.gameId !== gameId)) continue
      const count = (counts.get(one.gameId) ?? 0) + 1
      counts.set(one.gameId, count)
      if (count > keep && canGo(one)) going.add(one)
    }
  }
  if (limitGb > 0) {
    let bytes = backups.reduce((sum, one) => sum + (going.has(one) ? 0 : one.bytes), 0)
    for (const one of [...usable].reverse()) {
      if (bytes <= limitGb * 1024 ** 3) break
      if (going.has(one) || !canGo(one)) continue
      going.add(one)
      bytes -= one.bytes
    }
  }
  return [...going]
}

/** What a game needs, from what is there and its backups that can be used. */
export function standingOf(game: SaveGame, backups: number): Standing {
  if (game.failed || game.places.some(({ on, from, problem }) => on && problem && (problem !== 'missing' || from === 'own'))) return 'attention'
  if (usedPlaces(game).length === 0) return backups > 0 ? 'idle' : 'none'
  if (backups === 0) return game.on ? 'never' : 'off'
  return game.changed ? 'changed' : 'idle'
}
