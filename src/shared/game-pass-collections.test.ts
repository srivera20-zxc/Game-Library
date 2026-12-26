import { describe, expect, it } from 'vitest'
import { notInCollection, rulesForView, NO_FILTERS } from '../renderer/src/library'
import { previewRules, startingPoints } from '../renderer/src/rules'
import { collectionMembers, parseCollection, reasons, rulesOf } from './collections'
import type { Collection, Game } from './types'

const make = (id: string, over: Partial<Game>): Game => ({ id, storeGameId: id, store: 'xbox', title: id, installed: false, access: 'gamepass', genres: ['RPG'], ...over }) as Game
const games = [
  make('absent', {}),
  make('here', { installed: true }),
  make('other', { genres: ['Racing'] }),
  make('unknown', { genres: undefined }),
  make('owned', { store: 'steam', access: 'owned', installed: true })
]
const now = Date.parse('2026-12-25T12:00:00Z')
const rpg = { match: 'all' as const, rules: [{ field: 'genre' as const, anyOf: ['RPG'] }] }
const inside: Collection = { name: 'Try next', gamePass: true, automatic: rpg }
const idsOf = (collection: Collection, userData = {}) => [...collectionMembers([collection], games, userData, now).get(collection.name)!]

describe('a collection inside the Game Pass catalogue', () => {
  it('holds the whole catalogue and nothing else', () => {
    expect(idsOf(inside)).toEqual(['absent', 'here'])
    expect(idsOf({ name: 'Try next', automatic: rpg })).toEqual(['here', 'owned'])
  })

  it('stays in the catalogue when any rule is enough', () => {
    expect(idsOf({ ...inside, automatic: { match: 'any', rules: [...rpg.rules, { field: 'installed', is: true }] } })).toEqual(['absent', 'here'])
  })

  it('follows what the user added and removed', () => {
    const userData = { absent: { excludedFrom: ['Try next'] }, other: { collections: ['Try next'] }, owned: { collections: ['Try next'] } }
    expect(idsOf(inside, userData)).toEqual(['here', 'other'])
    const { removed, leftOut, forced } = notInCollection(inside, new Set(['here', 'other']), games, userData)
    expect([removed, leftOut, forced].map((list) => list.map(({ id }) => id))).toEqual([['absent'], ['unknown'], ['other']])
  })

  it('previews and explains the same games', () => {
    const preview = previewRules(rulesOf(inside)!, games, {}, now)
    expect(preview.games.map(({ id }) => id)).toEqual(['absent', 'here'])
    expect(preview).toMatchObject({ unknown: [{ field: 'genre', count: 1 }], catalogue: 0 })
    expect(reasons(rulesOf(inside)!, games[0]!, undefined, now)).toEqual(rpg.rules)
    expect(startingPoints(games.slice(0, 4), {}, now, true).genres).toMatchObject([{ name: 'RPG', count: 2 }, { name: 'Racing', count: 1 }])
  })

  it('does not narrow a saved filter to this PC', () => {
    const rules = rulesForView({ kind: 'collection', name: 'Try next' }, [inside], { ...NO_FILTERS, store: 'xbox' })?.rules
    expect(rules).not.toContainEqual({ field: 'installed', is: true })
  })

  it('is saved, and refuses other values', () => {
    expect(parseCollection(JSON.parse(JSON.stringify(inside)))).toEqual(inside)
    expect(parseCollection({ name: 'A', gamePass: false })).toEqual({ name: 'A' })
    expect(parseCollection({ name: 'A', gamePass: 'yes' })).toBeUndefined()
  })
})
