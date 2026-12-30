/** What the Storage page shows. The main process finds it, and the page never sees more paths than it has to show. */

/** A drive that holds games, or a Steam library for them. */
export interface Drive {
  /** For example `D`. */
  letter: string
  /** Both are missing when the drive did not answer, as when it is not connected. */
  total?: number
  free?: number
}

/** Why there is no size. `mixed`: its folder holds other things too. */
export type NoSize = 'waiting' | 'missing' | 'unreadable' | 'mixed'

/** Where an installed game really is, after any links, and how large it is. */
export interface StoredGame {
  /** Missing when its folder is not known. */
  letter?: string
  bytes?: number
  why?: NoSize
  /** Its files are in the folder of another game, which already counts them. */
  shared?: true
}

/** `folder`: in steamapps/common. `shaders` and `download`: what Steam keeps for a game that is not installed. */
export const LEFTOVER_KINDS = ['folder', 'shaders', 'download'] as const
export type LeftoverKind = (typeof LEFTOVER_KINDS)[number]

export interface Leftover {
  /** Stands for the folder. The page cannot name a path itself. */
  id: string
  kind: LeftoverKind
  /** The name of the folder, or of the game if it is known. */
  name: string
  /** Only to be read. */
  path: string
  letter: string
  /** Missing until it has been measured. */
  bytes?: number
  /** Part of it cannot be read, so it stays. */
  unreadable?: true
  /** The drive where Steam uses another copy of this folder. */
  usedOn?: string
  /** How many mods of this app have files in it. The app has its own copies of them. */
  mods?: number
}

export interface Leftovers {
  state: 'looking' | 'done'
  /** How many Steam libraries were searched. */
  libraries: number
  items: Leftover[]
  /** What was not searched, and why. */
  problems: string[]
}

export interface StorageState {
  drives: Drive[]
  /** The installed games, by id. */
  games: Record<string, StoredGame>
  /** `left`: this one included. `waiting`: until the user closes a game. */
  measuring?: { name: string; left: number; waiting?: true }
  /** The user stopped the measuring, and this many sizes are missing. */
  stopped?: number
  leftovers?: Leftovers
}

export const isLeftoverId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{20}$/.test(value)
