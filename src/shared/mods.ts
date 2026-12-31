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
}

/** Only shown. The app does not change it. */
export interface FoundMod {
  id: string
  name: string
  /** Where it comes from: a folder of the game, or the Steam Workshop. */
  from: string
  /** Its number in the Workshop. */
  item?: string
  bytes?: number
  /** Its file name says that it is off. */
  off?: true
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
  shares: { name: string; files: number; wins: boolean; on: boolean }[]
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
  | { do: 'switch'; id: string; on: boolean }
  | { do: 'remove'; id: string }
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
  /** Takes everything of a game that is not there any more out of the app. */
  | { do: 'forget' }

/** What to do with files that something else has changed since the app put them there. */
export type IfChanged = 'keep' | 'replace'
/** `changed`: nothing was done, because the user has to choose first. */
export type ModAnswer = { ok: true; note?: string } | { ok: false; error: string; changed?: string[] }

export type ModLink = { to: 'workshop' | 'folder' | 'kept' } | { to: 'item'; item: string }

/** Stands for a mod, a set or a place. */
export const isModId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{12}$/.test(value)
export const OTHER_PLACE = 'other'
export const MOST_SETS = 20
