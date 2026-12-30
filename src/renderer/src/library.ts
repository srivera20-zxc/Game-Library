import { asksForCatalogue, createMatcher, isCatalogueOnly, isExcluded, isGamePass, isInByHand, LIMITS, normalise, parseAutomatic, PLAYERS, sameName, startOfDay, wantsHdr, type Players, LENGTHS, VR } from '../../shared/collections'
import { isExtra, isSetAside } from '../../shared/extras'
import type { Collection, CollectionRule, Game, LibrarySnapshot, StoreId, UserDataChange, UserGameData, LengthChoice, VrChoice } from '../../shared/types'

export type UserData = Record<string, UserGameData>

export const FIXED_VIEWS = ['library', 'installed', 'favourites', 'recent', 'finished', 'gamepass', 'hidden', 'extras'] as const
export type FixedView = (typeof FIXED_VIEWS)[number]
export type View = { kind: FixedView } | { kind: 'collection'; name: string }

/** Names a view in the saved preferences. */
export const keyOf = (view: View): string => (view.kind === 'collection' ? `collection:${view.name}` : view.kind)

export const SORT_KEYS = ['name', 'added', 'playtime', 'lastPlayed', 'size'] as const
export type SortKey = (typeof SORT_KEYS)[number]
export interface Sort {
  key: SortKey
  descending: boolean
}

/** Playtime choices in minutes. Both ends are included. */
export const PLAYTIMES = {
  none: { label: 'Not played', min: 0, max: 0 },
  short: { label: 'Up to 2 hours', min: 0, max: 120 },
  medium: { label: '2 to 10 hours', min: 120, max: 600 },
  long: { label: '10 to 50 hours', min: 600, max: 3000 },
  huge: { label: '50 hours or more', min: 3000, max: undefined }
} as const

export interface Filters {
  search: string
  store: StoreId | 'any'
  install: 'any' | 'installed' | 'notInstalled'
  finished: 'any' | 'finished' | 'notFinished'
  playtime: keyof typeof PLAYTIMES | 'any'
  players: Players | 'any'
  indie: 'any' | 'indie' | 'notIndie'
  vr: VrChoice | 'any'
  length: LengthChoice | 'any'
  /** Whether Play turns on HDR first. Only for installed games, and never a rule, because a collection can turn HDR on. */
  hdr: 'any' | 'on' | 'off'
  genres: string[]
  /** Whether a game needs one of the genres, or every one. */
  genreMatch: 'any' | 'all'
}

export const NO_FILTERS: Filters = { search: '', store: 'any', install: 'any', finished: 'any', playtime: 'any', players: 'any', indie: 'any', vr: 'any', length: 'any', hdr: 'any', genres: [], genreMatch: 'any' }
/** What a view keeps. A search is for the moment. */
export type SavedFilters = Omit<Filters, 'search'>
export const RECENT_DAYS = 90

/** The direction people expect first: A to Z, but most played, latest and largest. */
export const naturalSort = (key: SortKey): Sort => ({ key, descending: key !== 'name' })

/** What each view would be as rules. My Library needs none, because collections leave out the catalogue too. */
const VIEW_RULES: Record<Exclude<FixedView, 'hidden' | 'extras'>, CollectionRule[]> = {
  library: [],
  installed: [{ field: 'installed', is: true }],
  favourites: [{ field: 'favourite', is: true }],
  recent: [{ field: 'lastPlayed', is: 'within', days: RECENT_DAYS }],
  finished: [{ field: 'finished', is: true }],
  gamepass: [{ field: 'gamePass', is: true }]
}

/** Drops filters that a view already decides, which have no control there and must not act on it. */
export function filtersFor(view: View, filters: Filters): Filters {
  switch (view.kind) {
    case 'gamepass':
      return { ...filters, store: 'any' }
    case 'installed':
      return { ...filters, install: 'any' }
    case 'finished':
      return { ...filters, finished: 'any' }
    default:
      return filters
  }
}

export function filterRules(filters: Filters): CollectionRule[] {
  const rules: CollectionRule[] = []
  if (filters.genreMatch === 'all') rules.push(...filters.genres.map((genre): CollectionRule => ({ field: 'genre', anyOf: [genre] })))
  else if (filters.genres.length > 0) rules.push({ field: 'genre', anyOf: filters.genres })
  if (filters.players !== 'any') rules.push({ field: 'players', is: filters.players })
  if (filters.indie !== 'any') rules.push({ field: 'indie', is: filters.indie === 'indie' })
  if (filters.vr !== 'any') rules.push({ field: 'vr', is: filters.vr })
  if (filters.length !== 'any') rules.push({ field: 'length', is: filters.length })
  if (normalise(filters.search)) rules.push({ field: 'title', contains: filters.search.trim().slice(0, LIMITS.title) })
  if (filters.store !== 'any') rules.push({ field: 'store', anyOf: [filters.store] })
  if (filters.install !== 'any') rules.push({ field: 'installed', is: filters.install === 'installed' })
  if (filters.finished !== 'any') rules.push({ field: 'finished', is: filters.finished === 'finished' })
  if (filters.playtime !== 'any') {
    const { min, max } = PLAYTIMES[filters.playtime]
    if (min > 0) rules.push({ field: 'playtime', is: 'atLeast', minutes: min })
    if (max !== undefined) rules.push({ field: 'playtime', is: 'atMost', minutes: max })
  }
  return rules
}

/**
 * Rules that hold the games shown now. undefined when rules cannot say it:
 * hidden games, tools and extras, the HDR filter, and a collection that is filled by hand or matches any of several rules.
 */
export function rulesForView(view: View, collections: Collection[], filters: Filters): Collection['automatic'] {
  if (view.kind === 'hidden' || view.kind === 'extras' || filters.hdr !== 'any') return undefined
  let base: CollectionRule[]
  let gamePass: boolean | undefined
  if (view.kind === 'collection') {
    const collection = collections.find(({ name }) => sameName(name, view.name))
    const automatic = collection?.automatic
    gamePass = collection?.gamePass
    if (!automatic || (automatic.match === 'any' && automatic.rules.length > 1)) return undefined
    base = automatic.rules
  } else {
    base = VIEW_RULES[view.kind]
  }
  const rules = [...base, ...filterRules(filtersFor(view, filters))]
  // Naming Xbox in a rule brings in the catalogue, which this view leaves out.
  if (!gamePass && rules.some(asksForCatalogue) && !base.some(asksForCatalogue) && filters.finished !== 'finished') rules.push({ field: 'installed', is: true })
  const seen = new Set<string>()
  const unique = rules.filter((rule) => !seen.has(JSON.stringify(rule)) && seen.add(JSON.stringify(rule)))
  return parseAutomatic({ match: 'all', rules: unique })
}

export function inView(game: Game, data: UserGameData | undefined, view: View, members: ReadonlySet<string> | undefined, now: number): boolean {
  if (view.kind === 'hidden') return data?.hidden === true
  if (data?.hidden) return false
  if (view.kind === 'extras' || isExtra(game, data)) return view.kind === 'extras' && isExtra(game, data)
  switch (view.kind) {
    case 'library':
      return !isCatalogueOnly(game)
    case 'installed':
      return game.installed
    case 'favourites':
      return data?.favourite === true
    case 'finished':
      return data?.finished === true
    case 'recent':
      return Date.parse(game.lastPlayedAt ?? '') >= startOfDay(now, RECENT_DAYS)
    case 'gamepass':
      return game.access === 'gamepass'
    case 'collection':
      return members?.has(game.id) ?? false
  }
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
export const compareNames = collator.compare

function sortValue(game: Game, key: Exclude<SortKey, 'name'>): number | undefined {
  if (key === 'playtime') return game.playtimeMinutes
  if (key === 'size') return game.sizeBytes
  const time = Date.parse((key === 'added' ? game.addedAt : game.lastPlayedAt) ?? '')
  return Number.isNaN(time) ? undefined : time
}

/** Unknown values go last in both directions. Ties fall back to the title. */
export function sortGames(games: Game[], sort: Sort): Game[] {
  const sign = sort.descending ? -1 : 1
  const byName = (a: Game, b: Game) => collator.compare(a.title, b.title) || collator.compare(a.id, b.id)
  const { key } = sort
  if (key === 'name') return [...games].sort((a, b) => sign * byName(a, b))
  const values = new Map(games.map((game) => [game, sortValue(game, key)]))
  return [...games].sort((a, b) => {
    const left = values.get(a)
    const right = values.get(b)
    if (left === right) return byName(a, b)
    if (left === undefined) return 1
    if (right === undefined) return -1
    return sign * (left - right)
  })
}

/** The installed games that start with HDR. */
export const gamesWithHdr = (games: Game[], collections: Collection[], userData: UserData, now: number): Set<string> =>
  new Set(games.filter((game) => game.installed && wantsHdr(game, collections, userData[game.id], now)).map(({ id }) => id))

export const isFiltering = (filters: Filters): boolean => filters.hdr !== 'any' || filterRules(filters).length > 0

/** Filters and collections use the same matcher, so a saved filter holds what the filter showed. `withHdr`: from gamesWithHdr. */
export function filterGames(games: Game[], userData: UserData, filters: Filters, now: number, withHdr: ReadonlySet<string> = new Set()): Game[] {
  const { hdr } = filters
  const left = hdr === 'any' ? games : games.filter(({ id, installed }) => installed && withHdr.has(id) === (hdr === 'on'))
  const rules = filterRules(filters)
  if (rules.length === 0) return left
  const matcher = createMatcher({ match: 'all', rules }, now)
  return left.filter((game) => matcher.matches(game, userData[game.id]))
}

export function gamesInView(games: Game[], userData: UserData, view: View, members: Map<string, Set<string>>, now: number): Game[] {
  const inCollection = view.kind === 'collection' ? members.get(view.name) : undefined
  return games.filter((game) => inView(game, userData[game.id], view, inCollection, now))
}

export type Counts = Record<FixedView, number>

export function countGames(games: Game[], userData: UserData, now: number): Counts {
  const counts = Object.fromEntries(FIXED_VIEWS.map((kind) => [kind, 0])) as Counts
  for (const game of games) {
    const data = userData[game.id]
    for (const kind of FIXED_VIEWS) if (inView(game, data, { kind }, undefined, now)) counts[kind]++
  }
  return counts
}

/** The filters shown as buttons, with every choice in view. */
export const CHIP_FILTERS = {
  players: PLAYERS,
  indie: ['indie', 'notIndie'],
  vr: VR,
  finished: ['notFinished', 'finished'],
  hdr: ['on', 'off'],
  playtime: Object.keys(PLAYTIMES) as (keyof typeof PLAYTIMES)[],
  length: LENGTHS
} as const
export type ChipKey = keyof typeof CHIP_FILTERS
/** Whether a game lacks the value, for the filters where it can be missing. */
const LACKS: { [K in ChipKey]?: (game: Game) => boolean } = {
  players: ({ modes }) => modes === undefined,
  indie: ({ indie }) => indie === undefined,
  vr: ({ vr }) => vr === undefined,
  playtime: ({ playtimeMinutes }) => playtimeMinutes === undefined,
  length: ({ length }) => length === undefined
}
/** Games per choice, and how many are left out of every choice because the value is unknown. */
export interface ChoiceCounts {
  choices: Record<string, number>
  unknown: number
}

/** For each filter, the games that the other filters leave. */
export function countChoices(games: Game[], userData: UserData, filters: Filters, now: number, withHdr?: ReadonlySet<string>): Record<ChipKey, ChoiceCounts> {
  const count = (key: ChipKey): ChoiceCounts => {
    const left = filterGames(games, userData, { ...filters, [key]: 'any' }, now, withHdr)
    const choices = CHIP_FILTERS[key].map((value) => [value, filterGames(left, userData, { ...NO_FILTERS, [key]: value }, now, withHdr).length])
    const lacks = LACKS[key]
    return { choices: Object.fromEntries(choices), unknown: lacks ? left.filter(lacks).length : 0 }
  }
  return Object.fromEntries((Object.keys(CHIP_FILTERS) as ChipKey[]).map((key) => [key, count(key)])) as Record<ChipKey, ChoiceCounts>
}

export interface GenreCount {
  name: string
  count: number
}

/** Stores also give Indie as a genre. The indie status covers it, so it is not offered twice. Saved rules for it still work. */
export const isGenre = (name: string): boolean => name.toLowerCase() !== 'indie'

export const hasGenre = ({ genres }: Game): boolean => genres?.some(isGenre) ?? false

/** Genres on these games, most common first. */
export function countGenres(games: Game[]): GenreCount[] {
  const byKey = new Map<string, GenreCount>()
  for (const { genres } of games) {
    for (const name of (genres ?? []).filter(isGenre)) {
      const known = byKey.get(name.toLowerCase())
      if (known) known.count++
      else byKey.set(name.toLowerCase(), { name, count: 1 })
    }
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || collator.compare(a.name, b.name))
}

export interface GenreChoices {
  options: GenreCount[]
  /** Games that the other filters leave, but that no genre shows. */
  unknown: number
}

/** With "any", the games that have each genre. With "all", those that would be left after ticking it too. */
export function countGenreChoices(games: Game[], userData: UserData, filters: Filters, now: number, withHdr?: ReadonlySet<string>): GenreChoices {
  const left = filterGames(games, userData, { ...filters, genres: [] }, now, withHdr)
  const options = countGenres(filters.genreMatch === 'all' ? filterGames(left, userData, { ...NO_FILTERS, genres: filters.genres, genreMatch: 'all' }, now) : left)
  return { options, unknown: left.filter((game) => !hasGenre(game)).length }
}

export type NameCheck = { ok: true; name: string } | { ok: false; error: string }

export function checkCollectionName(input: string, existing: string[], current?: string): NameCheck {
  const name = input.trim().replace(/\s+/g, ' ')
  if (!name) return { ok: false, error: 'Enter a name.' }
  if (name.length > LIMITS.name) return { ok: false, error: `Use ${LIMITS.name} characters or fewer.` }
  const taken = existing.some((other) => other !== current && sameName(other, name))
  return taken ? { ok: false, error: `“${name}” already exists.` } : { ok: true, name }
}

export interface Edit {
  /** Only the games that really change, so that undoing leaves the others as they were. */
  ids: string[]
  /** One step for the games that need the same change and the same undo. */
  steps: { ids: string[]; change: UserDataChange; undo: UserDataChange }[]
}

export type Flag = 'favourite' | 'hidden' | 'finished' | 'noFocus'

/** `plan` gives undefined for a game that is already as wanted. */
function planEach(userData: UserData, ids: string[], plan: (id: string) => [change: UserDataChange, undo: UserDataChange] | undefined): Edit {
  const steps = new Map<string, Edit['steps'][number]>()
  const changed: string[] = []
  for (const id of ids) {
    const planned = plan(id)
    if (!planned) continue
    changed.push(id)
    // Many changes make something a game again that was marked as not a game.
    const [change, undo] = userData[id]?.isGame === false ? [planned[0], { isGame: false, ...planned[1] }] : planned
    const key = JSON.stringify([change, undo])
    const step = steps.get(key)
    if (step) step.ids.push(id)
    else steps.set(key, { ids: [id], change, undo })
  }
  return { ids: changed, steps: [...steps.values()] }
}

export const planFlag = (userData: UserData, ids: string[], flag: Flag, on: boolean): Edit =>
  planEach(userData, ids, (id) => ((userData[id]?.[flag] === true) === on ? undefined : [{ [flag]: on }, { [flag]: !on }]))

/** Both answers are kept as the user's own, so no sync can change them. */
export const planIsGame = (byId: ReadonlyMap<string, Game>, userData: UserData, ids: string[], on: boolean): Edit =>
  planEach(userData, ids, (id) => {
    const game = byId.get(id)
    return !game || isExtra(game, userData[id]) !== on ? undefined : [{ isGame: on }, { isGame: userData[id]?.isGame ?? null }]
  })

/** Which way a change moves games between Tools and extras and the rest, for telling the user. Hidden games stay in Hidden. */
export function movesOf({ steps }: Edit, byId: ReadonlyMap<string, Game>, userData: UserData): { toGames: number; toExtras: number } {
  const moves = { toGames: 0, toExtras: 0 }
  for (const { ids, change } of steps) {
    const { favourite, finished, addToCollections = [], removeFromCollections = [] } = change
    for (const id of ids) {
      const [game, data = {}] = [byId.get(id), userData[id]]
      if (!game || data.hidden) continue
      const claimsGame = favourite || finished || addToCollections.length > 0
      const after: UserGameData = {
        favourite: favourite ?? data.favourite,
        finished: finished ?? data.finished,
        collections: [...(data.collections ?? []).filter((name) => !removeFromCollections.some((gone) => sameName(gone, name))), ...addToCollections],
        isGame: claimsGame && data.isGame === false ? undefined : data.isGame
      }
      const [was, is] = [isExtra(game, data), isExtra(game, after)]
      if (was !== is) moves[is ? 'toExtras' : 'toGames']++
    }
  }
  return moves
}

/** `fromCollections`: the games whose collections turn HDR on. A game that ends up the same as them follows them again. */
export const planHdr = (userData: UserData, ids: string[], fromCollections: ReadonlySet<string>, on: boolean): Edit =>
  planEach(userData, ids, (id) => {
    const before = userData[id]?.hdr
    const byDefault = fromCollections.has(id)
    return (before ?? byDefault) === on ? undefined : [{ hdr: on === byDefault ? null : on }, { hdr: before ?? null }]
  })

/** `usually`: whether a game has it without its own choice. A game that ends up the same as that follows it again. */
export const planAutomation = (userData: UserData, ids: string[], automation: string, usually: (id: string) => boolean, on: boolean): Edit =>
  planEach(userData, ids, (id) => {
    const before = userData[id]?.automations?.[automation]
    const byDefault = usually(id)
    return (before ?? byDefault) === on ? undefined : [{ automations: { [automation]: on === byDefault ? null : on } }, { automations: { [automation]: before ?? null } }]
  })

/**
 * Games that the rules would add are excluded when they are removed, because they would come straight back.
 * `byRules`: whether the rules match a game, leaving aside exclusions.
 */
export const planMembership = (userData: UserData, ids: string[], name: string, member: boolean, byRules: (id: string) => boolean): Edit =>
  planEach(userData, ids, (id) => {
    const [hand, excluded] = [isInByHand(name, userData[id]), isExcluded(name, userData[id])]
    const nextExcluded = member ? false : excluded || byRules(id)
    // Lifting the exclusion is enough when the rules then add the game.
    const nextHand = member && (hand || !(excluded && byRules(id)))
    // Adding it again is the way back for a game that was marked as not a game.
    if (member && hand && userData[id]?.isGame === false) return [{ addToCollections: [name] }, {}]
    if (hand === nextHand && excluded === nextExcluded) return undefined
    const step = (toHand: boolean, toExcluded: boolean): UserDataChange => ({
      ...(hand !== nextHand && { [toHand ? 'addToCollections' : 'removeFromCollections']: [name] }),
      ...(excluded !== nextExcluded && { [toExcluded ? 'excludeFrom' : 'includeIn']: [name] })
    })
    return [step(nextHand, nextExcluded), step(hand, excluded)]
  })

/** How one game relates to the rules of an automatic collection. */
export type Exception = 'in' | 'rules' | 'out'

/** Being added by hand wins, as in `collectionMembers`. */
export const exceptionOf = (name: string, data: UserGameData | undefined): Exception => (isInByHand(name, data) ? 'in' : isExcluded(name, data) ? 'out' : 'rules')

/** The games of an automatic collection that do not simply follow its rules, and those that the rules leave out. */
export interface NotInCollection {
  removed: Game[]
  leftOut: Game[]
  forced: Game[]
}

/** `members`: the ids of the games in the collection. */
export function notInCollection({ name, gamePass }: Pick<Collection, 'name' | 'gamePass'>, members: ReadonlySet<string>, games: Game[], userData: UserData): NotInCollection {
  const found: NotInCollection = { removed: [], leftOut: [], forced: [] }
  for (const game of games) {
    const data = userData[game.id]
    // Hidden games and tools are in no collection, whatever is chosen here.
    if (isSetAside(game, data) || (gamePass && !isGamePass(game))) continue
    const exception = exceptionOf(name, data)
    if (exception === 'in') found.forced.push(game)
    else if (exception === 'out') found.removed.push(game)
    // The catalogue has hundreds of games that nobody chose, so it would bury the rest.
    else if (!members.has(game.id) && (gamePass || !isCatalogueOnly(game))) found.leftOut.push(game)
  }
  for (const list of Object.values(found)) list.sort((a: Game, b: Game) => compareNames(a.title, b.title))
  return found
}

export const planExceptions = (userData: UserData, name: string, choices: ReadonlyMap<string, Exception>): Edit =>
  planEach(userData, [...choices.keys()], (id) => {
    const [was, is] = [exceptionOf(name, userData[id]), choices.get(id)!]
    const change = (from: Exception, to: Exception): UserDataChange => ({
      ...((from === 'in' || to === 'in') && { [to === 'in' ? 'addToCollections' : 'removeFromCollections']: [name] }),
      ...((from === 'out' || to === 'out') && { [to === 'out' ? 'excludeFrom' : 'includeIn']: [name] })
    })
    return was === is ? undefined : [change(was, is), change(is, was)]
  })

/** Adds to one collection and removes from the other as one change, with one undo. */
export function planMove(userData: UserData, ids: string[], from: { name: string; byRules: (id: string) => boolean }, to: { name: string; byRules: (id: string) => boolean }): Edit {
  if (sameName(from.name, to.name)) return { ids: [], steps: [] }
  return planEach(userData, ids, (id) => {
    const [added] = planMembership(userData, [id], to.name, true, to.byRules).steps
    const [removed] = planMembership(userData, [id], from.name, false, from.byRules).steps
    // The two never use the same field, because adding and removing are each other's opposite.
    return added || removed ? [{ ...added?.change, ...removed?.change }, { ...added?.undo, ...removed?.undo }] : undefined
  })
}

export interface Selection {
  ids: ReadonlySet<string>
  /** Where a Shift range starts, and what was selected before it. */
  anchor?: { id: string; before: ReadonlySet<string> }
}

/** Whether a key is the start of a word. Space opens or selects a game, and AltGr writes letters on some keyboards. */
export function startsSearch(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'getModifierState'>): boolean {
  if ((event.ctrlKey || event.altKey || event.metaKey) && !event.getModifierState('AltGraph')) return false
  return event.key === 'Dead' || (event.key !== ' ' && [...event.key].length === 1)
}

export const NOTHING_SELECTED: Selection = { ids: new Set() }

export function toggleGame({ ids }: Selection, id: string): Selection {
  const next = new Set(ids)
  if (!next.delete(id)) next.add(id)
  return { ids: next, anchor: { id, before: next } }
}

/** Repeating this with another end resizes the range instead of adding a second one. */
export function selectRange({ ids, anchor }: Selection, listed: string[], from: string, to: string): Selection {
  const start = anchor && listed.includes(anchor.id) ? anchor : { id: from, before: ids }
  const [first, last] = [listed.indexOf(start.id), listed.indexOf(to)].sort((a, b) => a - b) as [number, number]
  return { ids: new Set([...start.before, ...listed.slice(Math.max(0, first), last + 1)]), anchor: start }
}

/** Whether a game runs now. A tool that is always open, such as Wallpaper Engine, does not count. */
export const isGameOpen = ({ games, userData, running = [] }: Pick<LibrarySnapshot, 'games' | 'userData' | 'running'>): boolean =>
  running.length > 0 && games.some((game) => running.includes(game.id) && !isExtra(game, userData[game.id]))
