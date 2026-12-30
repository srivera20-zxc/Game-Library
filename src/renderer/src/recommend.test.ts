import { expect, it } from 'vitest'
import type { Candidate } from '../../shared/deals'
import type { Game, LibrarySnapshot, UserGameData } from '../../shared/types'
import { haveGames } from './deals'
import { recommend, tasteOf, weigh } from './recommend'

const NOW = Date.parse('2026-12-30T12:00:00Z')
const ago = (days: number): string => new Date(NOW - days * 86_400_000).toISOString()
const game = (title: string, genres: string[], more: Partial<Game> = {}): Game => ({ id: `steam:${title}`, store: 'steam', storeGameId: title, title, access: 'owned', installed: false, genres, ...more })
let next = 0
const deal = (title: string, genres: string[], more: Partial<Candidate> = {}): Candidate => {
  const id = String(++next)
  return { gameId: id, steamAppId: id, title, genres, modes: ['single'], rating: 85, others: 0, offer: { shop: { id: '1', name: 'Steam' }, dealId: 'x', cents: 500, was: 1000, discount: 50 }, ...more }
}
function pick(candidates: Candidate[], games: Game[], userData: Record<string, UserGameData> = {}, more: { wishes?: string[]; passed?: string[]; hasGamePass?: boolean } = {}) {
  const snapshot: Pick<LibrarySnapshot, 'games' | 'userData' | 'settings'> = { games, userData, settings: { market: 'SE', language: 'en-us', hdrOffAfter: true, gameLengths: true, hasGamePass: more.hasGamePass } }
  return recommend(candidates, { snapshot, have: haveGames(snapshot), wishes: (more.wishes ?? []).map((id) => ({ id: `steam:${id}`, title: '', steamAppId: id, addedAt: '' })), passed: (more.passed ?? []).map((id) => ({ id: `steam:${id}`, title: '' })), now: NOW })
}
const titles = (picks: ReturnType<typeof pick>) => picks.map(({ deal }) => deal.title)

const HADES = game('Hades', ['Roguelite', 'Action'], { playtimeMinutes: 3000, lastPlayedAt: ago(3) })
const TYCOON = game('Rail Tycoon', ['Strategy', 'Management'], { playtimeMinutes: 90, lastPlayedAt: ago(500) })

it('puts what is like the games that the user plays first, and says which', () => {
  const picks = pick([deal('Farm Life', ['Farming', 'Casual']), deal('Dungeon Dash', ['Roguelite', 'Action']), deal('Port Boss', ['Strategy', 'Management'])], [HADES, TYCOON])
  expect(picks.map(({ deal, why }) => [deal.title, why])).toEqual([
    ['Dungeon Dash', 'Because you play Hades. In common: Roguelite and Action.'], ['Port Boss', 'Because you played Rail Tycoon. In common: Strategy and Management.'], ['Farm Life', '85% of its players like it']
  ])
})

it.each<[string, Partial<Game>, UserGameData, string]>([
  ['a favourite', { playtimeMinutes: 60, lastPlayedAt: ago(400) }, { favourite: true }, 'Because Hades is a favourite'],
  ['a finished game', { playtimeMinutes: 1200, lastPlayedAt: ago(400) }, { finished: true }, 'Because you finished Hades'],
  ['many hours', { playtimeMinutes: 2400, lastPlayedAt: ago(400) }, {}, 'Because you played Hades for 40 hours']
])('gives the reason for %s', (_, more, data, why) => {
  expect(pick([deal('Dungeon Dash', ['Roguelite', 'Action'])], [{ ...HADES, ...more }], { 'steam:Hades': data })[0]!.why).toContain(why)
})

it('leaves out games that the user has, also as another edition, and those that are not on sale', () => {
  const owned = game('Quiet Harbour', ['Adventure'])
  const full = deal('Full Price', ['Action'])
  full.offer = { ...full.offer, discount: 0 }
  expect(titles(pick([deal('Quiet Harbour', ['Adventure']), deal('Quiet Harbour: Deluxe Edition', ['Adventure']), full, deal('Bad Game', ['Action'], { rating: 40 }), deal('Night Train', ['Adventure'])], [owned]))).toEqual(['Night Train'])
})

it('takes hidden and passed games as a sign against others like them', () => {
  const [horror, calm] = [deal('Dark House', ['Horror', 'Survival'], { rating: 90 }), deal('Calm Sea', ['Puzzle'])]
  expect(titles(pick([horror, calm], [HADES]))).toEqual(['Dark House', 'Calm Sea'])
  const hidden = game('Dread', ['Horror', 'Survival'])
  expect(titles(pick([horror, calm], [HADES, hidden], { 'steam:Dread': { hidden: true } }))).toEqual(['Calm Sea', 'Dark House'])
  const other = deal('Scream', ['Horror', 'Survival'])
  expect(titles(pick([horror, calm, other], [HADES], {}, { passed: [other.steamAppId!] }))).toEqual(['Calm Sea', 'Dark House'])
})

it('puts wishes first, and Game Pass games later for somebody who has it', () => {
  const [wish, pass, plain] = [deal('Farm Life', ['Farming']), deal('Dungeon Dash', ['Roguelite', 'Action']), deal('Cave Dash', ['Roguelite', 'Action'], { rating: 75 })]
  const catalogue = game('Dungeon Dash', ['Roguelite', 'Action'], { id: 'xbox:1', store: 'xbox', access: 'gamepass' })
  const all = [pass, plain, wish]
  expect(pick(all, [HADES, catalogue], {}, { wishes: [wish.steamAppId!] })[0]).toMatchObject({ deal: { title: 'Farm Life' }, why: 'On your wishlist' })
  expect(titles(pick(all, [HADES, catalogue]))).toEqual(['Dungeon Dash', 'Cave Dash', 'Farm Life'])
  expect(titles(pick(all, [HADES, catalogue], {}, { hasGamePass: true }))[0]).toBe('Cave Dash')
})

it('has variety: no reason more than three times, and one game of a series', () => {
  const same = Array.from({ length: 10 }, (_, i) => deal(`${'ABCDEFGHIJ'[i]}rena Fight${i}`, ['Roguelite', 'Action']))
  const picks = pick([...same, deal('Port Boss', ['Strategy', 'Management']), deal('Star Saga One', ['Racing']), deal('Star Saga Two', ['Racing'])], [HADES, TYCOON])
  expect(picks.filter(({ why }) => why.includes('Hades'))).toHaveLength(3)
  expect(titles(picks).slice(0, 5)).toContain('Port Boss')
  expect(titles(picks).filter((title) => title.startsWith('Star Saga'))).toHaveLength(1)
})

it('has something sensible without any library', () => {
  expect(pick([deal('Fine', ['Action'], { rating: 75 }), deal('Loved', ['Puzzle'], { rating: 97 })], []).map(({ deal, why }) => [deal.title, why])).toEqual([['Loved', '97% of its players like it'], ['Fine', '75% of its players like it']])
  expect(pick([], [HADES])).toEqual([])
})

it('counts recent play for more than old hours, and a game left after a moment against it', () => {
  const hours = (playtimeMinutes: number, days: number) => weigh({ playtimeMinutes, lastPlayedAt: ago(days) }, undefined, NOW).weight
  expect(hours(600, 5)).toBeGreaterThan(hours(600, 300))
  expect(hours(20, 300)).toBeLessThan(0)
  expect(hours(0, 5)).toBeGreaterThan(0)
  // A soundtrack and a game without genres say nothing.
  expect(tasteOf({ games: [game('Hades Beta', ['Action'], { kind: 'extra', playtimeMinutes: 999 }), { ...HADES, genres: undefined }], userData: {} }, NOW).liked).toEqual([])
})
