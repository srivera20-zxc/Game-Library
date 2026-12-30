import { parseCollection, sameName } from '../shared/collections'
import type { Collection, UserDataChange, UserGameData } from '../shared/types'
import { isGameId } from './ids'

/** Everything the user made. Loaded and saved as one file, so one change is one save. */
export interface UserData {
  games: Record<string, UserGameData>
  /** In the order they were made. Names are unique without regard to case. */
  collections: Collection[]
}

export type Change = { ok: true; data: UserData } | { ok: false; error: string }

export const MAX_COLLECTIONS = 200
const GONE: Change = { ok: false, error: 'That collection no longer exists.' }

export const emptyUserData = (): UserData => ({ games: {}, collections: [] })

/** Drops empty values so untouched games leave no entry behind. */
function compact(entry: UserGameData): UserGameData | undefined {
  const next: UserGameData = {}
  if (entry.favourite) next.favourite = true
  if (entry.hidden) next.hidden = true
  if (entry.finished) next.finished = true
  if (entry.noFocus) next.noFocus = true
  if (entry.isGame !== undefined) next.isGame = entry.isGame
  // Off is kept too, because it can differ from the game's collections.
  if (entry.hdr !== undefined) next.hdr = entry.hdr
  if (entry.automations && Object.keys(entry.automations).length > 0) next.automations = entry.automations
  if (entry.collections?.length) next.collections = [...new Set(entry.collections)]
  if (entry.excludedFrom?.length) next.excludedFrom = [...new Set(entry.excludedFrom)]
  return Object.keys(next).length > 0 ? next : undefined
}

/** `changeExcluded`: for the names a game is excluded from, when they need something else. */
function mapNames(games: UserData['games'], change: (names: string[]) => string[], changeExcluded = change): UserData['games'] {
  const next: UserData['games'] = {}
  for (const [id, entry] of Object.entries(games)) {
    const { collections, excludedFrom } = entry
    const kept = collections || excludedFrom
      ? compact({ ...entry, collections: collections && change(collections), excludedFrom: excludedFrom && changeExcluded(excludedFrom) })
      : entry
    if (kept) next[id] = kept
  }
  return next
}

const find = (data: UserData, name: string): Collection | undefined => data.collections.find((collection) => sameName(collection.name, name))

export function changeGames(data: UserData, ids: string[], change: UserDataChange): Change {
  const { addToCollections = [], removeFromCollections = [], excludeFrom = [], includeIn = [], hdr, isGame, automations, ...flags } = change
  const added = addToCollections.map((name) => find(data, name)?.name)
  const excluded = excludeFrom.map((name) => find(data, name)?.name)
  if (!added.every((name) => name !== undefined) || !excluded.every((name) => name !== undefined)) return GONE
  const without = (names: string[] = [], gone: string[]) => names.filter((name) => !gone.some((other) => sameName(other, name)))
  const claimsGame = flags.favourite || flags.finished || added.length > 0
  const games = { ...data.games }
  for (const id of ids) {
    const entry = games[id] ?? {}
    const next = compact({
      ...entry,
      ...flags,
      // Otherwise "Not a game" would keep it out of the place that it was just put in.
      isGame: isGame === undefined ? (claimsGame && entry.isGame === false ? undefined : entry.isGame) : (isGame ?? undefined),
      hdr: hdr === undefined ? entry.hdr : (hdr ?? undefined),
      automations: withSwitches(entry.automations, automations),
      collections: [...without(entry.collections, removeFromCollections), ...added],
      excludedFrom: [...without(entry.excludedFrom, includeIn), ...excluded]
    })
    if (next) games[id] = next
    else delete games[id]
  }
  return { ok: true, data: { ...data, games } }
}

/** null takes the game's own choice away. */
const withSwitches = (own: Record<string, boolean> | undefined, change: Record<string, boolean | null> = {}): Record<string, boolean> =>
  Object.fromEntries(Object.entries({ ...own, ...change }).filter((one): one is [string, boolean] => one[1] !== null))

/** Forgets an automation that the user has deleted. */
export function dropAutomation(data: UserData, id: string): UserData {
  const games: UserData['games'] = {}
  for (const [game, entry] of Object.entries(data.games)) {
    const kept = entry.automations?.[id] === undefined ? entry : compact({ ...entry, automations: withSwitches(entry.automations, { [id]: null }) })
    if (kept) games[game] = kept
  }
  const collections = data.collections.map(({ automations, ...collection }): Collection => {
    const left = automations?.filter((other) => other !== id) ?? []
    return { ...collection, ...(left.length > 0 && { automations: left }) }
  })
  return { games, collections }
}

/** Gives a game what the user chose for it under another id. What was chosen under the new one counts more. */
export function moveGame(data: UserData, from: string, to: string): UserData {
  const { [from]: old, ...games } = data.games
  if (!old || from === to) return data
  const now = games[to] ?? {}
  const both = (a: string[] = [], b: string[] = []): string[] => [...new Set([...a, ...b])]
  const next = compact({ ...old, ...now, automations: { ...old.automations, ...now.automations }, collections: both(now.collections, old.collections), excludedFrom: both(now.excludedFrom, old.excludedFrom) })
  return { ...data, games: next ? { ...games, [to]: next } : games }
}

export function createCollection(data: UserData, collection: Collection): Change {
  if (find(data, collection.name)) return { ok: false, error: `“${collection.name}” already exists.` }
  if (data.collections.length >= MAX_COLLECTIONS) return { ok: false, error: `You can have up to ${MAX_COLLECTIONS} collections.` }
  return { ok: true, data: { ...data, collections: [...data.collections, collection] } }
}

export function updateCollection(data: UserData, name: string, collection: Collection): Change {
  const current = find(data, name)
  if (!current) return GONE
  const taken = find(data, collection.name)
  if (taken && taken !== current) return { ok: false, error: `“${taken.name}” already exists.` }
  return {
    ok: true,
    data: {
      collections: data.collections.map((other) => (other === current ? collection : other)),
      games: mapNames(data.games, (names) => names.map((other) => (sameName(other, current.name) ? collection.name : other)))
    }
  }
}

export function deleteCollection(data: UserData, name: string): UserData {
  return {
    collections: data.collections.filter((other) => !sameName(other.name, name)),
    games: mapNames(data.games, (names) => names.filter((other) => !sameName(other, name)))
  }
}

type Fields = Record<string, unknown>
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

function parseGames(raw: unknown): UserData['games'] | undefined {
  if (!isObject(raw)) return undefined
  const games: UserData['games'] = {}
  const ok = Object.entries(raw).every(
    ([id, entry]) =>
      isGameId(id) &&
      isObject(entry) &&
      [entry.favourite, entry.hidden, entry.finished, entry.noFocus, entry.isGame].every((flag) => flag === undefined || typeof flag === 'boolean') &&
      [undefined, true, false, 'always', 'never'].includes(entry.hdr as string | boolean | undefined) &&
      (entry.automations === undefined || (isObject(entry.automations) && Object.values(entry.automations).every((on) => typeof on === 'boolean'))) &&
      [entry.collections, entry.excludedFrom].every((names) => names === undefined || (Array.isArray(names) && names.every((name) => typeof name === 'string')))
  )
  if (!ok) return undefined
  // Version 0.1.3 had a setting for all games, and saved exceptions to it as words.
  for (const [id, { hdr, ...entry }] of Object.entries(raw as Record<string, Fields>)) {
    games[id] = { ...entry, ...(hdr !== undefined && { hdr: hdr === true || hdr === 'always' }) }
  }
  return games
}

/** Lists every name that games use, and gives names that differ only in case the same spelling. */
function withUsedNames(games: UserData['games'], collections: Collection[]): UserData {
  const spelling = new Map(collections.map(({ name }) => [name.toLowerCase(), name]))
  const all = [...collections]
  const settle = (names: string[]) =>
    names.map((name) => {
      const known = spelling.get(name.toLowerCase())
      if (known !== undefined) return known
      spelling.set(name.toLowerCase(), name)
      all.push({ name })
      return name
    })
  // Being left out of a collection that is gone means nothing, so that does not bring it back.
  const settled = mapNames(games, settle, (names) => names.flatMap((name) => spelling.get(name.toLowerCase()) ?? []))
  return { games: settled, collections: all }
}

/**
 * Files from before automatic collections are the games alone, with collections known by the names on them.
 * Every key in those files is a game id, so none can be `games`.
 */
export function parseUserData(raw: unknown): UserData | undefined {
  if (!isObject(raw)) return undefined
  const old = !('games' in raw)
  const games = parseGames(old ? raw : raw.games)
  if (!games) return undefined
  if (old) return withUsedNames(games, [])
  if (!Array.isArray(raw.collections)) return undefined
  const collections = raw.collections.map(parseCollection)
  return collections.every((collection) => collection !== undefined) ? withUsedNames(games, collections) : undefined
}
