import { isSetAside } from './extras'
import type { Collection, CollectionRule, Game, PlayMode, StoreId, UserGameData, LengthChoice, VrChoice } from './types'

export type Automatic = NonNullable<Collection['automatic']>
/** Rules, and where they look. `gamePass`: in the Game Pass catalogue only, but in all of it. */
export type ScopedRules = Automatic & Pick<Collection, 'gamePass'>
export type RuleField = CollectionRule['field']

export const LIMITS = { automations: 50, rules: 20, name: 60, title: 100, genres: 50, minutes: 10_000_000, bytes: 2 ** 50, days: 36_500 }

export const PLAY_MODES = ['single', 'multiplayer', 'coop', 'couch'] as const satisfies PlayMode[]
export const PLAYERS = ['single', 'singleOnly', 'multiplayer', 'coop', 'couch'] as const satisfies (PlayMode | 'singleOnly')[]
export type Players = (typeof PLAYERS)[number]

export const VR = ['vr', 'only', 'none'] as const satisfies VrChoice[]

export const LENGTHS = ['short', 'medium', 'long', 'huge'] as const satisfies LengthChoice[]

/** Every known length fits exactly one choice, so the choices and the unknown ones add up. */
function lengthChoice({ length }: Game): LengthChoice | undefined {
  if (!length) return undefined
  const hours = length.middle / 60
  return hours <= 5 ? 'short' : hours <= 15 ? 'medium' : hours < 40 ? 'long' : 'huge'
}

const STORE_IDS: readonly StoreId[] = ['steam', 'epic', 'xbox', 'gog', 'ubisoft', 'ea', 'battlenet', 'other', 'emulator']

/** Lower case, without accents or punctuation, so "baldurs" finds "Baldur's", and "stalker" finds "S.T.A.L.K.E.R.". */
export function normalise(text: string): string {
  return text
    // Before the next step, which would turn ™ into the letters TM.
    .replace(/[™®©]/g, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’`]/g, '')
    .toLowerCase()
    .replace(/(?<![\p{L}\p{N}])\p{L}(?:\.\p{L})+(?![\p{L}\p{N}])/gu, (letters) => letters.replaceAll('.', ''))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

const titles = new WeakMap<Game, string>()

/** Every title rule and every key typed in the search box needs this, so each game is worked out once. */
function searchTitle(game: Game): string {
  let title = titles.get(game)
  if (title === undefined) titles.set(game, (title = normalise(game.title)))
  return title
}

/** Collections and genres are the same when only their case differs. */
export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export const isGamePass = (game: Game): boolean => game.access === 'gamepass'

export const rulesOf = ({ automatic, gamePass }: Collection): ScopedRules | undefined => automatic && { ...automatic, ...(gamePass && { gamePass }) }

/** In the Game Pass catalogue, but not on this PC. */
export const isCatalogueOnly = (game: Game): boolean => game.access === 'gamepass' && !game.installed

/** A known answer, unlike a missing date. The file on this PC does not count when the store has seen play elsewhere. */
export const isNeverPlayed = ({ lastPlayedAt, playtimeMinutes, neverPlayed }: Pick<Game, 'lastPlayedAt' | 'playtimeMinutes' | 'neverPlayed'>): boolean =>
  !lastPlayedAt && (playtimeMinutes === 0 || (playtimeMinutes === undefined && neverPlayed === true))

/** Counts whole days by the calendar, the way dates are shown, so results change only at midnight. */
export function startOfDay(time: number, daysEarlier = 0): number {
  const day = new Date(time)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysEarlier).getTime()
}

/** The fields that can miss a value, in the order they are explained. */
export const CAN_BE_UNKNOWN: readonly RuleField[] = ['players', 'indie', 'vr', 'length', 'playtime', 'genre', 'lastPlayed', 'size', 'added']

/** undefined means the value is unknown, which counts as a match only when the rule says so. */
type Test = (game: Game, data: UserGameData | undefined) => boolean | undefined

function compare(value: number | undefined, is: 'atLeast' | 'atMost', limit: number): boolean | undefined {
  if (value === undefined) return undefined
  return is === 'atLeast' ? value >= limit : value <= limit
}

function since(date: string | undefined, is: 'within' | 'notWithin', first: number): boolean | undefined {
  const time = Date.parse(date ?? '')
  return Number.isNaN(time) ? undefined : time >= first === (is === 'within')
}

function compile(rule: CollectionRule, now: number): Test {
  const test = compileCondition(rule, now)
  return rule.orUnknown ? (game, data) => test(game, data) ?? true : test
}

function compileCondition(rule: CollectionRule, now: number): Test {
  switch (rule.field) {
    case 'installed':
      return (game) => game.installed === rule.is
    case 'gamePass':
      return (game) => (game.access === 'gamepass') === rule.is
    case 'finished':
    case 'favourite': {
      const { field, is } = rule
      return (_game, data) => (data?.[field] === true) === is
    }
    case 'indie':
      return ({ indie }) => (indie === undefined ? undefined : indie === rule.is)
    case 'players': {
      const { is } = rule
      return ({ modes }) => modes && (is === 'singleOnly' ? modes.every((mode) => mode === 'single') : modes.includes(is))
    }
    case 'vr':
      return ({ vr }) => vr && (rule.is === 'vr' ? vr !== 'none' : vr === rule.is)
    case 'length':
      return (game) => {
        const choice = lengthChoice(game)
        return choice && choice === rule.is
      }
    case 'store':
      return (game) => rule.anyOf.includes(game.store)
    case 'genre': {
      const wanted = new Set(rule.anyOf.map((genre) => genre.toLowerCase()))
      return ({ genres }) => (genres?.length ? genres.some((genre) => wanted.has(genre.toLowerCase())) : undefined)
    }
    case 'title': {
      const words = normalise(rule.contains).split(' ').filter(Boolean)
      return (game) => {
        const title = searchTitle(game)
        return words.length > 0 && words.every((word) => title.includes(word))
      }
    }
    case 'playtime':
      return (game) => compare(game.playtimeMinutes, rule.is, rule.minutes)
    case 'size':
      // Only a game on this PC takes up space, so for the others there is nothing missing.
      return (game) => (game.installed ? compare(game.sizeBytes, rule.is, rule.bytes) : false)
    case 'added': {
      const first = startOfDay(now, rule.days)
      return (game) => since(game.addedAt, rule.is, first)
    }
    case 'lastPlayed': {
      const first = startOfDay(now, rule.days)
      return (game) => {
        if (isNeverPlayed(game)) return rule.is === 'notWithin'
        return since(game.lastPlayedAt, rule.is, first)
      }
    }
  }
}

/** Rules that reach into the Game Pass catalogue. Without one, it would flood every collection. */
export function asksForCatalogue(rule: CollectionRule): boolean {
  switch (rule.field) {
    case 'gamePass':
    case 'finished':
    case 'favourite':
      return rule.is
    case 'store':
      return rule.anyOf.includes('xbox')
    default:
      return false
  }
}

export type Outcome = 'in' | 'out' | 'unknown'

export interface Matcher {
  /** `unknown`: only missing values keep the game out. */
  check(game: Game, data: UserGameData | undefined): Outcome
  /** The fields whose missing values keep an `unknown` game out. */
  missing(game: Game, data: UserGameData | undefined): RuleField[]
  /** Whether the rules match, leaving aside catalogue-only games, hidden games, and tools and extras. */
  matches(game: Game, data: UserGameData | undefined): boolean
}

/** Works out the fixed parts of the rules once, so it can be run over a whole library. */
export function createMatcher({ match, rules, gamePass }: ScopedRules, now: number): Matcher {
  const tests = rules.map((rule) => ({ field: rule.field, asks: asksForCatalogue(rule), test: compile(rule, now) }))
  const run = (game: Game, data: UserGameData | undefined): Outcome => {
    if (tests.length === 0) return 'out'
    let unknown = false
    for (const { test } of tests) {
      const result = test(game, data)
      if (result === undefined) unknown = true
      else if (result !== (match === 'all')) return match === 'all' ? 'out' : 'in'
    }
    return unknown ? 'unknown' : match === 'all' ? 'in' : 'out'
  }
  return {
    matches: (game, data) => run(game, data) === 'in',
    check(game, data) {
      if (isSetAside(game, data) || (gamePass && !isGamePass(game))) return 'out'
      if (!gamePass && isCatalogueOnly(game) && !tests.some(({ asks, test }) => asks && test(game, data) === true)) return 'out'
      return run(game, data)
    },
    missing: (game, data) => [...new Set(tests.filter(({ test }) => test(game, data) === undefined).map(({ field }) => field))]
  }
}

/** The rules that put this game in the collection. */
export function reasons(automatic: ScopedRules, game: Game, data: UserGameData | undefined, now: number): CollectionRule[] {
  if (createMatcher(automatic, now).check(game, data) !== 'in') return []
  return automatic.rules.filter((rule) => compile(rule, now)(game, data) === true)
}

/** What each rule says about one game. undefined means that the value is not known. */
export const checkRules = ({ rules }: Automatic, game: Game, data: UserGameData | undefined, now: number): { rule: CollectionRule; result: boolean | undefined }[] =>
  rules.map((rule) => ({ rule, result: compile(rule, now)(game, data) }))

export const isInByHand = (name: string, data: UserGameData | undefined): boolean =>
  data?.collections?.some((other) => sameName(other, name)) ?? false

export const isExcluded = (name: string, data: UserGameData | undefined): boolean =>
  data?.excludedFrom?.some((other) => sameName(other, name)) ?? false

/** Whether Play turns on HDR: what was chosen for the game, or else what its collections say. */
export function wantsHdr(game: Game, collections: Collection[], data: UserGameData | undefined, now: number): boolean {
  if (data?.hdr !== undefined) return data.hdr
  const members = collectionMembers(collections.filter(({ hdr }) => hdr), [game], data ? { [game.id]: data } : {}, now)
  return [...members.values()].some((ids) => ids.size > 0)
}

/** The ids in each collection, by collection name. Hidden games, and tools and extras, are in none. */
export function collectionMembers(
  collections: Collection[],
  games: Game[],
  userData: Record<string, UserGameData>,
  now: number
): Map<string, Set<string>> {
  const members = new Map(collections.map(({ name }) => [name, new Set<string>()]))
  const byKey = new Map(collections.map(({ name, gamePass }) => [name.toLowerCase(), { ids: members.get(name)!, gamePass }]))
  const automatic = collections.flatMap((collection) => {
    const rules = rulesOf(collection)
    return rules ? [{ name: collection.name, ids: members.get(collection.name)!, matcher: createMatcher(rules, now) }] : []
  })
  for (const game of games) {
    const data = userData[game.id]
    if (isSetAside(game, data)) continue
    for (const name of data?.collections ?? []) {
      const target = byKey.get(name.toLowerCase())
      if (target && (!target.gamePass || isGamePass(game))) target.ids.add(game.id)
    }
    for (const { name, ids, matcher } of automatic) if (!isExcluded(name, data) && matcher.check(game, data) === 'in') ids.add(game.id)
  }
  return members
}

/* Checks for rules from outside: the interface and the saved file. */

type Fields = Record<string, unknown>

/** The value as an object when it has exactly these keys. */
function withKeys(value: unknown, keys: string[]): Fields | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const found = Object.keys(value)
  return found.length === keys.length && keys.every((key) => Object.hasOwn(value, key)) ? (value as Fields) : undefined
}

const isCount = (value: unknown, min: number, max: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max

function readList(value: unknown, max: number, isItem: (item: unknown) => boolean): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > max || !value.every(isItem)) return undefined
  const seen = new Map((value as string[]).map((item) => [item.toLowerCase(), item]))
  return [...seen.values()]
}

const isPlainText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max && !/[\x00-\x1f\x7f]/.test(value)

/** undefined unless every field is present, known and within the limits. */
export function parseRule(value: unknown): CollectionRule | undefined {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, 'orUnknown')) return parseCondition(value)
  const { orUnknown, ...condition } = value as Fields
  const rule = parseCondition(condition)
  return rule && orUnknown === true && CAN_BE_UNKNOWN.includes(rule.field) ? { ...rule, orUnknown } : undefined
}

function parseCondition(value: unknown): CollectionRule | undefined {
  const field = (value as Fields | null | undefined)?.field as RuleField | undefined
  switch (field) {
    case 'installed':
    case 'finished':
    case 'favourite':
    case 'gamePass':
    case 'indie': {
      const is = withKeys(value, ['field', 'is'])?.is
      return typeof is === 'boolean' ? { field, is } : undefined
    }
    case 'players': {
      const is = PLAYERS.find((choice) => choice === withKeys(value, ['field', 'is'])?.is)
      return is && { field, is }
    }
    case 'vr': {
      const is = VR.find((choice) => choice === withKeys(value, ['field', 'is'])?.is)
      return is && { field, is }
    }
    case 'length': {
      const is = LENGTHS.find((choice) => choice === withKeys(value, ['field', 'is'])?.is)
      return is && { field, is }
    }
    case 'store': {
      const anyOf = readList(withKeys(value, ['field', 'anyOf'])?.anyOf, STORE_IDS.length, (item) => STORE_IDS.includes(item as StoreId))
      return anyOf && { field, anyOf: anyOf as StoreId[] }
    }
    case 'genre': {
      const anyOf = readList(withKeys(value, ['field', 'anyOf'])?.anyOf, LIMITS.genres, (item) => isPlainText(item, 60))
      return anyOf && { field, anyOf }
    }
    case 'title': {
      const contains = withKeys(value, ['field', 'contains'])?.contains
      return isPlainText(contains, LIMITS.title) && normalise(contains) ? { field, contains: contains.trim() } : undefined
    }
    case 'playtime': {
      const { is, minutes } = withKeys(value, ['field', 'is', 'minutes']) ?? {}
      return (is === 'atLeast' || is === 'atMost') && isCount(minutes, 0, LIMITS.minutes) ? { field, is, minutes } : undefined
    }
    case 'size': {
      const { is, bytes } = withKeys(value, ['field', 'is', 'bytes']) ?? {}
      return (is === 'atLeast' || is === 'atMost') && isCount(bytes, 0, LIMITS.bytes) ? { field, is, bytes } : undefined
    }
    case 'lastPlayed':
    case 'added': {
      const { is, days } = withKeys(value, ['field', 'is', 'days']) ?? {}
      return (is === 'within' || is === 'notWithin') && isCount(days, 1, LIMITS.days) ? { field, is, days } : undefined
    }
    default:
      return undefined
  }
}

export function parseAutomatic(value: unknown): Automatic | undefined {
  const { match, rules } = withKeys(value, ['match', 'rules']) ?? {}
  if ((match !== 'all' && match !== 'any') || !Array.isArray(rules) || rules.length === 0 || rules.length > LIMITS.rules) return undefined
  const parsed = rules.map(parseRule)
  return parsed.every((rule) => rule !== undefined) ? { match, rules: parsed } : undefined
}

export function parseCollectionName(value: unknown): string | undefined {
  const name = typeof value === 'string' ? value.trim() : ''
  return isPlainText(name, LIMITS.name) ? name : undefined
}

export function parseCollection(value: unknown): Collection | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  if (!Object.keys(value).every((key) => ['name', 'automatic', 'hdr', 'gamePass', 'automations'].includes(key))) return undefined
  const fields = value as Fields
  const name = parseCollectionName(fields.name)
  if (name === undefined || [fields.hdr, fields.gamePass].some((option) => option !== undefined && typeof option !== 'boolean')) return undefined
  const { automations } = fields
  if (automations !== undefined && !(Array.isArray(automations) && automations.length <= LIMITS.automations && automations.every((id) => typeof id === 'string' && /^[0-9a-f]{12}$/.test(id)))) return undefined
  const options = { ...(fields.hdr === true && { hdr: true }), ...(fields.gamePass === true && { gamePass: true }), ...(Array.isArray(automations) && automations.length > 0 && { automations: [...new Set(automations as string[])] }) }
  if (fields.automatic === undefined) return { name, ...options }
  const automatic = parseAutomatic(fields.automatic)
  return automatic && { name, automatic, ...options }
}
