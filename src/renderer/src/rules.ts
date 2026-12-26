/** Rules in words, and ready-made ones. */
import { CAN_BE_UNKNOWN, checkRules, createMatcher, isCatalogueOnly, isNeverPlayed, LIMITS, sameName, type Automatic, type RuleField, type ScopedRules, LENGTHS, VR } from '../../shared/collections'
import { isSetAside } from '../../shared/extras'
import type { CollectionRule, Game, UserGameData } from '../../shared/types'
import { capitalise, formatDay, formatLastPlayed, formatLength, formatModes, formatPlaytime, formatSize, storeLabel, LENGTHS_TEXT, listed, PLAYERS_TEXT, STORES, VR_TEXT } from './format'
import { countGenres, type UserData } from './library'

const GB = 1024 ** 3

const either = (items: string[]): string => listed(items, 'or')

/** Keeps abbreviations such as VR. */
const lower = (text: string): string => (/^[A-Z]{2}/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1))

function formatDays(days: number): string {
  if (days === 1) return 'day'
  if (days % 30 !== 0) return `${days} days`
  return days === 30 ? 'month' : `${days / 30} months`
}

export const describeRule = (rule: CollectionRule): string => `${describeCondition(rule)}${rule.orUnknown ? ', or not known' : ''}`

function describeCondition(rule: CollectionRule): string {
  switch (rule.field) {
    case 'installed':
      return rule.is ? 'Installed' : 'Not installed'
    case 'finished':
      return rule.is ? 'Finished' : 'Not finished'
    case 'favourite':
      return rule.is ? 'Favourite' : 'Not a favourite'
    case 'gamePass':
      return rule.is ? 'In Game Pass' : 'Not in Game Pass'
    case 'players':
      return PLAYERS_TEXT[rule.is]
    case 'indie':
      return rule.is ? 'Indie' : 'Not indie'
    case 'vr':
      return VR_TEXT[rule.is]
    case 'length':
      return `Length ${lower(LENGTHS_TEXT[rule.is])}`
    case 'store':
      return `Store is ${either(rule.anyOf.map((store) => STORES[store].name))}`
    case 'genre':
      return `Genre is ${either(rule.anyOf)}`
    case 'title':
      return `Title contains “${rule.contains}”`
    case 'playtime':
      if (rule.minutes === 0) return rule.is === 'atMost' ? 'Not played' : 'Any playtime'
      return `Played ${rule.is === 'atLeast' ? 'at least' : 'at most'} ${formatPlaytime(rule.minutes)}`
    case 'size':
      return `Takes up ${rule.is === 'atLeast' ? 'at least' : 'at most'} ${formatSize(rule.bytes)}`
    case 'lastPlayed':
      return `${rule.is === 'within' ? 'Played' : 'Not played'} in the last ${formatDays(rule.days)}`
    case 'added':
      return `${rule.is === 'within' ? 'Added' : 'Not added'} in the last ${formatDays(rule.days)}`
  }
}

/** What a rule about this field looks at, for one game whose value is known. */
export function describeValue(field: RuleField, game: Game, data: UserGameData | undefined, now: number): string {
  switch (field) {
    case 'installed':
      return game.installed ? 'Installed' : 'Not installed'
    case 'finished':
      return data?.finished ? 'Marked as finished' : 'Not marked as finished'
    case 'favourite':
      return data?.favourite ? 'A favourite' : 'Not a favourite'
    case 'gamePass':
      return game.access === 'gamepass' ? 'In Game Pass' : 'Not in Game Pass'
    case 'players':
      return formatModes(game.modes ?? [])
    case 'indie':
      return game.indie ? 'Indie' : 'Not indie'
    case 'vr':
      return { none: 'No VR', supported: 'VR is optional', only: 'Needs a VR headset' }[game.vr ?? 'none']
    case 'length':
      return game.length ? formatLength({ ...game.length, low: game.length.middle, high: game.length.middle }) : 'Not known'
    case 'store':
      return storeLabel(game)
    case 'genre':
      return (game.genres ?? []).join(', ')
    case 'title':
      return game.title
    case 'playtime':
      return formatPlaytime(game.playtimeMinutes)
    case 'size':
      return game.installed ? formatSize(game.sizeBytes) : 'Not installed'
    case 'lastPlayed':
      return formatLastPlayed(game, now)
    case 'added':
      return formatDay(game.addedAt, now)
  }
}

/** The rules that keep a game out. None when the rules match. `known`: whether the game has a value for it. */
export function rulesAgainst(automatic: Automatic, game: Game, data: UserGameData | undefined, now: number): { rule: CollectionRule; known: boolean }[] {
  const checked = checkRules(automatic, game, data, now)
  if (automatic.match === 'any' && checked.some(({ result }) => result === true)) return []
  return checked.filter(({ result }) => result !== true).map(({ rule, result }) => ({ rule, known: result === false }))
}

export const describeRules = ({ match, rules }: Automatic): string => rules.map(describeRule).join(match === 'all' ? ' · ' : ' or ')

/** Adds a number when the name is taken. */
export function freeName(name: string, taken: string[]): string {
  const isFree = (candidate: string) => !taken.some((other) => sameName(other, candidate))
  const base = name.slice(0, LIMITS.name - 4).trim()
  if (isFree(base)) return base
  let n = 2
  while (!isFree(`${base} ${n}`)) n++
  return `${base} ${n}`
}

/** `start`: a name to continue, instead of beginning with the first rule. */
export function suggestName({ rules }: Automatic, taken: string[], start?: string): string {
  const words = rules.map((rule, i) => {
    switch (rule.field) {
      case 'genre':
        return either(rule.anyOf)
      case 'title':
        return rule.contains
      case 'store':
        return either(rule.anyOf.map((store) => STORES[store].name))
      default: {
        const words = describeCondition(rule)
        return i === 0 && !start ? words : lower(words)
      }
    }
  })
  return freeName([...(start ? [start] : []), ...words].join(', ').replace(/^./u, capitalise), taken)
}

export interface StartingPoint {
  name: string
  automatic: Automatic
  count: number
}

const all = (...rules: CollectionRule[]): Automatic => ({ match: 'all', rules })

const NOT_FINISHED: CollectionRule = { field: 'finished', is: false }

/** Each needs data that not every store gives. It is offered when some game `works` with it, or else when it holds games now. */
const STARTING_POINTS: { name: string; automatic: Automatic; works?: (game: Game) => boolean }[] = [
  { name: 'Single-player backlog', automatic: all({ field: 'players', is: 'single' }, NOT_FINISHED) },
  { name: 'Indie backlog', automatic: all({ field: 'indie', is: true }, NOT_FINISHED) },
  { name: 'Big games to play', automatic: all({ field: 'indie', is: false }, NOT_FINISHED) },
  { name: 'VR games', automatic: all({ field: 'vr', is: 'vr' }) },
  { name: 'Installed and not finished', automatic: all({ field: 'installed', is: true }, NOT_FINISHED) },
  { name: 'Not started', automatic: all({ field: 'playtime', is: 'atMost', minutes: 0 }, NOT_FINISHED), works: (game) => game.playtimeMinutes !== undefined },
  { name: 'Short on space', automatic: all({ field: 'size', is: 'atLeast', bytes: 20 * GB }, { field: 'lastPlayed', is: 'notWithin', days: 90 }), works: (game) => game.installed && game.sizeBytes !== undefined && game.lastPlayedAt !== undefined },
  { name: 'Installed but not played recently', automatic: all({ field: 'installed', is: true }, { field: 'lastPlayed', is: 'notWithin', days: 90 }), works: (game) => game.installed && (game.lastPlayedAt !== undefined || game.neverPlayed === true) },
  { name: 'Finished', automatic: all({ field: 'finished', is: true }), works: () => true },
  { name: 'Game Pass on this PC', automatic: all({ field: 'gamePass', is: true }, { field: 'installed', is: true }), works: (game) => game.access === 'gamepass' },
  { name: 'Recently added', automatic: all({ field: 'added', is: 'within', days: 30 }), works: (game) => game.addedAt !== undefined }
]

/** `gamePass`: as in ScopedRules. */
export function startingPoints(games: Game[], userData: UserData, now: number, gamePass = false): { ready: StartingPoint[]; genres: StartingPoint[] } {
  const count = (automatic: Automatic) => {
    const matcher = createMatcher({ ...automatic, gamePass }, now)
    return games.filter((game) => matcher.check(game, userData[game.id]) === 'in').length
  }
  const ready = STARTING_POINTS.map(({ works, ...point }) => ({ ...point, works, count: count(point.automatic) }))
    .filter(({ works, count }) => (works ? games.some(works) : count > 0))
    .map(({ name, automatic, count }) => ({ name, automatic, count }))
  const genres = countGenres(games.filter((game) => (gamePass || !isCatalogueOnly(game)) && !isSetAside(game, userData[game.id])))
    .slice(0, 12)
    .map(({ name, count }) => ({ name, automatic: all({ field: 'genre', anyOf: [name] }), count }))
  return { ready, genres }
}

const NARROWING: CollectionRule[] = [
  { field: 'indie', is: true },
  { field: 'indie', is: false },
  { field: 'players', is: 'single' },
  { field: 'players', is: 'singleOnly' },
  { field: 'players', is: 'coop' },
  { field: 'vr', is: 'vr' },
  { field: 'vr', is: 'none' },
  { field: 'installed', is: true },
  NOT_FINISHED,
  { field: 'playtime', is: 'atMost', minutes: 120 }
]

export interface Narrowing {
  rule: CollectionRule
  isOn: boolean
  /** Games that would be left, or that are there now when it is on. */
  count: number
}

/** Whether both ask for the same, whatever they do with unknown values. */
export const sameRule = (a: CollectionRule, b: CollectionRule): boolean => JSON.stringify({ ...a, orUnknown: undefined }) === JSON.stringify({ ...b, orUnknown: undefined })

/** Rules to add with one click. Those that would leave no games, or change nothing, are left out. */
export function narrowings(rules: CollectionRule[], games: Game[], userData: UserData, now: number, gamePass = false): Narrowing[] {
  const gamesFor = (tried: CollectionRule[]) => previewRules({ ...all(...tried), gamePass }, games, userData, now).games
  const current = gamesFor(rules)
  // A genre that is on stays in the list, even when it is no longer among the most common.
  const genres = countGenres(current).slice(0, 5).map(({ name }): CollectionRule => ({ field: 'genre', anyOf: [name] }))
  const chosen = rules.filter((rule) => rule.field === 'genre' && !genres.some((genre) => sameRule(genre, rule)))
  return [...NARROWING, ...chosen, ...genres].flatMap((rule): Narrowing[] => {
    if (rules.some((other) => sameRule(other, rule))) return [{ rule, isOn: true, count: current.length }]
    const count = gamesFor([...rules, rule]).length
    return count > 0 && count < current.length ? [{ rule, isOn: false, count }] : []
  })
}

/* The rule builder. */

type Unit = [label: string, size: number]
type Input = { kind: 'genres' } | { kind: 'stores' } | { kind: 'text' } | { kind: 'amount'; units: Unit[] }
interface FieldInfo {
  label: string
  /** Condition value and its wording. */
  conditions: [value: string, label: string][]
  input?: Input
  /** NaN and empty lists mark what is still to be filled in. */
  start: CollectionRule
}

const YES_NO: FieldInfo['conditions'] = [['true', 'is yes'], ['false', 'is no']]
const PLAYERS_CONDITIONS: FieldInfo['conditions'] = [
  ['single', 'includes single-player'],
  ['singleOnly', 'is single-player only, no multiplayer'],
  ['multiplayer', 'includes multiplayer'],
  ['coop', 'includes co-op'],
  ['couch', 'includes couch play, on one screen']
]
const IS: FieldInfo['conditions'] = [['', 'is any of']]
const LIMIT: FieldInfo['conditions'] = [['atLeast', 'is at least'], ['atMost', 'is at most']]
const PERIOD: FieldInfo['conditions'] = [['within', 'is in the last'], ['notWithin', 'is not in the last']]
const DAYS: Input = { kind: 'amount', units: [['days', 1], ['months', 30]] }

export const RULE_FIELDS: Record<RuleField, FieldInfo> = {
  genre: { label: 'Genre', conditions: IS, input: { kind: 'genres' }, start: { field: 'genre', anyOf: [] } },
  players: { label: 'Players', conditions: PLAYERS_CONDITIONS, start: { field: 'players', is: 'single' } },
  indie: { label: 'Indie', conditions: YES_NO, start: { field: 'indie', is: true } },
  vr: { label: 'VR', conditions: [['vr', 'can be played in VR'], ['only', 'is VR only'], ['none', 'has no VR']], start: { field: 'vr', is: 'vr' } },
  length: { label: 'Length', conditions: LENGTHS.map((choice) => [choice, `is ${lower(LENGTHS_TEXT[choice])}`]), start: { field: 'length', is: 'short' } },
  installed: { label: 'Installed', conditions: YES_NO, start: { field: 'installed', is: true } },
  finished: { label: 'Finished', conditions: YES_NO, start: { field: 'finished', is: false } },
  playtime: { label: 'Playtime', conditions: LIMIT, input: { kind: 'amount', units: [['hours', 60]] }, start: { field: 'playtime', is: 'atMost', minutes: 120 } },
  lastPlayed: { label: 'Last played', conditions: PERIOD, input: DAYS, start: { field: 'lastPlayed', is: 'within', days: 90 } },
  size: { label: 'Size on this PC', conditions: LIMIT, input: { kind: 'amount', units: [['GB', GB]] }, start: { field: 'size', is: 'atLeast', bytes: 20 * GB } },
  store: { label: 'Store', conditions: IS, input: { kind: 'stores' }, start: { field: 'store', anyOf: [] } },
  gamePass: { label: 'In Game Pass', conditions: YES_NO, start: { field: 'gamePass', is: true } },
  favourite: { label: 'Favourite', conditions: YES_NO, start: { field: 'favourite', is: true } },
  added: { label: 'Added to library', conditions: PERIOD, input: DAYS, start: { field: 'added', is: 'within', days: 30 } },
  title: { label: 'Title', conditions: [['', 'contains']], input: { kind: 'text' }, start: { field: 'title', contains: '' } }
}

export const conditionOf = (rule: CollectionRule): string => ('is' in rule ? String(rule.is) : '')

/** `value` comes from the conditions listed for the rule's own field. */
export const withCondition = (rule: CollectionRule, value: string): CollectionRule =>
  ({ ...rule, is: value === 'true' ? true : value === 'false' ? false : value }) as CollectionRule

/** Whether games without the value count as a match. */
export function withUnknown(rule: CollectionRule, on: boolean): CollectionRule {
  const { orUnknown: _, ...condition } = rule
  return on ? { ...condition, orUnknown: true } : condition
}

export type AmountRule = Extract<CollectionRule, { field: 'playtime' | 'size' | 'lastPlayed' | 'added' }>

export function amountOf(rule: AmountRule): number {
  return rule.field === 'playtime' ? rule.minutes : rule.field === 'size' ? rule.bytes : rule.days
}

export function withAmount(rule: AmountRule, amount: number): CollectionRule {
  const whole = Math.round(amount)
  if (rule.field === 'playtime') return { ...rule, minutes: whole }
  if (rule.field === 'size') return { ...rule, bytes: whole }
  return { ...rule, days: whole }
}

export interface Preview {
  games: Game[]
  /** Left out because this value is unknown. A game that misses several counts for each. */
  unknown: { field: RuleField; count: number }[]
  /** Would match, but are only in the Game Pass catalogue. */
  catalogue: number
}

export function previewRules(automatic: ScopedRules, games: Game[], userData: UserData, now: number): Preview {
  const matcher = createMatcher(automatic, now)
  const found: Game[] = []
  const missing = new Map<RuleField, number>()
  let catalogue = 0
  for (const game of games) {
    const data = userData[game.id]
    const outcome = matcher.check(game, data)
    if (outcome === 'in') found.push(game)
    else if (outcome === 'unknown') for (const field of matcher.missing(game, data)) missing.set(field, (missing.get(field) ?? 0) + 1)
    else if (isCatalogueOnly(game) && !isSetAside(game, data) && matcher.matches(game, data)) catalogue++
  }
  return { games: found, unknown: CAN_BE_UNKNOWN.flatMap((field) => (missing.has(field) ? [{ field, count: missing.get(field)! }] : [])), catalogue }
}
