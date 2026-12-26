import { describe, expect, it } from 'vitest'
import { parseRule } from '../../shared/collections'
import type { CollectionRule, Game } from '../../shared/types'
import { describeRule, freeName, narrowings, previewRules, RULE_FIELDS, startingPoints, suggestName, withUnknown, describeValue, rulesAgainst } from './rules'

const NOW = new Date(2026, 5, 15).getTime()
const GB = 1024 ** 3
const game = (id: string, over: Partial<Game> = {}): Game => ({ id, store: 'steam', storeGameId: id, title: id, access: 'owned', installed: false, ...over })
const all = (...rules: CollectionRule[]) => ({ match: 'all' as const, rules })

describe('rules in words', () => {
  it.each<[CollectionRule, string]>([
    [{ field: 'finished', is: false }, 'Not finished'],
    [{ field: 'players', is: 'single' }, 'Single-player'],
    [{ field: 'players', is: 'singleOnly' }, 'Single-player only'],
    [{ field: 'players', is: 'single', orUnknown: true }, 'Single-player, or not known'],
    [{ field: 'indie', is: false }, 'Not indie'],
    [{ field: 'length', is: 'medium' }, 'Length 5 to 15 hours'],
    [{ field: 'length', is: 'short' }, 'Length up to 5 hours'],
    [{ field: 'store', anyOf: ['steam', 'epic', 'xbox'] }, 'Store is Steam, Epic or Xbox'],
    [{ field: 'genre', anyOf: ['Role-playing'] }, 'Genre is Role-playing'],
    [{ field: 'playtime', is: 'atMost', minutes: 0 }, 'Not played'],
    [{ field: 'playtime', is: 'atLeast', minutes: 90 }, 'Played at least 1.5 hours'],
    [{ field: 'size', is: 'atLeast', bytes: 20 * GB }, 'Takes up at least 20 GB'],
    [{ field: 'lastPlayed', is: 'notWithin', days: 90 }, 'Not played in the last 3 months'],
    [{ field: 'added', is: 'within', days: 7 }, 'Added in the last 7 days']
  ])('%j', (rule, text) => expect(describeRule(rule)).toBe(text))
})

describe('suggested names', () => {
  it('come from the rules and keep the spelling of genres', () => {
    expect(suggestName(all({ field: 'genre', anyOf: ['Role-playing'] }), [])).toBe('Role-playing')
    expect(suggestName(all({ field: 'installed', is: true }, { field: 'genre', anyOf: ['MOBA', '4X'] }, { field: 'finished', is: false }), [])).toBe('Installed, MOBA or 4X, not finished')
  })
  it('can continue the name of a starting point', () => {
    expect(suggestName(all({ field: 'indie', is: true }, { field: 'players', is: 'coop' }), [], 'Single-player backlog')).toBe('Single-player backlog, indie, co-op')
  })
  it('are free and never too long', () => {
    expect(freeName('RPG', ['rpg', 'RPG 2'])).toBe('RPG 3')
    expect(freeName('x'.repeat(90), ['x'.repeat(56)]).length).toBeLessThanOrEqual(60)
  })
})

describe('starting points', () => {
  const names = (games: Game[]) => startingPoints(games, {}, NOW).ready.map(({ name }) => name)
  it('are offered only when the data they need is there', () => {
    expect(names([game('a')])).toEqual(['Finished'])
    expect(names([game('a', { playtimeMinutes: 0 })])).toEqual(['Not started', 'Finished'])
    expect(names([game('a', { installed: true, sizeBytes: 1, lastPlayedAt: '2026-01-01T00:00:00Z' })])).toEqual(['Installed and not finished', 'Short on space', 'Installed but not played recently', 'Finished'])
    expect(names([game('a', { installed: true, neverPlayed: true })])).toEqual(['Installed and not finished', 'Installed but not played recently', 'Finished'])
    expect(names([game('a', { access: 'gamepass', addedAt: '2026-01-01T00:00:00Z' })])).toEqual(['Finished', 'Game Pass on this PC', 'Recently added'])
  })
  it('help with a backlog when they hold games', () => {
    const games = [game('a', { modes: ['single'], indie: true }), game('b', { modes: ['multiplayer'], indie: false }), game('c')]
    expect(names(games)).toEqual(['Single-player backlog', 'Indie backlog', 'Big games to play', 'Finished'])
    expect(startingPoints(games, { a: { finished: true } }, NOW).ready.map(({ name }) => name)).toEqual(['Big games to play', 'Finished'])
    // Not for games that are only in the Game Pass catalogue.
    expect(names([game('a', { modes: ['single'], indie: true, access: 'gamepass', store: 'xbox' })])).toEqual(['Finished', 'Game Pass on this PC'])
  })
  it('can be narrowed by rules that leave some games but not all', () => {
    const games = [
      game('a', { modes: ['single'], indie: true, genres: ['Puzzle'] }),
      game('b', { modes: ['single', 'multiplayer'], indie: false, genres: ['Racing', 'Puzzle'] }),
      game('c', { modes: ['single'], genres: ['Puzzle'] })
    ]
    const { automatic } = startingPoints(games, {}, NOW).ready[0]!
    const offered = (rules: CollectionRule[]) => narrowings(rules, games, {}, NOW).filter(({ isOn }) => !isOn).map(({ rule, count }) => [describeRule(rule), count])
    expect(offered(automatic.rules)).toEqual([['Indie', 1], ['Not indie', 1], ['Single-player only', 2], ['Genre is Racing', 1]])
    expect(narrowings([{ field: 'genre', anyOf: ['Racing'] }], games, {}, NOW)).toEqual([{ rule: { field: 'genre', anyOf: ['Racing'] }, isOn: true, count: 1 }])
  })
  it('say how many games they hold, and offer the genres in the library', () => {
    const games = [
      game('a', { genres: ['Role-playing'], playtimeMinutes: 0 }),
      game('b', { genres: ['Role-playing', 'Puzzle'], playtimeMinutes: 0 }),
      game('c', { genres: ['Racing'], access: 'gamepass', store: 'xbox' })
    ]
    const { ready, genres } = startingPoints(games, { a: { finished: true } }, NOW)
    expect(ready[0]).toMatchObject({ name: 'Not started', count: 1 })
    expect(genres.map(({ name, count }) => [name, count])).toEqual([['Role-playing', 2], ['Puzzle', 1]])
  })
})

describe('the preview', () => {
  it('counts games left out only by an unknown value, and those only in the catalogue', () => {
    const games = [
      game('match', { genres: ['Puzzle'], playtimeMinutes: 5 }),
      game('noPlaytime', { genres: ['Puzzle'] }),
      game('noGenre', { playtimeMinutes: 5 }),
      game('neither'),
      game('other', { genres: ['Racing'] }),
      game('catalogue', { genres: ['Puzzle'], playtimeMinutes: 5, access: 'gamepass', store: 'xbox' })
    ]
    const preview = previewRules(all({ field: 'genre', anyOf: ['Puzzle'] }, { field: 'playtime', is: 'atMost', minutes: 60 }), games, {}, NOW)
    expect(preview.games.map(({ id }) => id)).toEqual(['match'])
    expect(preview.unknown).toEqual([{ field: 'playtime', count: 2 }, { field: 'genre', count: 2 }])
    expect(preview.catalogue).toBe(1)
  })
})

it('says which rules keep a game out, and what the game has instead', () => {
  const both = game('both', { indie: false, modes: ['single', 'multiplayer'] })
  const why = (rules: CollectionRule[], match: 'all' | 'any' = 'all', of = both) =>
    rulesAgainst({ match, rules }, of, {}, NOW).map(({ rule, known }) => [describeRule(rule), known ? describeValue(rule.field, of, {}, NOW) : undefined])
  const [indie, alone, open]: CollectionRule[] = [{ field: 'indie', is: true }, { field: 'players', is: 'singleOnly' }, { field: 'finished', is: false }]
  expect(why([indie!, alone!, open!])).toEqual([['Indie', 'Not indie'], ['Single-player only', 'Single-player, Multiplayer']])
  expect(why([indie!, alone!], 'any')).toHaveLength(2)
  expect(why([indie!, open!], 'any')).toEqual([])
  expect(why([indie!], 'all', game('unknown'))).toEqual([['Indie', undefined]])
  expect(why([{ ...indie!, orUnknown: true }], 'all', game('unknown'))).toEqual([])
})

it('lets unknown values in, and leaves a rule that still counts when that is undone', () => {
  const rule: CollectionRule = { field: 'indie', is: true }
  expect(parseRule(withUnknown(rule, true))).toEqual({ ...rule, orUnknown: true })
  expect(parseRule(withUnknown(withUnknown(rule, true), false))).toEqual(rule)
})

it('starts each rule in the builder either complete or visibly empty', () => {
  const open = Object.values(RULE_FIELDS).filter(({ start }) => !parseRule(start)).map(({ start }) => start.field)
  expect(open).toEqual(['genre', 'store', 'title'])
})
