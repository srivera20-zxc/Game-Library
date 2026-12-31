/** Mods from Nexus Mods. The main process asks for them, and the page answers with numbers, never with an address. */

export interface NexusGame {
  id: number
  /** Its name in addresses, such as `stardewvalley`. */
  domain: string
  name: string
  mods: number
}

export interface NexusMatch {
  game?: NexusGame
  /** The user chose it. */
  chosen?: true
  /** Others with a similar name. */
  others: NexusGame[]
}

export const NEXUS_LISTS = { trending: 'Trending', popular: 'Most liked', new: 'New', updated: 'Just updated' }
export type NexusList = keyof typeof NEXUS_LISTS
export interface NexusQuery {
  list: NexusList
  /** With words to search for, the most liked come first, whatever the list. */
  search: string
  page: number
}

export interface NexusMod {
  modId: number
  name: string
  author: string
  summary: string
  version: string
  downloads: number
  endorsements: number
  /** ISO 8601 */
  updatedAt: string
  category?: string
  pictureUrl?: string
  adult?: true
}
export interface NexusPage {
  mods: NexusMod[]
  total?: number
  next?: number
}

/** The words of an author, without any of the code around them. */
export interface TextBlock {
  kind: 'text' | 'title' | 'item'
  text: string
}

export type NexusCategory = 'main' | 'update' | 'optional' | 'old' | 'other' | 'archived'
export interface NexusFile {
  fileId: number
  name: string
  version: string
  category: NexusCategory
  bytes?: number
  /** ISO 8601 */
  at: string
  description: TextBlock[]
  changes: string[]
  /** What the app cannot open. */
  unsupported?: true
}
export interface NexusNeed {
  name: string
  notes?: string
  /** Missing for something that is not on Nexus Mods, or for another game there. */
  modId?: number
  elsewhere?: true
}
export interface NexusDetails extends NexusMod {
  largeUrl?: string
  createdAt: string
  description: TextBlock[]
  needs: NexusNeed[]
  /** Expansions of the game. */
  expansions: string[]
  files: NexusFile[]
  /** The newest version first. */
  changes: { version: string; lines: string[] }[]
  /** Everybody gets its files through the app, without a click on the site. */
  direct?: true
  /** The author took it down, or Nexus Mods did. */
  closed?: true
}

export type NexusStep =
  /** The user has to click on the site. */
  | 'site'
  | 'link' | 'loading' | 'checking' | 'ready' | 'failed'
export interface NexusDownload {
  id: string
  gameId: string
  modId: number
  fileId: number
  mod: string
  file: string
  version: string
  step: NexusStep
  done: number
  total?: number
  /** Bytes in a second. */
  speed?: number
  error?: string
  /** The mod in the app that this updates. */
  updates?: string
  /** Its checksum is the one that Nexus Mods has. */
  verified?: true
}

export interface NexusUpdate {
  fileId: number
  version: string
  /** The name of the file. */
  file: string
  at: string
  changes: string[]
}

/** A link from the browser that nobody asked for in the app. */
export interface NexusOffer {
  id: string
  mod: string
  file: string
  game: string
  /** The installed games that it can be for. */
  gameIds: string[]
}

export interface NexusLimit {
  left: number
  /** ISO 8601 */
  resetAt?: string
}

export interface NexusState {
  account: 'none' | 'free' | 'premium' | 'expired'
  /** Shows mods for adults too. */
  adult: boolean
  limits?: { hour?: NexusLimit; day?: NexusLimit }
  /** Who gets the links of the site. Missing where the app cannot do that. */
  links?: {
    /** This app does. */
    on: boolean
    /** The program that has them now, or that gets them back. */
    owner?: string
    /** The user chose a program in the settings of Windows, which counts more. */
    fixed?: true
  }
  downloads: NexusDownload[]
  /** By the id of the mod in the app. */
  updates: Record<string, NexusUpdate>
  /** When updates were looked for last, by game. */
  checked: Record<string, number>
  offer?: NexusOffer
  /** Why a link from the browser was not used. */
  note?: string
}

export type NexusChange =
  | { do: 'adult'; on: boolean }
  | { do: 'links'; on: boolean }
  /** Without a domain, the app finds the game itself again. */
  | { do: 'game'; gameId: string; game?: NexusGame }
  | { do: 'cancel'; id: string }
  /** The user got the file in the browser and does not need the link. Takes the answer to an offer, without a game to turn it down. */
  | { do: 'offer'; id: string; gameId?: string }
  | { do: 'link'; gameId: string; mod: string; to?: { modId: number; fileId: number } }

export type NexusLink =
  | { to: 'keys' }
  | { to: 'account' }
  | { to: 'home' }
  | { to: 'defaults' }
  | { to: 'game'; gameId: string }
  | { to: 'mod'; gameId: string; modId: number }
  | { to: 'file'; gameId: string; modId: number; fileId: number }

/** Where a mod that is in the app could come from. */
export interface NexusOrigin {
  modId: number
  mod: string
  /** The one with the same checksum, if there is one. */
  fileId?: number
  files: NexusFile[]
  sure: boolean
}
