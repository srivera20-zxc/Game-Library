import { describe, expect, it } from 'vitest'
import { changeGames, type UserData as SavedData } from '../../main/user-data'
import { collectionMembers } from '../../shared/collections'
import type { Collection, Game, UserDataChange } from '../../shared/types'
import {
  startsSearch,
  checkCollectionName, isGameOpen, countChoices, countGames, countGenreChoices, countGenres, filterGames, filtersFor, gamesInView, gamesWithHdr, isFiltering, NO_FILTERS, NOTHING_SELECTED, planFlag, planHdr, planMembership, planMove, FIXED_VIEWS, movesOf, planIsGame, planExceptions, notInCollection,
  rulesForView, selectRange, sortGames, toggleGame, type Edit, type Filters, type Sort, type UserData, type View
} from './library'

const NOW = new Date(2026, 5, 15, 12).getTime()
const game = (id: string, over: Partial<Game> = {}): Game => ({
  id, store: 'steam', storeGameId: id, title: id, access: 'owned', installed: false, ...over
})
const byName: Sort = { key: 'name', descending: false }
const ids = (games: Game[], view: View = { kind: 'library' }, filters: Partial<Filters> = {}, sort = byName, userData: UserData = {}, collections: Collection[] = []) => {
  const inView = gamesInView(games, userData, view, collectionMembers(collections, games, userData, NOW), NOW)
  return sortGames(filterGames(inView, userData, filtersFor(view, { ...NO_FILTERS, ...filters }), NOW), sort).map((g) => g.id)
}

describe('views', () => {
  const games = [
    game('owned'),
    game('local', { access: 'local', installed: true }),
    game('passInstalled', { store: 'xbox', access: 'gamepass', installed: true }),
    game('passOnly', { store: 'xbox', access: 'gamepass' })
  ]
  it('keeps uninstalled catalogue games out of My Library', () => {
    expect(ids(games)).toEqual(['local', 'owned', 'passInstalled'])
    expect(ids(games, { kind: 'gamepass' })).toEqual(['passInstalled', 'passOnly'])
  })
  it('leaves a game that was never played out of Recently played', () => {
    expect(ids([game('never', { installed: true, neverPlayed: true }), game('now', { lastPlayedAt: new Date(NOW).toISOString() })], { kind: 'recent' })).toEqual(['now'])
  })
  it('shows hidden games only in Hidden, and counts them that way', () => {
    const data = { owned: { hidden: true, favourite: true, collections: ['Co-op'] }, local: { collections: ['Co-op'] } }
    expect(ids(games, { kind: 'favourites' }, {}, byName, data)).toEqual([])
    expect(ids(games, { kind: 'hidden' }, {}, byName, data)).toEqual(['owned'])
    expect(countGames(games, data, NOW)).toMatchObject({ library: 2, installed: 2, favourites: 0, finished: 0, gamepass: 2, hidden: 1 })
  })
  it('shows tools and extras in one place, and counts them that way', () => {
    const played = new Date(NOW).toISOString()
    const all = [...games, game('tool', { kind: 'extra', installed: true, lastPlayedAt: played }), game('kept', { kind: 'extra' }), game('hiddenTool', { kind: 'extra' })]
    const data: UserData = { local: { isGame: false, favourite: true }, passOnly: { isGame: false }, kept: { favourite: true }, hiddenTool: { hidden: true } }
    expect(ids(all, { kind: 'extras' }, {}, byName, data)).toEqual(['local', 'passOnly', 'tool'])
    expect(ids(all, { kind: 'extras' }, { search: 'too' }, byName, data)).toEqual(['tool'])
    expect(ids(all, { kind: 'library' }, {}, byName, data)).toEqual(['kept', 'owned', 'passInstalled'])
    expect(countGames(all, data, NOW)).toEqual({ library: 3, installed: 1, favourites: 1, recent: 0, finished: 0, gamepass: 1, hidden: 1, extras: 3 })
    for (const kind of FIXED_VIEWS) expect(ids(all, { kind }, {}, byName, data)).toHaveLength(countGames(all, data, NOW)[kind])
  })
  it('keeps finished games in Finished, installed or not', () => {
    const data = { passOnly: { finished: true }, local: { finished: true } }
    expect(ids(games, { kind: 'finished' }, {}, byName, data)).toEqual(['local', 'passOnly'])
    expect(countGames(games, data, NOW).finished).toBe(2)
  })
  it('limits Recently played to the last 90 days', () => {
    const played = [
      game('week', { lastPlayedAt: '2026-06-08T00:00:00Z' }),
      game('year', { lastPlayedAt: '2025-06-08T00:00:00Z' }),
      game('unknown')
    ]
    expect(ids(played, { kind: 'recent' })).toEqual(['week'])
  })
})

describe('search and filters', () => {
  const games = [
    game('bg', { title: "Baldur's Gate 3", installed: true }),
    game('pk', { title: 'Pokémon™ Snap' }),
    game('ep', { title: 'Gate Runner', store: 'epic' })
  ]
  it('ignores punctuation, accents, case and word order', () => {
    expect(ids(games, undefined, { search: 'GATE baldurs' })).toEqual(['bg'])
    expect(ids(games, undefined, { search: 'pokemon snap' })).toEqual(['pk'])
    expect(ids(games, undefined, { search: '  ' })).toHaveLength(3)
  })
  it('combines store and installed filters', () => {
    expect(ids(games, undefined, { store: 'epic' })).toEqual(['ep'])
    expect(ids(games, undefined, { install: 'installed' })).toEqual(['bg'])
    expect(ids(games, undefined, { install: 'notInstalled', store: 'steam' })).toEqual(['pk'])
  })
  it('filters by genre, finished and playtime, and leaves unknown values out', () => {
    const played = [
      game('a', { genres: ['Role-playing', 'Action'], playtimeMinutes: 0 }),
      game('b', { genres: ['Puzzle'], playtimeMinutes: 120 }),
      game('c', { genres: ['Action'], playtimeMinutes: 3000 }),
      game('d')
    ]
    expect(ids(played, undefined, { genres: ['role-playing', 'Puzzle'] })).toEqual(['a', 'b'])
    expect(ids(played, undefined, { finished: 'notFinished' }, byName, { a: { finished: true } })).toEqual(['b', 'c', 'd'])
    expect(ids(played, undefined, { playtime: 'none' })).toEqual(['a'])
    expect(ids(played, undefined, { playtime: 'short' })).toEqual(['a', 'b'])
    expect(ids(played, undefined, { playtime: 'huge' })).toEqual(['c'])
    expect(countGenres(played)).toEqual([{ name: 'Action', count: 2 }, { name: 'Puzzle', count: 1 }, { name: 'Role-playing', count: 1 }])
  })
})

describe('sorting', () => {
  const games = [
    game('none'),
    game('zero', { playtimeMinutes: 0, sizeBytes: 5, lastPlayedAt: '2026-01-01T00:00:00Z' }),
    game('lots', { playtimeMinutes: 900, sizeBytes: 9, lastPlayedAt: '2026-05-01T00:00:00Z' })
  ]
  it.each(['playtime', 'lastPlayed', 'size'] as const)('puts unknown %s last in both directions', (key) => {
    expect(ids(games, undefined, {}, { key, descending: true })).toEqual(['lots', 'zero', 'none'])
    expect(ids(games, undefined, {}, { key, descending: false })).toEqual(['zero', 'lots', 'none'])
  })
  it('puts the newest first in Recently added', () => {
    const added = [game('none'), game('old', { addedAt: '2026-01-01T00:00:00Z' }), game('new', { addedAt: '2026-05-01T00:00:00Z' })]
    expect(ids(added, undefined, {}, { key: 'added', descending: true })).toEqual(['new', 'old', 'none'])
  })
  it('orders numbers in titles naturally', () => {
    expect(ids([game('Part 10'), game('part 2')])).toEqual(['part 2', 'Part 10'])
  })
})

describe('saving a view as a collection', () => {
  const xbox = { store: 'xbox', access: 'gamepass' } as const
  const games = [
    game('rpgInstalled', { length: { low: 100, middle: 200, high: 400 }, vr: 'supported', modes: ['single'], indie: true, genres: ['Role-playing', 'Stealth'], installed: true, playtimeMinutes: 30, lastPlayedAt: new Date(2026, 5, 1).toISOString() }),
    game('rpgOwned', { length: { low: 1000, middle: 2400, high: 4000 }, vr: 'none', modes: ['single', 'multiplayer'], indie: false, genres: ['Role-playing'], playtimeMinutes: 0 }),
    game('rpgFinished', { genres: ['Role-playing'], playtimeMinutes: 900 }),
    game('puzzle', { genres: ['Puzzle'], store: 'epic' }),
    game('unknown'),
    game('passRpg', { ...xbox, modes: ['single'], indie: true, genres: ['Role-playing'] }),
    game('passRpgInstalled', { ...xbox, modes: ['multiplayer', 'coop'], indie: false, genres: ['Role-playing'], installed: true }),
    game('hiddenRpg', { genres: ['Role-playing'] })
  ]
  const data: UserData = { rpgFinished: { finished: true }, puzzle: { favourite: true }, hiddenRpg: { hidden: true, finished: true } }
  const existing: Collection[] = [
    { name: 'Not done', automatic: { match: 'all', rules: [{ field: 'finished', is: false }] } },
    { name: 'Either', automatic: { match: 'any', rules: [{ field: 'finished', is: true }, { field: 'installed', is: true }] } },
    { name: 'By hand' }
  ]
  const views: View[] = [
    ...(['library', 'installed', 'favourites', 'recent', 'finished', 'gamepass'] as const).map((kind) => ({ kind })),
    { kind: 'collection', name: 'Not done' }
  ]
  const filters: Partial<Filters>[] = [
    { genres: ['Role-playing'] },
    { search: 'RPG' },
    { store: 'xbox' },
    { store: 'xbox', genres: ['Role-playing'], install: 'notInstalled' },
    { genres: ['Role-playing', 'Puzzle'], install: 'notInstalled' },
    { genres: ['Role-playing', 'Stealth'], genreMatch: 'all' },
    { finished: 'notFinished', playtime: 'short' },
    { finished: 'finished', store: 'steam' },
    { players: 'single', indie: 'indie', finished: 'notFinished' },
    { players: 'singleOnly' },
    { players: 'multiplayer', store: 'xbox' },
    { indie: 'notIndie' },
    { vr: 'vr' },
    { vr: 'none', indie: 'notIndie' },
    { length: 'short' }
  ]
  it.each(views.flatMap((view) => filters.map((filter) => ({ view, filter }))))('holds what was on screen for $view with $filter', ({ view, filter }) => {
    const automatic = rulesForView(view, existing, { ...NO_FILTERS, ...filter })
    expect(automatic).toBeDefined()
    const saved = { name: 'Saved', automatic }
    expect(ids(games, { kind: 'collection', name: 'Saved' }, {}, byName, data, [saved])).toEqual(ids(games, view, filter, byName, data, existing))
  })
  it('does not offer Indie as a genre too, but keeps a saved rule for it', () => {
    const indie = [game('a', { genres: ['Indie', 'Puzzle'] })]
    expect(countGenres(indie)).toEqual([{ name: 'Puzzle', count: 1 }])
    const saved: Collection = { name: 'Old', automatic: { match: 'all', rules: [{ field: 'genre', anyOf: ['Indie'] }] } }
    expect(ids(indie, { kind: 'collection', name: 'Old' }, {}, byName, {}, [saved])).toEqual(['a'])
  })
  it('turns player and indie filters into rules', () => {
    expect(rulesForView({ kind: 'library' }, [], { ...NO_FILTERS, players: 'singleOnly', indie: 'notIndie', finished: 'notFinished' })).toEqual({
      match: 'all', rules: [{ field: 'players', is: 'singleOnly' }, { field: 'indie', is: false }, { field: 'finished', is: false }]
    })
  })
  it('counts each choice among the games that the other filters leave, and those without data', () => {
    const counts = countChoices(games, data, { ...NO_FILTERS, players: 'single', genres: ['Role-playing'] }, NOW)
    expect(counts.players).toEqual({ choices: { single: 3, singleOnly: 2, multiplayer: 2, coop: 1, couch: 0 }, unknown: 2 })
    expect(counts.indie).toEqual({ choices: { indie: 2, notIndie: 1 }, unknown: 0 })
    expect(counts.vr).toEqual({ choices: { vr: 1, only: 0, none: 1 }, unknown: 1 })
    expect(counts.finished).toEqual({ choices: { notFinished: 3, finished: 0 }, unknown: 0 })
    expect(counts.length).toEqual({ choices: { short: 1, medium: 0, long: 0, huge: 1 }, unknown: 1 })
  })
  it('counts each playtime, and the games without one', () => {
    const { playtime } = countChoices(games, data, { ...NO_FILTERS, playtime: 'huge', genres: ['Role-playing'] }, NOW)
    expect(playtime).toEqual({ choices: { none: 1, short: 2, medium: 0, long: 1, huge: 0 }, unknown: 3 })
  })
  it('counts genres and the games without one among the games that the other filters leave', () => {
    const some = [game('a', { genres: ['Puzzle'], playtimeMinutes: 5 }), game('b', { genres: ['Indie'], playtimeMinutes: 5 }), game('c', { playtimeMinutes: 5 }), game('d')]
    expect(countGenreChoices(some, {}, { ...NO_FILTERS, playtime: 'short', genres: ['Puzzle'] }, NOW)).toEqual({ options: [{ name: 'Puzzle', count: 1 }], unknown: 2 })
    expect(countGenreChoices(some, {}, { ...NO_FILTERS, playtime: 'huge' }, NOW)).toEqual({ options: [], unknown: 0 })
  })
  describe('with all of the ticked genres', () => {
    const some = [game('a', { genres: ['Horror', 'Stealth', 'Action'] }), game('b', { genres: ['Horror', 'stealth'] }), game('c', { genres: ['Horror', 'Racing'] }), game('d', { genres: ['Stealth'] }), game('e')]
    const both = { genres: ['Horror', 'Stealth'], genreMatch: 'all' } as const satisfies Partial<Filters>
    it('shows only the games that have every one', () => {
      expect(ids(some, undefined, { ...both, genres: [...both.genres] })).toEqual(['a', 'b'])
      expect(ids(some, undefined, { ...both, genreMatch: 'any' })).toEqual(['a', 'b', 'c', 'd'])
      expect(ids(some, undefined, { genreMatch: 'all' })).toHaveLength(5)
    })
    it.each([[[]], [['Horror']], [['Horror', 'Stealth']]])('counts what is left after ticking one more than %j', (genres) => {
      const { options, unknown } = countGenreChoices(some, {}, { ...NO_FILTERS, genres, genreMatch: 'all' }, NOW)
      expect(unknown).toBe(1)
      for (const { name, count } of options) expect([name, count]).toEqual([name, ids(some, undefined, { genres: [...new Set([...genres, name])], genreMatch: 'all' }).length])
      expect(options.some(({ name }) => name === 'Racing')).toBe(genres.length < 2)
    })
    it('saves one rule per genre', () => {
      expect(rulesForView({ kind: 'library' }, [], { ...NO_FILTERS, ...both })).toEqual({ match: 'all', rules: [{ field: 'genre', anyOf: ['Horror'] }, { field: 'genre', anyOf: ['Stealth'] }] })
    })
  })
  describe('with the HDR filter', () => {
    const lists: Collection[] = [{ name: 'Bright', hdr: true }, { name: 'Plain' }]
    const own: UserData = {
      chosen: { hdr: true }, byList: { collections: ['Bright'] }, turnedOff: { hdr: false, collections: ['Bright'] }, other: { collections: ['Plain'] }, gone: { hdr: true }
    }
    const some = [...['chosen', 'byList', 'turnedOff', 'other'].map((id) => game(id, { installed: true })), game('gone')]
    const withHdr = gamesWithHdr(some, lists, own, NOW)
    const left = (filters: Partial<Filters>) => filterGames(some, own, { ...NO_FILTERS, ...filters }, NOW, withHdr).map(({ id }) => id)
    it('goes by the choice for the game, then by its collections, and only when installed', () => {
      expect(left({ hdr: 'on' })).toEqual(['chosen', 'byList'])
      expect(left({ hdr: 'off' })).toEqual(['turnedOff', 'other'])
      expect(left({ hdr: 'on', search: 'list' })).toEqual(['byList'])
    })
    it('counts both choices, and applies to the other filters', () => {
      expect(countChoices(some, own, { ...NO_FILTERS, hdr: 'on' }, NOW, withHdr)).toMatchObject({ hdr: { choices: { on: 2, off: 2 }, unknown: 0 }, finished: { choices: { notFinished: 2 } } })
      expect(countGenreChoices(some, own, { ...NO_FILTERS, hdr: 'on' }, NOW, withHdr).unknown).toBe(2)
    })
    it('is a filter that no rule can say', () => {
      expect(isFiltering({ ...NO_FILTERS, hdr: 'off' })).toBe(true)
      expect(isFiltering(NO_FILTERS)).toBe(false)
      expect(rulesForView({ kind: 'installed' }, lists, { ...NO_FILTERS, hdr: 'on', genres: ['Puzzle'] })).toBeUndefined()
    })
  })
  it('gives short rules for the common case', () => {
    expect(rulesForView({ kind: 'library' }, [], { ...NO_FILTERS, genres: ['Role-playing'] })).toEqual({ match: 'all', rules: [{ field: 'genre', anyOf: ['Role-playing'] }] })
  })
  it('has no rules for views that rules cannot describe', () => {
    const search = { ...NO_FILTERS, search: 'x' }
    expect(rulesForView({ kind: 'hidden' }, existing, search)).toBeUndefined()
    expect(rulesForView({ kind: 'extras' }, existing, search)).toBeUndefined()
    expect(rulesForView({ kind: 'collection', name: 'By hand' }, existing, search)).toBeUndefined()
    expect(rulesForView({ kind: 'collection', name: 'Either' }, existing, search)).toBeUndefined()
  })
})

describe('changing many games', () => {
  const saved: SavedData = {
    games: {
      'steam:1': { finished: true, collections: ['RPG'] },
      'steam:2': { favourite: true, hdr: false },
      'steam:4': { excludedFrom: ['RPG'], hdr: true },
      'steam:5': { isGame: false, collections: ['Next'] },
      'steam:6': { isGame: false, favourite: true }
    },
    collections: [{ name: 'RPG' }, { name: 'Next' }]
  }
  const all = ['steam:1', 'steam:2', 'steam:3']
  const more = [...all, 'steam:4']
  const byId = new Map([...more, 'steam:5', 'steam:6', 'steam:7'].map((id) => [id, game(id, id === 'steam:7' ? { kind: 'extra' } : {})]))
  const byRules = (id: string) => id === 'steam:3' || id === 'steam:4'
  const never = () => false
  const apply = (data: SavedData, edit: Edit, which: 'change' | 'undo'): SavedData =>
    edit.steps.reduce((before, step) => {
      const result = changeGames(before, step.ids, step[which])
      if (!result.ok) throw new Error(result.error)
      return result.data
    }, data)
  it.each<[string, Edit, number]>([
    ['finished', planFlag(saved.games, all, 'finished', true), 2],
    ['not finished', planFlag(saved.games, all, 'finished', false), 1],
    ['favourite', planFlag(saved.games, all, 'favourite', true), 2],
    ['hidden', planFlag(saved.games, all, 'hidden', true), 3],
    ['added to a collection', planMembership(saved.games, all, 'rpg', true, never), 2],
    ['removed from a collection', planMembership(saved.games, all, 'RPG', false, never), 1],
    ['added where the rules skip one', planMembership(saved.games, more, 'RPG', true, byRules), 3],
    ['removed where the rules add one', planMembership(saved.games, more, 'RPG', false, byRules), 2],
    ['moved', planMove(saved.games, more, { name: 'RPG', byRules }, { name: 'Next', byRules: never }), 4],
    ['a favourite again', planFlag(saved.games, ['steam:5', 'steam:6'], 'favourite', true), 1],
    ['no favourite, though not a game', planFlag(saved.games, ['steam:5', 'steam:6'], 'favourite', false), 1],
    ['added to a collection, though not a game', planMembership(saved.games, [...all, 'steam:5', 'steam:6'], 'Next', true, never), 5],
    ['moved, though not a game', planMove(saved.games, ['steam:5'], { name: 'Next', byRules: never }, { name: 'RPG', byRules: never }), 1],
    ['this is a game', planIsGame(byId, saved.games, [...more, 'steam:5', 'steam:6', 'steam:7'], true), 3],
    ['not a game', planIsGame(byId, saved.games, [...more, 'steam:5', 'steam:6', 'steam:7'], false), 4],
    ['forced in, excluded or left to the rules', planExceptions(saved.games, 'rpg', new Map([['steam:1', 'out'], ['steam:3', 'rules'], ['steam:4', 'in']])), 2],
    ['HDR on', planHdr(saved.games, more, new Set(['steam:2']), true), 3],
    ['HDR off', planHdr(saved.games, more, new Set(['steam:3']), false), 2]
  ])('undoes %s exactly, also for games that already had it', (_name, edit, changed) => {
    expect(edit.ids).toHaveLength(changed)
    const after = apply(saved, edit, 'change')
    expect(after).not.toEqual(saved)
    expect(apply(after, edit, 'undo')).toEqual(saved)
  })
  it('says which way a change moves things between the games and Tools and extras', () => {
    const tools = new Map(['a', 'b', 'c'].map((id) => [id, game(id, { kind: 'extra' })]))
    const data: UserData = { b: { favourite: true }, c: { collections: ['RPG'], isGame: false } }
    const favourite = (on: boolean) => movesOf(planFlag(data, ['a', 'b', 'c'], 'favourite', on), tools, data)
    expect(favourite(true)).toEqual({ toGames: 2, toExtras: 0 })
    expect(favourite(false)).toEqual({ toGames: 0, toExtras: 1 })
    const held: UserData = { a: { collections: ['RPG'] }, b: { collections: ['RPG'], finished: true }, c: { collections: ['RPG'], hidden: true } }
    expect(movesOf(planMembership(held, ['a', 'b', 'c'], 'rpg', false, never), tools, held)).toEqual({ toGames: 0, toExtras: 1 })
    // Moving on to another collection leaves it a game.
    expect(movesOf(planMove(held, ['a'], { name: 'RPG', byRules: never }, { name: 'Next', byRules: never }), tools, held)).toEqual({ toGames: 0, toExtras: 0 })
  })
  it('excludes a removed game only when the rules would add it again', () => {
    const { games } = apply(saved, planMembership(saved.games, all, 'RPG', false, byRules), 'change')
    expect(games['steam:1']).toEqual({ finished: true })
    expect(games['steam:3']).toEqual({ excludedFrom: ['RPG'] })
  })
  it('lets an excluded game back in through the rules, or by hand when they do not match', () => {
    expect(apply(saved, planMembership(saved.games, ['steam:4'], 'RPG', true, byRules), 'change').games['steam:4']).toEqual({ hdr: true })
    expect(apply(saved, planMembership(saved.games, ['steam:4'], 'RPG', true, never), 'change').games['steam:4']).toEqual({ hdr: true, collections: ['RPG'] })
  })
  it('keeps a game that was forced in, whatever the rules say, and lets go of it again', () => {
    const list = ['a', 'b'].map((id) => game(id, { installed: id === 'a' }))
    const rules: Collection[] = [{ name: 'Here', automatic: { match: 'all', rules: [{ field: 'installed', is: true }] } }]
    const data: SavedData = { games: { a: { excludedFrom: ['Here'] }, b: { excludedFrom: ['Here'] } }, collections: rules }
    const inside = ({ games }: SavedData) => [...collectionMembers(rules, list, games, NOW).get('Here')!]
    expect(inside(data)).toEqual([])
    const forced = apply(data, planExceptions(data.games, 'Here', new Map([['a', 'in'], ['b', 'in']])), 'change')
    expect(inside(forced)).toEqual(['a', 'b'])
    expect(inside(apply(forced, planExceptions(forced.games, 'Here', new Map([['a', 'rules'], ['b', 'rules']])), 'change'))).toEqual(['a'])
    expect(planExceptions(forced.games, 'Here', new Map([['a', 'in']])).ids).toEqual([])
  })
  it('lists the games that are not in a collection, and the ones forced in', () => {
    const list = [game('left', { title: 'B' }), game('left2', { title: 'A' }), game('in'), game('forced'), game('removed'), game('hidden'), game('tool', { kind: 'extra' }), game('pass', { store: 'xbox', access: 'gamepass', installed: false })]
    const data: UserData = { forced: { collections: ['Here'] }, removed: { excludedFrom: ['here'] }, hidden: { hidden: true } }
    const { removed, leftOut, forced } = notInCollection({ name: 'Here' }, new Set(['in', 'forced']), list, data)
    expect([removed, leftOut, forced].map((games) => games.map(({ id }) => id))).toEqual([['removed'], ['left2', 'left'], ['forced']])
  })
  it('moves a game out of one collection and into the other', () => {
    const { games } = apply(saved, planMove(saved.games, ['steam:1', 'steam:3'], { name: 'RPG', byRules }, { name: 'Next', byRules: never }), 'change')
    expect(games['steam:1']).toEqual({ finished: true, collections: ['Next'] })
    expect(games['steam:3']).toEqual({ collections: ['Next'], excludedFrom: ['RPG'] })
    expect(planMove(saved.games, all, { name: 'RPG', byRules }, { name: 'rpg', byRules }).ids).toEqual([])
  })
  it('lets a game follow its collections again when it no longer differs from them', () => {
    const { games } = apply(saved, planHdr(saved.games, ['steam:2'], new Set(['steam:2']), true), 'change')
    expect(games['steam:2']).toEqual({ favourite: true })
  })
})

describe('selecting', () => {
  const listed = ['a', 'b', 'c', 'd', 'e']
  const names = (selection: { ids: ReadonlySet<string> }) => [...selection.ids].sort().join('')
  it('adds and removes single games', () => {
    const one = toggleGame(toggleGame(NOTHING_SELECTED, 'a'), 'c')
    expect(names(one)).toBe('ac')
    expect(names(toggleGame(one, 'a'))).toBe('c')
  })
  it('resizes a range from where it started, and keeps what was selected before', () => {
    const start = toggleGame(toggleGame(NOTHING_SELECTED, 'e'), 'b')
    const wide = selectRange(start, listed, 'b', 'd')
    expect(names(wide)).toBe('bcde')
    expect(names(selectRange(wide, listed, 'd', 'a'))).toBe('abe')
  })
  it('starts from the given game when there is no usable start', () => {
    expect(names(selectRange(NOTHING_SELECTED, listed, 'b', 'c'))).toBe('bc')
    expect(names(selectRange(toggleGame(NOTHING_SELECTED, 'gone'), listed, 'c', 'd'))).toBe('cdgone')
  })
})

describe('collections', () => {
  it('tidies names, and rejects blanks and duplicates', () => {
    expect(checkCollectionName('  Couch   co-op ', [])).toEqual({ ok: true, name: 'Couch co-op' })
    expect(checkCollectionName(' ', []).ok).toBe(false)
    expect(checkCollectionName('rpg', ['RPG']).ok).toBe(false)
    expect(checkCollectionName('rpg', ['RPG'], 'RPG')).toEqual({ ok: true, name: 'rpg' })
  })
})

it.each([
  ['a', {}, true], ['7', {}, true], ['é', {}, true], ['Dead', {}, true], ['ł', { ctrlKey: true, altKey: true, altGraph: true }, true],
  [' ', {}, false], ['Enter', {}, false], ['F5', {}, false], ['c', { ctrlKey: true }, false], ['f', { altKey: true }, false]
])('the key %s starts a search: %o %s', (key, held, expected) => {
  const { altGraph = false, ...keys } = held as { altGraph?: boolean; ctrlKey?: boolean; altKey?: boolean }
  expect(startsSearch({ key, ctrlKey: false, altKey: false, metaKey: false, ...keys, getModifierState: () => altGraph })).toBe(expected)
})

it('sees an open game, but not a tool that is always open', () => {
  const games = [game('a'), game('tool', { kind: 'extra' })]
  expect(isGameOpen({ games, userData: {} })).toBe(false)
  expect(isGameOpen({ games, userData: {}, running: ['tool'] })).toBe(false)
  expect(isGameOpen({ games, userData: {}, running: ['tool', 'a'] })).toBe(true)
  expect(isGameOpen({ games, userData: { tool: { isGame: true } }, running: ['tool'] })).toBe(true)
})
