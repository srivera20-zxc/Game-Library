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

export const NEXUS_SORTS = { relevance: 'Best match', trending: 'Trending', likes: 'Most liked', downloads: 'Most downloaded', added: 'Newest', updated: 'Just updated', name: 'Name', size: 'Size', random: 'Surprise me' }
export type NexusSort = keyof typeof NEXUS_SORTS
/** The other way round makes sense for these. */
export const TURNABLE: readonly NexusSort[] = ['likes', 'downloads', 'added', 'updated', 'name', 'size']
export interface NexusFilters {
  search: string
  author: string
  /** One of these. */
  categories: string[]
  /** All of these, and none of the others. */
  tags: string[]
  noTags: string[]
  /** One of these. */
  languages: string[]
  period?: { of: 'updated' | 'added'; days: number }
  /** In megabytes. */
  size: { min?: number; max?: number }
  downloads?: number
  likes?: number
  /** Only those that everybody gets through the app without a click on the site. */
  direct?: true
  hideMine?: true
}
export interface NexusQuery extends NexusFilters {
  /** All mods of the game, or those that the user saved or looked at. */
  from: 'all' | 'saved' | 'recent'
  sort: NexusSort
  /** The other way round. */
  turned?: true
  /** Gives the same mods in the same order again, for `random`. */
  seed?: number
  page: number
}
export const NO_FILTERS: NexusFilters = { search: '', author: '', categories: [], tags: [], noTags: [], languages: [], size: {} }
export const MOST_CHOSEN = 30
export const PERIODS = [1, 7, 30, 90, 365] as const
export const SIZES = [1, 10, 100, 500, 1000, 5000] as const
export const AT_LEAST = [100, 1000, 10_000, 100_000, 1_000_000] as const

/** What the mods of a game can be filtered by, and how many there are of each. */
export interface NexusFacets {
  categories: { name: string; count: number }[]
  tags: { name: string; count: number }[]
  languages: { name: string; count: number }[]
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
  tags?: string[]
  bytes?: number
  /** Who put it there, if that is not the author. */
  uploader?: string
  /** ISO 8601 */
  createdAt?: string
}
export interface NexusPage {
  mods: NexusMod[]
  total?: number
  next?: number
  /** Only with the first page. */
  facets?: NexusFacets
}

export const COLLECTION_SORTS = { likes: 'Most liked', downloads: 'Most downloaded', rating: 'Best rated', updated: 'Just updated', added: 'Newest' }
export type CollectionSort = keyof typeof COLLECTION_SORTS
export interface CollectionQuery {
  search: string
  sort: CollectionSort
  page: number
}
/** Mods that somebody put together. */
export interface NexusCollection {
  slug: string
  name: string
  author: string
  summary: string
  endorsements: number
  downloads: number
  /** Out of 100, and from how many people. */
  rating?: { value: number; count: number }
  updatedAt: string
  category?: string
  pictureUrl?: string
  mods: number
  bytes?: number
  adult?: true
}
export interface NexusCollections {
  collections: NexusCollection[]
  total?: number
  next?: number
}
export interface CollectionMod {
  modId: number
  fileId: number
  name: string
  file: string
  version: string
  author: string
  bytes?: number
  category?: string
  pictureUrl?: string
  optional?: true
  /** Missing where the author took it down. */
  gone?: true
  /** The app has this mod. `file`: also the same file. */
  have?: 'mod' | 'file'
}
export interface CollectionDetails {
  revision: number
  /** What the author says about putting it in. */
  words: string
  gameVersions: string[]
  mods: CollectionMod[]
  /** Not on Nexus Mods, so the app cannot get them. */
  elsewhere: { name: string; optional?: true }[]
  bytes?: number
}

/** Mods that the app gets one after another. */
export interface NexusQueued {
  id: string
  gameId: string
  modId: number
  fileId?: number
  name: string
  updates?: string
  /** Why it did not start. `choose`: it has more than one main file. */
  problem?: string
  choose?: true
}
export interface QueueItem {
  modId: number
  fileId?: number
  name: string
  updates?: string
}
export const MOST_QUEUED = 1000
export const NEXUS_EVERY = { day: 'Every day', week: 'Every week', never: 'Only when I ask' }
export type NexusEvery = keyof typeof NEXUS_EVERY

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
  queue: NexusQueued[]
  /** Why the next one does not start. */
  paused?: string
  /** How often the app looks for newer versions by itself. */
  every: NexusEvery
  /** Saved for later, by game. */
  saved: Record<string, number[]>
  /** By the id of the mod in the app. */
  updates: Record<string, NexusUpdate>
  /** How many mods have one, by game. */
  behind: Record<string, number>
  /** When updates were looked for last, by game. */
  checked: Record<string, number>
  offer?: NexusOffer
  /** Why a link from the browser was not used. */
  note?: string
}

export type NexusChange =
  | { do: 'adult'; on: boolean }
  | { do: 'links'; on: boolean }
  | { do: 'every'; every: NexusEvery }
  /** Saves a mod for later that a list or a page has shown. */
  | { do: 'save'; gameId: string; modId: number; on: boolean }
  | { do: 'forgetRecent'; gameId: string }
  | { do: 'queue'; gameId: string; items: QueueItem[] }
  /** Without an id, everything that waits for this game. */
  | { do: 'unqueue'; gameId: string; id?: string }
  /** Tries again. */
  | { do: 'goOn'; id?: string }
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
  | { to: 'collection'; gameId: string; slug: string }
  | { to: 'file'; gameId: string; modId: number; fileId: number }

export const isSlug = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]{3,20}$/i.test(value)

/** Where a mod that is in the app could come from. */
export interface NexusOrigin {
  modId: number
  mod: string
  /** The one with the same checksum, if there is one. */
  fileId?: number
  files: NexusFile[]
  sure: boolean
}
