import { expect, it } from 'vitest'
import type { StoredGame } from '../../shared/storage'
import type { Game } from '../../shared/types'
import { driveUses, findRows, formatPart, formatSpace, isNearlyFull, makeRoom, moveHelp, sortRows, storedRows, storeShares, type Row } from './storage'

const GB = 1024 ** 3
const NOW = Date.parse('2026-12-01T12:00:00Z')
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString()
const row = (title: string, gb: number | undefined, patch: Partial<Game> = {}, stored: Partial<StoredGame> = {}): Row => ({
  game: { id: `steam:${title}`, store: 'steam', storeGameId: title, title, access: 'owned', installed: true, ...patch },
  stored: { letter: 'D', ...(gb !== undefined && { bytes: gb * GB }), ...stored }
})
const titles = (rows: Row[]) => rows.map(({ game }) => game.title)

it('adds up what each store takes, and counts a shared folder once', () => {
  const rows = [row('A', 10), row('B', 30, { store: 'epic' }), row('C', 5, {}, { shared: true }), row('D', undefined, { store: 'gog' }, { why: 'waiting' }), row('E', 7, {}, { letter: 'E' })]
  const [d, e] = driveUses({ drives: [{ letter: 'D', total: 100 * GB, free: 5 * GB }, { letter: 'E' }] }, rows)
  expect(d).toMatchObject({ games: 4, unknown: 1, full: true, rest: 55 * GB, stores: [{ store: 'steam', bytes: 10 * GB }, { store: 'epic', bytes: 30 * GB }, { store: 'gog', bytes: 0 }] })
  // It does not answer.
  expect(e).toMatchObject({ games: 1, full: false })
  expect(e).not.toHaveProperty('rest')
})

it('says what part of the games each store has, on one drive or on all', () => {
  const rows = [row('A', 30), row('B', 10, { store: 'epic' }), row('C', 5, {}, { shared: true }), row('D', undefined, { store: 'gog' }, { why: 'waiting' }), row('E', 60, { store: 'epic' }, { letter: 'E' })]
  const shares = (letter?: string) => storeShares(rows, letter).map(({ store, games, part }) => [store, games, formatPart(part)])
  expect(shares('D')).toEqual([['steam', 2, '75%'], ['epic', 1, '25%']])
  expect(shares('E')).toEqual([['epic', 1, '100%']])
  expect(shares()).toEqual([['steam', 2, '30%'], ['epic', 2, '70%']])
  expect(storeShares([], 'D')).toEqual([])
  expect(formatPart(0.001)).toBe('<1%')
})

it('warns only when little is left for a game', () => {
  const drive = (total: number, free: number) => isNearlyFull({ letter: 'D', total: total * GB, free: free * GB })
  expect([drive(500, 40), drive(500, 60), drive(8000, 300), drive(8000, 90), isNearlyFull({ letter: 'D' })]).toEqual([true, false, false, true, false])
  expect([formatSpace(999 * GB), formatSpace(1862 * GB)]).toEqual(['999 GB', '1.8 TB'])
})

it('sorts by each column, with what is not known at the end', () => {
  const rows = [row('Beta', 5, { lastPlayedAt: ago(2) }), row('alpha', undefined, { store: 'epic' }), row('Gamma', 9, { playtimeMinutes: 0 }, { letter: 'C' })]
  expect(titles(sortRows(rows, { by: 'size', down: true }))).toEqual(['Gamma', 'Beta', 'alpha'])
  expect(titles(sortRows(rows, { by: 'size', down: false }))).toEqual(['Beta', 'Gamma', 'alpha'])
  expect(titles(sortRows(rows, { by: 'played', down: false }))).toEqual(['Gamma', 'Beta', 'alpha'])
  expect(titles(sortRows(rows, { by: 'title', down: true }))).toEqual(['Gamma', 'Beta', 'alpha'])
  expect(titles(sortRows(rows, { by: 'store', down: false }))).toEqual(['alpha', 'Beta', 'Gamma'])
  expect(titles(sortRows(rows, { by: 'drive', down: false }))).toEqual(['Gamma', 'alpha', 'Beta'])
  expect(titles(findRows(rows, { search: 'ALPHÁ' }))).toEqual(['alpha'])
  expect(titles(findRows(rows, { search: '', letter: 'D', store: 'steam' }))).toEqual(['Beta'])
})

it('takes only installed games that the main process has looked at', () => {
  const [a, b, c] = [row('A', 1).game, row('B', 1).game, { ...row('C', 1).game, installed: false }]
  expect(titles(storedRows({ drives: [], games: { [a.id]: { letter: 'D' }, [c.id]: { letter: 'D' } } }, [a, b, c]))).toEqual(['A'])
})

const room = (rows: Row[], wanted: number, userData = {}, running: string[] = []) => makeRoom(rows, userData, new Set(running), 'D', wanted * GB, NOW)

it('suggests games that are finished or were not played for long, and no more than it takes', () => {
  const rows = [row('Never', 40, { playtimeMinutes: 0 }), row('Old', 60, { lastPlayedAt: ago(700) }), row('Small', 3, { lastPlayedAt: ago(700) }), row('Recent', 200, { lastPlayedAt: ago(30) }), row('Unknown', 90)]
  const found = room(rows, 50)
  expect(titles(found.picks)).toEqual(['Old'])
  expect(found).toMatchObject({ freed: 60 * GB, reached: true })
  expect(titles(found.others)).toEqual(['Never', 'Small'])
  expect(titles(found.unsure)).toEqual(['Unknown'])
  expect(room(rows, 500)).toMatchObject({ freed: 103 * GB, reached: false })
})

it('drops an earlier pick that a larger one makes needless', () => {
  const found = room([row('Finished', 40, { lastPlayedAt: ago(400) }), row('Large', 50, { playtimeMinutes: 0 }), row('Third', 1, { playtimeMinutes: 0 })], 50, { 'steam:Finished': { finished: true } })
  expect(titles(found.picks)).toEqual(['Large'])
})

it('prefers the longest unplayed game over one that is larger than it takes', () => {
  expect(titles(room([row('Huge', 130, { lastPlayedAt: ago(100) }), row('Oldest', 60, { lastPlayedAt: ago(600) })], 50).picks)).toEqual(['Oldest'])
})

it('leaves out what the user keeps, and what cannot be uninstalled', () => {
  const old = { lastPlayedAt: ago(700) }
  const rows = [row('Favourite', 9, old), row('Open', 9, old), row('Mine', 9, { ...old, store: 'other' }), row('Elsewhere', 9, old, { letter: 'E' }), row('Shared', 9, old, { shared: true }), row('New', 9, { playtimeMinutes: 0, addedAt: ago(3) }), row('Just finished', 9, { lastPlayedAt: ago(2) }), row('No size', undefined, old)]
  const found = room(rows, 50, { 'steam:Favourite': { favourite: true }, 'steam:Just finished': { finished: true } }, ['steam:Open'])
  expect([...found.picks, ...found.others, ...found.unsure]).toEqual([])
})

it('says for every store how a game moves', () => {
  for (const store of ['steam', 'epic', 'xbox', 'gog', 'ubisoft', 'ea', 'battlenet', 'other'] as const) {
    const { how, opens } = moveHelp(row('A', 1, { store }).game)
    expect(how.length).toBeGreaterThan(0)
    expect(opens === undefined).toBe(store === 'other')
  }
})
