import type { GameMods, ModSet, OpenMods, OwnMod } from '../../shared/mods'
import { COLLECTION_SORTS, MOST_CHOSEN, NEXUS_SORTS, NO_FILTERS, type CollectionSort, type NexusFilters, type NexusSort, type NexusState } from '../../shared/nexus'
import type { Game } from '../../shared/types'
import { formatSize, listed, modCount, STORE_IDS } from './format'
import { compareNames } from './library'

/** What shows on the Mods page and in which order: the filters, their words, and how they are kept on this PC. */

export type ModLayout = 'grid' | 'list'

export const OWN_SORTS = { order: 'Order', name: 'Name', added: 'Added', size: 'Size', category: 'Category' }
export type OwnSort = keyof typeof OWN_SORTS
export const SOURCES = { nexus: 'Nexus Mods', file: 'Own file', workshop: 'Workshop', found: 'Found in the game' }
export type ModSource = keyof typeof SOURCES
export const TRAITS = { update: 'Has an update', conflict: 'Has conflicts', problem: 'Has a problem', noSet: 'In no set' }
export type Trait = keyof typeof TRAITS

export interface OwnFilters {
  search: string
  on: 'any' | 'on' | 'off'
  categories: string[]
  sources: ModSource[]
  /** All of these. */
  traits: Trait[]
}
export interface OwnView extends OwnFilters {
  sort: OwnSort
  /** The other way round. The order itself has only one. */
  turned: boolean
  grouped: boolean
}
export const NO_OWN_FILTERS: OwnFilters = { search: '', on: 'any', categories: [], sources: [], traits: [] }
export const FIRST_OWN: OwnView = { ...NO_OWN_FILTERS, sort: 'order', turned: false, grouped: false }

export interface NexusView extends NexusFilters {
  from: 'all' | 'saved' | 'recent' | 'collections'
  sort: NexusSort
  turned: boolean
  collectionSort: CollectionSort
}
export const FIRST_NEXUS: NexusView = { ...NO_FILTERS, from: 'all', sort: 'relevance', turned: false, collectionSort: 'likes' }

/** Mods without one, and Nexus Mods has none that is called this. */
export const NO_CATEGORY = 'No category'
export const categoryOf = (mod: OwnMod): string => mod.category ?? NO_CATEGORY

/** Pairs that are on and have a file that is not the same in both. Those that do not matter stay out of the way. */
export const conflictsOf = (mod: OwnMod): OwnMod['shares'] => (mod.on ? mod.shares.filter(({ on, files, same }) => on && files > same) : [])
export const hasProblem = (mod: OwnMod): boolean => mod.changed !== undefined || (mod.on && (mod.unused === true || mod.older !== undefined || (mod.needs?.some(({ state }) => state !== 'on') ?? false)))

/** `updates`: the ids of the mods that have one. */
export function listOwn(mods: OwnMod[], view: OwnView, updates: ReadonlySet<string>, sets: ModSet[]): OwnMod[] {
  const words = view.search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const inSets = new Set(sets.flatMap(({ mods: ids }) => ids))
  const has: Record<Trait, (mod: OwnMod) => boolean> = { update: ({ id }) => updates.has(id), conflict: (mod) => conflictsOf(mod).length > 0, problem: hasProblem, noSet: ({ id }) => !inSets.has(id) }
  const found = mods.filter((mod) => {
    const text = `${mod.name} ${mod.category ?? ''} ${mod.file}`.toLowerCase()
    return words.every((word) => text.includes(word)) && (view.on === 'any' || mod.on === (view.on === 'on')) && (view.categories.length === 0 || view.categories.includes(categoryOf(mod)))
      && (view.sources.length === 0 || view.sources.includes(mod.nexus ? 'nexus' : 'file')) && view.traits.every((trait) => has[trait](mod))
  })
  const by: Partial<Record<OwnSort, (a: OwnMod, b: OwnMod) => number>> = {
    name: (a, b) => compareNames(a.name, b.name), added: (a, b) => b.addedAt.localeCompare(a.addedAt), size: (a, b) => b.bytes - a.bytes,
    category: (a, b) => Number(a.category === undefined) - Number(b.category === undefined) || compareNames(categoryOf(a), categoryOf(b)) || compareNames(a.name, b.name)
  }
  const order = by[view.sort]
  return order ? found.sort((a, b) => (view.turned ? order(b, a) : order(a, b))) : found
}

/** Mods without a category come last. */
export function groupOwn(mods: OwnMod[]): { name: string; mods: OwnMod[] }[] {
  const groups = new Map<string, OwnMod[]>()
  for (const mod of mods) groups.set(categoryOf(mod), [...(groups.get(categoryOf(mod)) ?? []), mod])
  return [...groups].map(([name, list]) => ({ name, mods: list })).sort((a, b) => Number(a.name === NO_CATEGORY) - Number(b.name === NO_CATEGORY) || compareNames(a.name, b.name))
}

/** Moving a mod by hand makes sense only where the list is the order, with nothing left out. */
export const canOrder = (view: OwnView): boolean => view.sort === 'order' && !view.grouped && countOwn(view) === 0 && view.search.trim() === ''
export const countOwn = ({ on, categories, sources, traits }: OwnFilters): number => (on === 'any' ? 0 : 1) + categories.length + sources.length + traits.length

export interface Chip {
  text: string
  /** What the filters are without it. */
  rest: unknown
}
const without = <T>(list: T[], one: T): T[] => list.filter((other) => other !== one)
export const ownChips = (view: OwnView): (Chip & { rest: OwnView })[] => [
  ...(view.on === 'any' ? [] : [{ text: view.on === 'on' ? 'On' : 'Off', rest: { ...view, on: 'any' as const } }]),
  ...view.categories.map((one) => ({ text: one, rest: { ...view, categories: without(view.categories, one) } })),
  ...view.sources.map((one) => ({ text: SOURCES[one], rest: { ...view, sources: without(view.sources, one) } })),
  ...view.traits.map((one) => ({ text: TRAITS[one], rest: { ...view, traits: without(view.traits, one) } }))
]

const megabytes = (size: number): string => formatSize(size * 1024 ** 2)
const count = (n: number): string => n.toLocaleString('en')
export const periodText = (days: number): string => ({ 1: 'the last day', 7: 'the last week', 30: 'the last month', 90: 'the last 3 months', 365: 'the last year' })[days] ?? `the last ${days} days`
export const nexusChips = (view: NexusView): (Chip & { rest: NexusView })[] => {
  const { author, categories, tags, noTags, languages, period, size, downloads, likes, direct, hideMine } = view
  const drop = (key: 'period' | 'downloads' | 'likes' | 'direct' | 'hideMine'): NexusView => { const { [key]: _, ...rest } = view; return rest }
  return [
    ...categories.map((one) => ({ text: one, rest: { ...view, categories: without(categories, one) } })),
    ...tags.map((one) => ({ text: `Tag: ${one}`, rest: { ...view, tags: without(tags, one) } })),
    ...noTags.map((one) => ({ text: `Without: ${one}`, rest: { ...view, noTags: without(noTags, one) } })),
    ...(author ? [{ text: `By ${author}`, rest: { ...view, author: '' } }] : []),
    ...languages.map((one) => ({ text: one, rest: { ...view, languages: without(languages, one) } })),
    ...(period ? [{ text: `${period.of === 'added' ? 'New' : 'Updated'} in ${periodText(period.days)}`, rest: drop('period') }] : []),
    ...(size.min || size.max ? [{ text: size.min && size.max ? `${megabytes(size.min)} to ${megabytes(size.max)}` : size.min ? `${megabytes(size.min)} or more` : `Up to ${megabytes(size.max!)}`, rest: { ...view, size: {} } }] : []),
    ...(downloads ? [{ text: `${count(downloads)} downloads or more`, rest: drop('downloads') }] : []),
    ...(likes ? [{ text: `${count(likes)} likes or more`, rest: drop('likes') }] : []),
    ...(direct ? [{ text: 'No click on the site', rest: drop('direct') }] : []),
    ...(hideMine ? [{ text: 'Not in the app', rest: drop('hideMine') }] : [])
  ]
}
export const clearNexus = ({ search, from, sort, turned, collectionSort }: NexusView): NexusView => ({ ...NO_FILTERS, search, from, sort, turned, collectionSort })

/** With, then without, then neither. */
export function turnTag({ tags, noTags, ...view }: NexusView, tag: string): NexusView {
  if (tags.includes(tag)) return { ...view, tags: without(tags, tag), noTags: noTags.length < MOST_CHOSEN ? [...noTags, tag] : noTags }
  if (noTags.includes(tag)) return { ...view, tags, noTags: without(noTags, tag) }
  return { ...view, tags: tags.length < MOST_CHOSEN ? [...tags, tag] : tags, noTags }
}
export const toggle = <T>(list: T[], one: T): T[] => (list.includes(one) ? without(list, one) : [...list, one])

/** What the head of a game says about all of its mods. */
export function totalsOf({ own, keptBytes }: Pick<OpenMods, 'own' | 'keptBytes'>, updates: number): { mods: number; on: number; bytes: number; keptBytes: number; updates: number; problems: number } {
  return { mods: own.length, on: own.filter((mod) => mod.on).length, bytes: own.reduce((sum, { bytes }) => sum + bytes, 0), keptBytes, updates, problems: own.filter(hasProblem).length }
}

/** For a message or a forum. */
export function textList(title: string, mods: OwnMod[]): string {
  const line = ({ name, version, on, nexus }: OwnMod): string => `${name}${version ? ` ${version}` : ''}${on ? '' : ' (off)'}${nexus ? ` https://www.nexusmods.com/${nexus.domain}/mods/${nexus.modId}` : ''}`
  return [`${title}, ${modCount(mods.length)}`, ...mods.map((mod, i) => `${i + 1}. ${line(mod)}`)].join('\n')
}

export interface SetDifference {
  /** On in the first one only, and in the second one only. */
  first: string[]
  second: string[]
  both: string[]
  /** Mods of both that are not in the same order. */
  order: boolean
}
export function compareSets(a: ModSet, b: ModSet): SetDifference {
  const [inA, inB] = [new Set(a.mods), new Set(b.mods)]
  const both = a.mods.filter((id) => inB.has(id))
  return { first: a.mods.filter((id) => !inB.has(id)), second: b.mods.filter((id) => !inA.has(id)), both, order: both.join() !== b.mods.filter((id) => inA.has(id)).join() }
}

// All games

export const GAME_FILTERS = { mods: 'Has mods', updates: 'Has updates', problems: 'Has problems', can: 'Can have mods' }
export type GameFilter = keyof typeof GAME_FILTERS
export const GAME_SORTS = { name: 'Name', mods: 'Most mods', updates: 'Most updates', played: 'Last played' }
export type GameSort = keyof typeof GAME_SORTS
export interface GamesView {
  filters: GameFilter[]
  store: Game['store'] | 'any'
  sort: GameSort
}
export const FIRST_GAMES: GamesView = { filters: [], store: 'any', sort: 'name' }

export const allMods = (mods: GameMods | undefined): number => (mods ? mods.own + mods.workshop + mods.found : 0)
export function listGames(games: Game[], { filters, store, sort }: GamesView, mods: Record<string, GameMods>, behind: NexusState['behind']): Game[] {
  const has: Record<GameFilter, (id: string) => boolean> = {
    mods: (id) => allMods(mods[id]) > 0, updates: (id) => (behind[id] ?? 0) > 0, problems: (id) => (mods[id]?.problems ?? 0) > 0 || mods[id]?.stuck === true, can: (id) => mods[id] !== undefined && mods[id].block === undefined
  }
  const by: Record<GameSort, (a: Game, b: Game) => number> = {
    name: () => 0, mods: (a, b) => allMods(mods[b.id]) - allMods(mods[a.id]), updates: (a, b) => (behind[b.id] ?? 0) - (behind[a.id] ?? 0), played: (a, b) => (b.lastPlayedAt ?? '').localeCompare(a.lastPlayedAt ?? '')
  }
  return games.filter((game) => (store === 'any' || game.store === store) && filters.every((one) => has[one](game.id))).sort((a, b) => by[sort](a, b) || compareNames(a.title, b.title))
}

// Kept on this PC

export interface ModsPrefs {
  layout: ModLayout
  games: GamesView
  /** By the id of the game. Words to search for are not kept. */
  own: Record<string, OwnView>
  nexus: Record<string, NexusView>
}
export const FIRST_MODS: ModsPrefs = { layout: 'grid', games: FIRST_GAMES, own: {}, nexus: {} }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const oneOf = <T extends object>(of: T, value: unknown, usual: keyof T): keyof T => (typeof value === 'string' && Object.hasOwn(of, value) ? (value as keyof T) : usual)
const some = <T extends object>(of: T, value: unknown): (keyof T)[] => (Array.isArray(value) ? [...new Set(value.filter((one): one is keyof T => typeof one === 'string' && Object.hasOwn(of, one)))] : [])
const names = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((one): one is string => typeof one === 'string' && one !== '' && one.length <= 100))].slice(0, MOST_CHOSEN) : [])
const number = (value: unknown): number | undefined => (Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= 1e6 ? (value as number) : undefined)

function parseOwn(raw: unknown): OwnView {
  const { on, categories, sources, traits, sort, turned, grouped } = isRecord(raw) ? raw : {}
  return { search: '', on: on === 'on' || on === 'off' ? on : 'any', categories: names(categories), sources: some(SOURCES, sources), traits: some(TRAITS, traits), sort: oneOf(OWN_SORTS, sort, 'order'), turned: turned === true, grouped: grouped === true }
}
function parseNexus(raw: unknown): NexusView {
  const { from, sort, turned, collectionSort, author, categories, tags, noTags, languages, period, size, downloads, likes, direct, hideMine } = isRecord(raw) ? raw : {}
  const { of, days } = isRecord(period) ? period : {}
  const { min, max } = isRecord(size) ? size : {}
  const [least, most, enough, liked, since] = [number(min), number(max), number(downloads), number(likes), number(days)]
  return {
    search: '', author: typeof author === 'string' ? author.slice(0, 100) : '', categories: names(categories), tags: names(tags), noTags: names(noTags), languages: names(languages), size: { ...(least && { min: least }), ...(most && { max: most }) },
    ...((of === 'added' || of === 'updated') && since && since <= 10_000 && { period: { of, days: since } }), ...(enough && { downloads: enough }), ...(liked && { likes: liked }), ...(direct === true && { direct }), ...(hideMine === true && { hideMine }),
    from: from === 'saved' || from === 'recent' || from === 'collections' ? from : 'all', sort: oneOf(NEXUS_SORTS, sort, 'relevance'), turned: turned === true, collectionSort: oneOf(COLLECTION_SORTS, collectionSort, 'likes')
  }
}
const each = <T>(raw: unknown, read: (one: unknown) => T): Record<string, T> => Object.fromEntries(Object.entries(isRecord(raw) ? raw : {}).map(([id, one]) => [id, read(one)]))

export function parseMods(raw: unknown): ModsPrefs {
  const { layout, games, own, nexus } = isRecord(raw) ? raw : {}
  const { filters, store, sort } = isRecord(games) ? games : {}
  return {
    layout: layout === 'list' ? 'list' : 'grid', games: { filters: some(GAME_FILTERS, filters), store: STORE_IDS.find((one) => one === store) ?? 'any', sort: oneOf(GAME_SORTS, sort, 'name') },
    own: each(own, parseOwn), nexus: each(nexus, parseNexus)
  }
}

const KEY = 'game-library.mods'
export function loadMods(): ModsPrefs {
  try {
    return parseMods(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return FIRST_MODS
  }
}
export function saveMods(prefs: ModsPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs))
  } catch {
    // The page works without it.
  }
}

/** For example `Better Map, Clear Skies and 3 more`. */
export const fewNames = (all: string[], most = 3): string => (all.length <= most ? listed(all, 'and') : `${all.slice(0, most).join(', ')} and ${all.length - most} more`)
