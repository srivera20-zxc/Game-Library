import type { Candidate, Passed, Wish } from '../../shared/deals'
import { findWish } from '../../shared/deals'
import { isExtra } from '../../shared/extras'
import { baseKey } from '../../shared/find'
import type { Game, LibrarySnapshot, UserGameData } from '../../shared/types'
import type { Having } from './deals'
import { listed } from './format'

/**
 * Picks deals that fit what the user plays. All of it happens here, on this PC: the deals come from public lists that are
 * the same for everybody, and nothing about the library is sent.
 */

const DAY_MS = 86_400_000
const MOST_PICKS = 24
/** Fewer liked games than this say little about a taste. */
export const FEW_GAMES = 3
/** Below this, two games have too little in common to name one as the reason. */
const ALIKE = 0.35
const LOWEST_RATING = 60

type Because = 'recent' | 'favourite' | 'finished' | 'hours' | 'played'
interface Known {
  title: string
  genres: string[]
  modes: string[]
  weight: number
  because: Because
  hours: number
}

export interface Taste {
  liked: Known[]
  disliked: Known[]
  /** From 0 to 1. Missing when nothing is known. */
  indie?: number
  /** In hours, the middle of what the user likes. */
  length?: number
}

/** How much a game says about what the user likes. Below zero, it says what they do not like. */
export function weigh(game: Pick<Game, 'playtimeMinutes' | 'lastPlayedAt'>, data: UserGameData | undefined, now: number): { weight: number; because: Because; hours: number } {
  const hours = (game.playtimeMinutes ?? 0) / 60
  const ago = game.lastPlayedAt ? (now - Date.parse(game.lastPlayedAt)) / DAY_MS : Infinity
  const said = (weight: number, because: Because) => ({ weight, because, hours })
  if (data?.hidden) return said(-3, 'played')
  const fond = (data?.favourite ? 3 : 0) + (data?.finished ? 1.5 : 0)
  // Tried once and left alone.
  if (fond === 0 && hours > 0 && hours < 1 && ago > 60) return said(-0.7, 'played')
  const played = Math.min(6, Math.log2(1 + hours)) * (ago <= 30 ? 1.5 : ago <= 120 ? 1.2 : 1)
  // Some stores give a date and no hours.
  const recent = hours === 0 && ago <= 30 ? 1.5 : 0
  return said(fond + played + recent, ago <= 30 && (hours >= 1 || recent > 0) ? 'recent' : data?.favourite ? 'favourite' : data?.finished ? 'finished' : hours >= 10 ? 'hours' : 'played')
}

export function tasteOf({ games, userData }: Pick<LibrarySnapshot, 'games' | 'userData'>, now: number): Taste {
  const known = new Map<string, Known & { indie?: boolean; length?: number }>()
  for (const game of games) {
    const data = userData[game.id]
    if (isExtra(game, data) || !game.genres?.length) continue
    const said = weigh(game, data, now)
    if (said.weight === 0) continue
    const key = baseKey(game.title)
    const before = known.get(key)
    if (before && Math.abs(before.weight) >= Math.abs(said.weight)) continue
    known.set(key, { ...said, title: game.title, genres: game.genres, modes: game.modes ?? [], indie: game.indie, ...(game.length && { length: game.length.middle / 60 }) })
  }
  const all = [...known.values()]
  const liked = all.filter(({ weight }) => weight > 0).sort((a, b) => b.weight - a.weight)
  const share = (of: typeof liked): number => of.reduce((sum, { weight }) => sum + weight, 0)
  const sorted = liked.filter(({ indie }) => indie !== undefined)
  const lengths = liked.flatMap(({ length }) => length ?? []).sort((a, b) => a - b)
  return {
    liked, disliked: all.filter(({ weight }) => weight < 0),
    ...(sorted.length > 0 && { indie: share(sorted.filter(({ indie }) => indie)) / share(sorted) }),
    ...(lengths.length > 0 && { length: lengths[Math.floor(lengths.length / 2)] })
  }
}

type Features = Pick<Known, 'genres' | 'modes'>
/** From 0 to 1. A rare genre in common says more than one that every game has. */
function compareWith(all: Features[]): (a: Features, b: Features) => number {
  const count = new Map<string, number>()
  for (const { genres } of all) for (const genre of new Set(genres)) count.set(genre, (count.get(genre) ?? 0) + 1)
  const parts = ({ genres, modes }: Features): Map<string, number> => new Map([
    ...genres.map((genre): [string, number] => [genre, Math.log(1 + all.length / (count.get(genre) ?? 1))]),
    ...modes.filter((mode) => mode !== 'multiplayer').map((mode): [string, number] => [`mode:${mode}`, 0.5])
  ])
  const vectors = new WeakMap<Features, Map<string, number>>()
  const of = (one: Features) => { let found = vectors.get(one); if (!found) vectors.set(one, (found = parts(one))); return found }
  const size = (one: Map<string, number>) => Math.hypot(...one.values())
  return (a, b) => {
    const [left, right] = [of(a), of(b)]
    let both = 0
    for (const [key, value] of left) both += value * (right.get(key) ?? 0)
    return both === 0 ? 0 : both / (size(left) * size(right))
  }
}

export interface Suggestion {
  deal: Candidate
  why: string
}

const REASONS: Record<Because, (title: string, hours: number) => string> = {
  recent: (title) => `Because you play ${title}`,
  favourite: (title) => `Because ${title} is a favourite`,
  finished: (title) => `Because you finished ${title}`,
  hours: (title, hours) => `Because you played ${title} for ${Math.round(hours).toLocaleString('en')} hours`,
  played: (title) => `Because you played ${title}`
}

interface Given {
  snapshot: Pick<LibrarySnapshot, 'games' | 'userData' | 'settings'>
  have: (game: Candidate) => Having | undefined
  wishes: Wish[]
  passed: Passed[]
  now: number
}
type Pick<T, K extends keyof T> = { [P in K]: T[P] }

export function recommend(candidates: Candidate[], { snapshot, have, wishes, passed, now }: Given): Suggestion[] {
  const taste = tasteOf(snapshot, now)
  const gone = new Set(passed.map(({ id }) => id))
  const isPassed = ({ gameId, steamAppId }: Candidate): boolean => gone.has(`game:${gameId}`) || (steamAppId !== undefined && gone.has(`steam:${steamAppId}`))
  const owned = new Set(snapshot.games.filter((game) => game.access !== 'gamepass' && game.store !== 'emulator' && !isExtra(game, snapshot.userData[game.id])).map(({ title }) => baseKey(title)))
  const lengths = new Map(snapshot.games.flatMap(({ title, length }): [string, number][] => (length ? [[baseKey(title), length.middle / 60]] : [])))
  const features = new Map(candidates.map((deal): [Candidate, Features] => [deal, { genres: deal.genres ?? [], modes: deal.modes ?? [] }]))
  const alike = compareWith([...taste.liked, ...taste.disliked, ...features.values()])
  const strongest = taste.liked[0]?.weight ?? 1
  const disliked = [...taste.disliked, ...candidates.filter(isPassed).map((deal) => ({ ...features.get(deal)!, weight: -1.5 }))]

  const scored = candidates.flatMap((deal) => {
    const having = have(deal)
    const key = baseKey(deal.title)
    if (deal.offer.discount <= 0 || having === 'owned' || owned.has(key) || isPassed(deal) || (deal.rating !== undefined && deal.rating < LOWEST_RATING)) return []
    const own = features.get(deal)!
    const near = taste.liked.map((game) => ({ game, like: alike(own, game) })).map((one) => ({ ...one, part: (one.game.weight / strongest) * one.like ** 2 })).sort((a, b) => b.part - a.part)
    const against = Math.max(0, ...disliked.map((game) => (Math.abs(game.weight) / 3) * alike(own, game) ** 2))
    const wished = findWish(wishes, deal) !== undefined
    const length = lengths.get(key)
    const score = 3 * near.slice(0, 4).reduce((sum, { part }) => sum + part, 0) - 1.5 * against
      + (wished ? 3 : 0)
      + (((deal.rating ?? 70) - 70) / 30) * 0.8 + (deal.offer.discount / 100) * 0.5
      + (deal.indie !== undefined && taste.indie !== undefined ? 0.4 * (deal.indie ? 2 * taste.indie - 1 : 1 - 2 * taste.indie) : 0)
      + (length && taste.length ? 0.3 * (1 - Math.min(2, Math.abs(Math.log2(length / taste.length)))) : 0)
      // They can play it already.
      - (having === 'gamepass' && snapshot.settings.hasGamePass ? 1.5 : 0)
    return [{ deal, key, score, wished, near: near.filter(({ like }) => like >= ALIKE), genre: own.genres[0] }]
  })
  return varied(scored)
}

interface Scored {
  deal: Candidate
  key: string
  score: number
  wished: boolean
  near: { game: Known; like: number }[]
  genre: string | undefined
}

/** The best ones, but not ten for the same reason, and one of each series and edition. */
function varied(scored: Scored[]): Suggestion[] {
  const left = [...scored]
  const picks: Suggestion[] = []
  const used = { because: new Map<string, number>(), genre: new Map<string, number>(), series: new Set<string>() }
  const seriesOf = (key: string): string => key.split(' ').slice(0, 2).join(' ')
  /** The first game that has not been the reason too often. */
  const reasonOf = ({ near }: Scored) => near.slice(0, 4).find(({ game }) => (used.because.get(game.title) ?? 0) < 3)
  while (picks.length < MOST_PICKS && left.length > 0) {
    const worth = (one: Scored): number => {
      const reason = reasonOf(one)
      // With every reason used up, it is one more of the same.
      const again = reason ? 0.6 * (used.because.get(reason.game.title) ?? 0) : one.near.length > 0 ? 2.5 : 0
      return one.score - (one.wished ? 0 : again) - 0.25 * (used.genre.get(one.genre ?? '') ?? 0)
    }
    const best = left.reduce((a, b) => (worth(b) > worth(a) ? b : a))
    left.splice(left.indexOf(best), 1)
    if (used.series.has(seriesOf(best.key))) continue
    used.series.add(seriesOf(best.key))
    if (best.genre) used.genre.set(best.genre, (used.genre.get(best.genre) ?? 0) + 1)
    const reason = best.wished ? undefined : reasonOf(best)
    if (reason) used.because.set(reason.game.title, (used.because.get(reason.game.title) ?? 0) + 1)
    picks.push({ deal: best.deal, why: whyOf(best, reason?.game) })
  }
  return picks
}

function whyOf({ deal, wished }: Scored, game: Known | undefined): string {
  if (wished) return 'On your wishlist'
  if (!game) return deal.rating ? `${deal.rating}% of its players like it` : 'Popular right now'
  const both = (deal.genres ?? []).filter((genre) => game.genres.includes(genre)).slice(0, 2)
  return `${REASONS[game.because](game.title, game.hours)}${both.length > 0 ? `. In common: ${listed(both, 'and')}.` : ''}`
}
