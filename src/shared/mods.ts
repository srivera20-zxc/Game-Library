import type { FileStates, Fomod } from './fomod'

/** What the Mods page shows. The main process finds it, and the page answers with ids, never with a path. */

/** Why the app adds no mods to a game and turns none on. */
export type Block =
  /** `file`: what was found in the folder of the game. */
  | { why: 'antiCheat'; name: string; file: string }
  /** Known for watching its players, whatever is in its folder. */
  | { why: 'online' }
  | { why: 'protected' | 'unknown' | 'shared' | 'gone' | 'unplugged' | 'unreadable' | 'tooLarge' }
  /** Another entry of the library is this same folder, and has the mods. */
  | { why: 'elsewhere'; title: string }

const BLOCKS: Record<Exclude<Block['why'], 'antiCheat' | 'elsewhere'>, [title: string, text: string]> = {
  online: ['No mods for this game', 'It is an online game that watches for changed files on its own servers. A mod could get your account banned, so Game Library adds none.'],
  protected: ['Windows protects this game', 'Its files are in a folder that only the Xbox app may change.'],
  unknown: ['The folder is not known', 'The store does not say where this game is on this PC.'],
  shared: ['No folder of its own', 'This game is in a folder with other things, so the app cannot tell which files belong to it.'],
  gone: ['The game is not there', 'Its folder is gone. If you installed it again somewhere else, sync first.'],
  unplugged: ['The drive is not there', 'Connect the drive that this game is on, and look again.'],
  unreadable: ['The folder cannot be read', 'Windows does not let the app look into the folder of this game.'],
  tooLarge: ['The folder is too large to check', 'The app looks for an anti-cheat first, and this folder holds too much for that.']
}
export function blockText(block: Block): [title: string, text: string] {
  if (block.why === 'antiCheat') return ['This game has an anti-cheat', `${block.name} is in its folder (${block.file}). It can ban you for changed files, so Game Library adds no mods here and leaves the anti-cheat alone.`]
  if (block.why === 'elsewhere') return ['Its mods are under another name', `${block.title} is the same folder, so you find the mods there.`]
  return BLOCKS[block.why]
}
/** Not a problem that can go away. */
export const isRefusal = (block: Block | undefined): boolean => block?.why === 'antiCheat' || block?.why === 'online'

/** One installed game in the list. */
export interface GameMods {
  /** Added with this app, and how many of those are on. */
  own: number
  on: number
  /** Of the Steam Workshop, on this PC. */
  workshop: number
  /** In folders where mods usually go, put there by something else. */
  found: number
  block?: Block
  /** A change was cut short and is not undone yet. */
  stuck?: true
  /** Mods of this app with something wrong, as of the last look. */
  problems?: number
}

/** Something else put it there. */
export interface FoundMod {
  id: string
  name: string
  /** Where it comes from: a folder of the game, or the Steam Workshop. */
  from: string
  /** Its number in the Workshop. */
  item?: string
  bytes?: number
  off?: true
  /** The app took its files out of the game and keeps them. */
  kept?: true
  /** Why the app does not change it. */
  why?: string
}

export const CATEGORY_COLOURS = ['grey', 'mint', 'green', 'blue', 'purple', 'pink', 'orange', 'yellow', 'red'] as const
export type CategoryColour = (typeof CATEGORY_COLOURS)[number]
/** One that the user made. */
export interface ModCategory {
  id: string
  name: string
  colour: CategoryColour
}
export const MOST_CATEGORIES = 60
export const MOST_MOD_NOTE = 2000

/** Another mod with some of the same files. */
export interface ModShare {
  id: string
  name: string
  files: number
  /** How many of those are the same in both, so that it does not matter who wins. */
  same: number
  wins: boolean
  on: boolean
}

/** Another mod that this one needs. */
export interface ModNeed {
  modId: number
  name: string
  state: 'on' | 'off' | 'missing'
  /** The mod in the app that it is. */
  id?: string
}

export interface OwnMod {
  id: string
  name: string
  /** The name of the archive it came from. */
  file: string
  /** ISO 8601 */
  addedAt: string
  on: boolean
  files: number
  bytes: number
  /** The folder in the game that most of it goes to. Empty: the folder of the game itself. */
  into: string
  /** Mods with some of the same files. `wins`: this one is used for them. */
  shares: ModShare[]
  /** It is on, but other mods win every file of it. */
  unused?: true
  /** Its name. The one of the user, or that of Nexus Mods. */
  category?: string
  needs?: ModNeed[]
  /** Its page names only older versions of the game than the one that is installed. */
  older?: { made: string; now: string }
  noted?: true
  /** The app does not say when there is a newer version. */
  quiet?: true
  /** The file that the user does not want. */
  skip?: number
  /** How many of its files in the game are not as the app put them there, as after an update. */
  changed?: number
  version?: string
  /** Its page on Nexus Mods. */
  nexus?: { domain: string; modId: number; fileId: number }
  /** The version before the last update, which is still in the app's folder. */
  before?: { version?: string }
}

export interface ModSet {
  id: string
  name: string
  /** The mods are on and in order as this set has them. */
  current: boolean
  on: number
  /** The mods that are on in it, in order. */
  mods: string[]
  /** Mods that came with an imported set and are not here yet. */
  wants: { name: string; modId: number; fileId: number }[]
}

/** The game whose mods are open. */
export interface OpenMods {
  gameId: string
  title: string
  /** Missing while the app has not looked yet. */
  folder?: string
  looking: boolean
  block?: Block
  /** In the order they are put in. The last one wins. */
  own: OwnMod[]
  found: FoundMod[]
  sets: ModSet[]
  categories: ModCategory[]
  /** Bytes of files of the game that mods replaced. */
  keptBytes: number
  /** The last change can be taken back. In words. */
  undo?: string
  /** It has a list of plugins that the app can show. */
  plugins?: true
  /** Another mod manager that has its files here. */
  manager?: string
  /** Why a change that was cut short could not be undone. */
  stuck?: string
}

export interface ModsState {
  /** The installed games that were looked at, by id. */
  games: Record<string, GameMods>
  /** Games that are not installed now, of which the app still has mods. */
  gone: { gameId: string; title: string; own: number; on: number }[]
  looking?: { left: number; waiting?: true }
  open?: OpenMods
  /** A change that is under way. */
  work?: { gameId: string; done: number; total: number }
}

/** An archive that the app has unpacked in its own folder and checked. */
export interface PickedMod {
  token: string
  file: string
  /** The best guess. */
  name: string
  bytes: number
  /** Names of programs and scripts in it. */
  programs: string[]
  /** It asks questions that the app could not read. */
  installer?: true
  /** Its questions. The files of `plan` are known only once they are answered. */
  fomod?: { setup: Fomod; files: FileStates }
  /** It has a script for its installation. The app never runs one. */
  script?: true
  /** The mod that this is a newer version of. */
  updates?: { name: string; on: boolean; from?: string; to?: string }
  /** Files that its installer names and that are not in the archive. */
  missing?: string[]
  /** It has a plugin that also has to be turned on in the game. */
  plugin?: true
  /** The folder that everything in the archive is in. */
  outer?: string
  plan: ModPlan
}

export interface ModPlace {
  id: string
  /** From the folder of the game. Empty for that folder itself. */
  into: string
  suggested?: true
}

export interface ModPlan {
  places: ModPlace[]
  place: string
  /** Leave out the outer folder. */
  strip: boolean
  /** Where files go, from the folder of the game. The ones that replace something come first, and long lists are cut. */
  files: { path: string; replaces?: true }[]
  total: number
  /** How many files of the game are replaced. */
  replaces: number
  shares: { name: string; files: number; on: boolean }[]
}

export type ModPickResult = { ok: true; note?: string; picked?: PickedMod } | { ok: false; error: string }
export type ModPlanResult = { ok: true; note?: string; plan?: ModPlan } | { ok: false; error: string }

export type ModChange =
  | { do: 'switch'; ids: string[]; on: boolean }
  | { do: 'remove'; ids: string[] }
  /** Puts the version from before the last update back, and keeps the newer one in its place. */
  | { do: 'goBack'; id: string }
  /** Every mod of the game, the winning one last. */
  | { do: 'order'; ids: string[] }
  | { do: 'allOff' }
  /** Puts files of mods that are on back where something else has replaced them. */
  | { do: 'repair' }
  | { do: 'saveSet'; name: string }
  | { do: 'useSet'; id: string }
  | { do: 'deleteSet'; id: string }
  | { do: 'renameSet'; id: string; name: string }
  | { do: 'copySet'; id: string; name: string }
  /** `on`: the mods are on in the set. */
  | { do: 'inSet'; id: string; ids: string[]; on: boolean }
  /** `token`: of the file that was read. */
  | { do: 'importSet'; token: string; name: string }
  /** Takes back the last change of what is on and in which order. */
  | { do: 'undo' }
  /** Moves one of the two, so that `winner` comes after `loser`. */
  | { do: 'win'; winner: string; loser: string }
  /** Without a name, the one of Nexus Mods. A name that is new makes a category. */
  | { do: 'category'; ids: string[]; name?: string }
  | { do: 'editCategory'; id?: string; name: string; colour: CategoryColour }
  | { do: 'deleteCategory'; id: string }
  | { do: 'notes'; id: string; text: string }
  /** Does not offer this file again. Without one, offers everything again. */
  | { do: 'skip'; id: string; fileId?: number }
  | { do: 'quiet'; ids: string[]; on: boolean }
  /** A mod that something else put there. */
  | { do: 'found'; id: string; how: 'off' | 'on' | 'delete' | 'takeOver' }
  /** Removes folders for mods that have nothing in them. */
  | { do: 'tidy' }
  /** Takes everything of a game that is not there any more out of the app. */
  | { do: 'forget' }

/** What to do with files that something else has changed since the app put them there. */
export type IfChanged = 'keep' | 'replace'
/** `changed`: nothing was done, because the user has to choose first. */
/** `results`: of each mod, when not all went the same way. `undo`: it can be taken back. */
export type ModAnswer = { ok: true; note?: string; results?: ModResult[]; undo?: true } | { ok: false; error: string; changed?: string[] }
export interface ModResult {
  name: string
  ok: boolean
  text: string
}

/** Two mods that are on and have some of the same files. */
export interface ModConflict {
  winner: { id: string; name: string }
  loser: { id: string; name: string }
  total: number
  /** How many are not the same in both. */
  differ: number
  /** Those that differ come first, and long lists are cut. `final`: a third mod that wins this one in the end. */
  files: { path: string; same?: true; final?: string }[]
}

export type ModFileState = 'used' | 'same' | 'covered' | 'changed' | 'missing' | 'off'
export interface OwnModFile {
  path: string
  bytes: number
  state: ModFileState
  /** The mod that wins it. */
  by?: string
  /** The app keeps the file that the game had there. */
  replaces?: true
}
export interface ModLogEntry {
  /** ISO 8601 */
  at: string
  what: 'added' | 'takenOver' | 'updated' | 'wentBack' | 'on' | 'off'
  version?: string
}
/** What one mod has beyond the list. */
export interface OwnModDetails {
  notes: string
  log: ModLogEntry[]
  files: OwnModFile[]
  total: number
  /** What the versions of the game are called that its page names. */
  made: string[]
}

export type ProblemKind = 'stuck' | 'blocked' | 'changed' | 'copy' | 'need' | 'older' | 'unused' | 'folders' | 'plugins'
/** One thing that the health check found, with a way to fix it or the reason why there is none. */
export interface ModProblem {
  id: string
  kind: ProblemKind
  title: string
  text: string
  /** Files or folders, or mods. Long lists are cut. */
  items?: string[]
  fix?:
    | { label: string; change: ModChange }
    /** Mods to get from Nexus Mods. */
    | { label: string; get: { modId: number; fileId?: number; name: string }[] }
    | { label: string; open: 'plugins' | 'look' }
    | { label: string; mod: string }
}
export interface ModHealth {
  problems: ModProblem[]
  /** Mods and files that were looked at. */
  mods: number
  files: number
}

/** A set that came from a file. */
export interface ImportedSet {
  token: string
  name: string
  game: string
  /** It was made for another game. */
  other?: true
  mods: { name: string; version?: string; on: boolean; notes?: string; nexus?: { modId: number; fileId: number }
    /** The mod in the app that it is. */
    have?: { id: string; name: string; version?: string }
  }[]
}

export type ModLink = { to: 'workshop' | 'folder' | 'kept' } | { to: 'item'; item: string }

/** Stands for a mod, a set or a place. */
export const isModId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{12}$/.test(value)
export const OTHER_PLACE = 'other'
export const MOST_SETS = 20
