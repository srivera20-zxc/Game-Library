import { expect, it } from 'vitest'
import type { ModSet, OwnMod } from '../../shared/mods'
import type { Game } from '../../shared/types'
import { canOrder, clearNexus, compareSets, FIRST_GAMES, FIRST_MODS, FIRST_NEXUS, FIRST_OWN, groupOwn, listGames, listOwn, nexusChips, NO_CATEGORY, ownChips, parseMods, textList, totalsOf, turnTag, type OwnView } from './mods-view'

const mod = (id: string, more: Partial<OwnMod> = {}): OwnMod => ({ id, name: id, file: `${id}.zip`, addedAt: '2026-12-01T00:00:00Z', on: true, files: 1, bytes: 1, into: '', shares: [], ...more })
const share = (id: string, files: number, same: number, wins: boolean, on = true) => ({ id, name: id, files, same, wins, on })
const set = (id: string, mods: string[]): ModSet => ({ id, name: id, mods, on: mods.length, current: false, wants: [] })
const MODS = [
  mod('Beta', { category: 'Weather', bytes: 30, nexus: { domain: 'x', modId: 5, fileId: 6 }, version: '1.2', shares: [share('Alpha', 3, 1, true)] }),
  mod('Alpha', { bytes: 90, addedAt: '2026-12-09T00:00:00Z', shares: [share('Beta', 3, 1, false), share('Gamma', 2, 2, true)] }),
  mod('Gamma', { on: false, category: 'Maps', changed: 2 }),
  mod('Delta', { category: 'Weather', needs: [{ modId: 1, name: 'Core', state: 'off' }] })
]
const show = (view: Partial<OwnView>) => listOwn(MODS, { ...FIRST_OWN, ...view }, new Set(['Alpha']), [set('s', ['Beta', 'Alpha'])]).map(({ id }) => id).join(' ')

it('filters and sorts the mods of a game', () => {
  expect(show({})).toBe('Beta Alpha Gamma Delta')
  expect(show({ search: ' WEATHER del' })).toBe('Delta')
  expect(show({ on: 'off' })).toBe('Gamma')
  expect(show({ categories: ['Weather', NO_CATEGORY] })).toBe('Beta Alpha Delta')
  expect(show({ sources: ['nexus'] })).toBe('Beta')
  expect(show({ sources: ['workshop'] })).toBe('')
  expect(show({ traits: ['update'] })).toBe('Alpha')
  // Identical files are no conflict, and a mod that is off has none.
  expect(show({ traits: ['conflict'] })).toBe('Beta Alpha')
  expect(show({ traits: ['problem'] })).toBe('Gamma Delta')
  expect(show({ traits: ['noSet', 'problem'], on: 'on' })).toBe('Delta')
  expect(show({ sort: 'name' })).toBe('Alpha Beta Delta Gamma')
  expect(show({ sort: 'size', turned: true })).toBe('Gamma Delta Beta Alpha')
  expect(show({ sort: 'added' })).toBe('Alpha Beta Gamma Delta')
  expect(show({ sort: 'category' })).toBe('Gamma Beta Delta Alpha')
})

it('groups by category, with those that have none at the end', () => {
  expect(groupOwn(MODS).map(({ name, mods }) => `${name} ${mods.length}`)).toEqual(['Maps 1', 'Weather 2', 'No category 1'])
})

it('lets mods move only where the whole order shows', () => {
  expect(canOrder(FIRST_OWN)).toBe(true)
  for (const view of [{ sort: 'name' as const }, { grouped: true }, { search: 'a' }, { on: 'on' as const }]) expect(canOrder({ ...FIRST_OWN, ...view })).toBe(false)
})

it('has a chip for each filter, which takes away only that one', () => {
  const view: OwnView = { ...FIRST_OWN, on: 'off', categories: ['Maps', 'Weather'], traits: ['update'] }
  const chips = ownChips(view)
  expect(chips.map(({ text }) => text)).toEqual(['Off', 'Maps', 'Weather', 'Has an update'])
  expect(chips[1]!.rest).toEqual({ ...view, categories: ['Weather'] })
  const nexus = { ...FIRST_NEXUS, search: 'sky', categories: ['Visuals'], tags: ['Lore'], noTags: ['Cheats'], author: 'Mirelle', languages: ['German'], period: { of: 'added' as const, days: 7 }, size: { min: 10, max: 2048 }, downloads: 1000, likes: 100, direct: true as const, hideMine: true as const }
  const all = nexusChips(nexus)
  expect(all.map(({ text }) => text)).toEqual(['Visuals', 'Tag: Lore', 'Without: Cheats', 'By Mirelle', 'German', 'New in the last week', '10 MB to 2.0 GB', '1,000 downloads or more', '100 likes or more', 'No click on the site', 'Not in the app'])
  for (const { rest } of all) expect(nexusChips(rest)).toHaveLength(all.length - 1)
  expect(clearNexus(nexus)).toEqual({ ...FIRST_NEXUS, search: 'sky' })
})

it('turns a tag from with to without to neither', () => {
  const one = turnTag(FIRST_NEXUS, 'Lore')
  expect(one).toMatchObject({ tags: ['Lore'], noTags: [] })
  const two = turnTag(one, 'Lore')
  expect(two).toMatchObject({ tags: [], noTags: ['Lore'] })
  expect(turnTag(two, 'Lore')).toEqual(FIRST_NEXUS)
})

it('compares two sets, also their order', () => {
  expect(compareSets(set('a', ['1', '2', '3']), set('b', ['3', '4', '1']))).toEqual({ first: ['2'], second: ['4'], both: ['1', '3'], order: true })
  expect(compareSets(set('a', ['1', '2']), set('b', ['1', '2']))).toEqual({ first: [], second: [], both: ['1', '2'], order: false })
})

it('adds up the mods, and writes them as text', () => {
  expect(totalsOf({ own: MODS, keptBytes: 7 }, 1)).toEqual({ mods: 4, on: 3, bytes: 122, keptBytes: 7, updates: 1, problems: 2 })
  expect(textList('Sample', MODS.slice(0, 3))).toBe('Sample, 3 mods\n1. Beta 1.2 https://www.nexusmods.com/x/mods/5\n2. Alpha\n3. Gamma (off)')
})

it('filters and sorts the games', () => {
  const game = (id: string, store: Game['store'] = 'steam') => ({ id, title: id, store }) as Game
  const games = [game('C'), game('A', 'gog'), game('B')]
  const mods = { A: { own: 2, on: 1, workshop: 0, found: 0, problems: 1 }, B: { own: 0, on: 0, workshop: 5, found: 0 }, C: { own: 0, on: 0, workshop: 0, found: 0, block: { why: 'online' as const } } }
  const list = (view: object) => listGames(games, { ...FIRST_GAMES, ...view }, mods, { A: 3 }).map(({ id }) => id).join('')
  expect(list({})).toBe('ABC')
  expect(list({ filters: ['mods'] })).toBe('AB')
  expect(list({ filters: ['mods'], store: 'steam' })).toBe('B')
  expect(list({ filters: ['updates', 'problems'] })).toBe('A')
  expect(list({ filters: ['can'], sort: 'mods' })).toBe('BA')
})

it('keeps the filters of each game, and takes nothing that it does not know', () => {
  const kept = { ...FIRST_MODS, layout: 'list' as const, own: { g: { ...FIRST_OWN, on: 'off' as const, categories: ['Maps'], sort: 'size' as const, turned: true } }, nexus: { g: { ...FIRST_NEXUS, tags: ['Lore'], size: { max: 100 }, period: { of: 'updated' as const, days: 30 } } } }
  expect(parseMods(JSON.parse(JSON.stringify(kept)))).toEqual(kept)
  expect(parseMods(JSON.parse(JSON.stringify({ ...kept, own: { g: { ...kept.own.g, search: 'x' } } }))).own.g!.search).toBe('')
  for (const raw of [null, 3, [], 'x', { own: 4, nexus: [], games: null }]) expect(parseMods(raw)).toEqual(FIRST_MODS)
  expect(parseMods({ own: { g: { sort: 'toString', traits: ['update', 'constructor', 4], categories: [1, '', 'a'.repeat(200)] } }, nexus: { g: { sort: '__proto__', period: { of: 'added', days: -4 }, size: { min: 'x' }, tags: 'all', from: 'elsewhere' } } })).toEqual({ ...FIRST_MODS, own: { g: { ...FIRST_OWN, traits: ['update'] } }, nexus: { g: FIRST_NEXUS } })
})
