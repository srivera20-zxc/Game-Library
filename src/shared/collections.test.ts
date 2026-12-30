import { describe, expect, it } from 'vitest'
import { collectionMembers, createMatcher, normalise, parseCollection, parseRule, reasons, wantsHdr, type Outcome } from './collections'
import type { CollectionRule, Game, UserGameData } from './types'

// Local time, because days are counted by the user's calendar.
const NOW = new Date(2026, 5, 15, 9).getTime()
const day = (daysAgo: number, hour = 12) => new Date(2026, 5, 15 - daysAgo, hour).toISOString()
const game = (over: Partial<Game> = {}): Game => ({ id: 'steam:1', store: 'steam', storeGameId: '1', title: 'Game', access: 'owned', installed: false, ...over })
const catalogue = (over: Partial<Game> = {}) => game({ id: 'xbox:1', store: 'xbox', access: 'gamepass', ...over })
const check = (rules: CollectionRule[], over: Partial<Game> = {}, data?: UserGameData, match: 'all' | 'any' = 'all'): Outcome =>
  createMatcher({ match, rules }, NOW).check(game(over), data)

describe('each rule', () => {
  it.each<[CollectionRule, Partial<Game>, UserGameData, Partial<Game>, UserGameData]>([
    [{ field: 'installed', is: true }, { installed: true }, {}, {}, {}],
    [{ field: 'installed', is: false }, {}, {}, { installed: true }, {}],
    [{ field: 'finished', is: true }, {}, { finished: true }, {}, {}],
    [{ field: 'finished', is: false }, {}, {}, {}, { finished: true }],
    [{ field: 'favourite', is: true }, {}, { favourite: true }, {}, { finished: true }],
    [{ field: 'favourite', is: false }, {}, {}, {}, { favourite: true }],
    [{ field: 'gamePass', is: true }, { access: 'gamepass' }, {}, {}, {}],
    [{ field: 'gamePass', is: false }, { access: 'local', installed: true }, {}, { access: 'gamepass', installed: true }, {}],
    [{ field: 'indie', is: true }, { indie: true }, {}, { indie: false }, {}],
    [{ field: 'indie', is: false }, { indie: false }, {}, { indie: true }, {}],
    [{ field: 'players', is: 'single' }, { modes: ['single', 'multiplayer'] }, {}, { modes: ['multiplayer'] }, {}],
    [{ field: 'players', is: 'singleOnly' }, { modes: ['single'] }, {}, { modes: ['single', 'multiplayer'] }, {}],
    [{ field: 'players', is: 'singleOnly' }, { modes: ['single'] }, {}, { modes: ['multiplayer'] }, {}],
    [{ field: 'players', is: 'multiplayer' }, { modes: ['multiplayer', 'coop'] }, {}, { modes: ['single'] }, {}],
    [{ field: 'players', is: 'coop' }, { modes: ['multiplayer', 'coop'] }, {}, { modes: ['multiplayer'] }, {}],
    [{ field: 'players', is: 'couch' }, { modes: ['multiplayer', 'couch'] }, {}, { modes: ['multiplayer', 'coop'] }, {}],
    [{ field: 'vr', is: 'vr' }, { vr: 'supported' }, {}, { vr: 'none' }, {}],
    [{ field: 'vr', is: 'vr' }, { vr: 'only' }, {}, { vr: 'none' }, {}],
    [{ field: 'vr', is: 'only' }, { vr: 'only' }, {}, { vr: 'supported' }, {}],
    [{ field: 'vr', is: 'none' }, { vr: 'none' }, {}, { vr: 'supported' }, {}],
    [{ field: 'length', is: 'short' }, { length: { low: 60, middle: 300, high: 900 } }, {}, { length: { low: 60, middle: 301, high: 900 } }, {}],
    [{ field: 'length', is: 'medium' }, { length: { low: 60, middle: 900, high: 900 } }, {}, { length: { low: 60, middle: 300, high: 900 } }, {}],
    [{ field: 'length', is: 'long' }, { length: { low: 60, middle: 2399, high: 3000 } }, {}, { length: { low: 60, middle: 900, high: 3000 } }, {}],
    [{ field: 'length', is: 'huge' }, { length: { low: 60, middle: 2400, high: 3000 } }, {}, { length: { low: 60, middle: 2399, high: 3000 } }, {}],
    [{ field: 'store', anyOf: ['epic', 'steam'] }, { store: 'epic' }, {}, { store: 'xbox' }, {}],
    [{ field: 'genre', anyOf: ['role-PLAYING', 'Puzzle'] }, { genres: ['Action', 'Role-playing'] }, {}, { genres: ['Role'] }, {}],
    [{ field: 'title', contains: 'GATE baldurs' }, { title: "Baldur's Gate 3" }, {}, { title: 'Gate Runner' }, {}],
    [{ field: 'playtime', is: 'atLeast', minutes: 60 }, { playtimeMinutes: 60 }, {}, { playtimeMinutes: 59 }, {}],
    [{ field: 'playtime', is: 'atMost', minutes: 0 }, { playtimeMinutes: 0 }, {}, { playtimeMinutes: 1 }, {}],
    [{ field: 'size', is: 'atLeast', bytes: 100 }, { installed: true, sizeBytes: 100 }, {}, { installed: true, sizeBytes: 99 }, {}],
    [{ field: 'size', is: 'atMost', bytes: 100 }, { installed: true, sizeBytes: 100 }, {}, { installed: false }, {}],
    [{ field: 'lastPlayed', is: 'within', days: 30 }, { lastPlayedAt: day(5) }, {}, { lastPlayedAt: day(40) }, {}],
    [{ field: 'lastPlayed', is: 'notWithin', days: 30 }, { lastPlayedAt: day(40) }, {}, { lastPlayedAt: day(5) }, {}],
    [{ field: 'added', is: 'within', days: 7 }, { addedAt: day(1) }, {}, { addedAt: day(9) }, {}],
    [{ field: 'added', is: 'notWithin', days: 7 }, { addedAt: day(9) }, {}, { addedAt: day(1) }, {}]
  ])('%j', (rule, yes, yesData, no, noData) => {
    expect(check([rule], yes, yesData)).toBe('in')
    expect(check([rule], no, noData)).toBe('out')
  })
})

describe('unknown values', () => {
  it.each<CollectionRule>([
    { field: 'indie', is: true },
    { field: 'indie', is: false },
    { field: 'players', is: 'single' },
    { field: 'players', is: 'singleOnly' },
    { field: 'players', is: 'multiplayer' },
    { field: 'vr', is: 'vr' },
    { field: 'vr', is: 'none' },
    { field: 'length', is: 'short' },
    { field: 'length', is: 'huge' },
    { field: 'playtime', is: 'atMost', minutes: 60 },
    { field: 'playtime', is: 'atLeast', minutes: 0 },
    { field: 'genre', anyOf: ['Action'] },
    { field: 'size', is: 'atMost', bytes: 1 },
    { field: 'lastPlayed', is: 'notWithin', days: 1 },
    { field: 'added', is: 'notWithin', days: 1 }
  ])('never match %j', (rule) => {
    expect(check([rule], { installed: true })).toBe('unknown')
    expect(check([rule], { installed: true, genres: [], lastPlayedAt: 'soon', addedAt: '' })).toBe('unknown')
  })
  it('count as never played only when the store reports a playtime of 0', () => {
    expect(check([{ field: 'lastPlayed', is: 'notWithin', days: 30 }], { playtimeMinutes: 0 })).toBe('in')
    expect(check([{ field: 'lastPlayed', is: 'within', days: 30 }], { playtimeMinutes: 0 })).toBe('out')
    expect(check([{ field: 'lastPlayed', is: 'notWithin', days: 30 }], { playtimeMinutes: 50 })).toBe('unknown')
  })
  it('count as never played when the file on this PC says so, unless the store has seen play', () => {
    const over = (more: Partial<Game> = {}) => ({ installed: true, neverPlayed: true, ...more })
    const outcomes = (more?: Partial<Game>) =>
      (['notWithin', 'within'] as const).map((is) => check([{ field: 'installed', is: true }, { field: 'lastPlayed', is, days: 90 }], over(more)))
    expect(outcomes()).toEqual(['in', 'out'])
    expect(outcomes({ playtimeMinutes: 50 })).toEqual(['unknown', 'unknown'])
    expect(outcomes({ lastPlayedAt: day(3) })).toEqual(['out', 'in'])
    // The file has no hours, so the playtime stays unknown.
    expect(check([{ field: 'playtime', is: 'atMost', minutes: 0 }], over())).toBe('unknown')
  })
  it('are reported only when they alone keep the game out', () => {
    const rules: CollectionRule[] = [{ field: 'installed', is: true }, { field: 'genre', anyOf: ['Action'] }, { field: 'playtime', is: 'atMost', minutes: 5 }]
    expect(check(rules, { installed: true })).toBe('unknown')
    expect(createMatcher({ match: 'all', rules }, NOW).missing(game({ installed: true, playtimeMinutes: 1 }), undefined)).toEqual(['genre'])
    expect(check(rules)).toBe('out')
    expect(check(rules, { installed: true }, undefined, 'any')).toBe('in')
    expect(check(rules, {}, undefined, 'any')).toBe('unknown')
  })
})

describe('unknown values that a rule lets in', () => {
  const single: CollectionRule = { field: 'players', is: 'single' }
  const open: CollectionRule = { ...single, orUnknown: true }
  it('takes games without the value, and still leaves out those that do not match', () => {
    expect(check([single])).toBe('unknown')
    expect(check([open])).toBe('in')
    expect(check([open], { modes: ['multiplayer'] })).toBe('out')
    expect(check([open], { modes: ['single'] })).toBe('in')
  })
  it('counts for its own rule only', () => {
    expect(check([open, { field: 'indie', is: true }])).toBe('unknown')
    expect(check([open, { field: 'indie', is: true, orUnknown: true }])).toBe('in')
    expect(check([open, { field: 'installed', is: true }])).toBe('out')
  })
  it('works with any of the rules', () => {
    expect(check([open, { field: 'installed', is: true }], {}, undefined, 'any')).toBe('in')
    expect(check([single, { field: 'installed', is: true }], {}, undefined, 'any')).toBe('unknown')
  })
  it('does not bring in the Game Pass catalogue', () => {
    expect(createMatcher({ match: 'all', rules: [open] }, NOW).check(catalogue(), undefined)).toBe('out')
  })
  it('is read back as saved, and only for fields that can miss a value', () => {
    expect(parseRule(open)).toEqual(open)
    expect(parseRule({ ...single, orUnknown: false })).toBeUndefined()
    expect(parseRule({ field: 'installed', is: true, orUnknown: true })).toBeUndefined()
    expect(parseRule({ field: 'title', contains: 'a', orUnknown: true })).toBeUndefined()
  })
})

describe('days', () => {
  const within: CollectionRule = { field: 'lastPlayed', is: 'within', days: 30 }
  it('are whole calendar days, so a game shown as 30 days ago is within 30 days', () => {
    expect(check([within], { lastPlayedAt: day(30, 0) })).toBe('in')
    expect(check([within], { lastPlayedAt: day(31, 23) })).toBe('out')
    expect(check([{ ...within, is: 'notWithin' }], { lastPlayedAt: day(31, 23) })).toBe('in')
  })
  it('move games out as time passes', () => {
    const played = game({ lastPlayedAt: day(0) })
    const at = (daysLater: number) => createMatcher({ match: 'all', rules: [within] }, new Date(2026, 5, 15 + daysLater).getTime()).check(played, undefined)
    expect([at(30), at(31)]).toEqual(['in', 'out'])
  })
  it('accept a date in the future from a wrong clock', () => {
    expect(check([within], { lastPlayedAt: day(-3) })).toBe('in')
  })
})

describe('combining rules', () => {
  const rules: CollectionRule[] = [{ field: 'installed', is: true }, { field: 'finished', is: true }]
  it('needs every rule for all, and one for any', () => {
    expect(check(rules, { installed: true })).toBe('out')
    expect(check(rules, { installed: true }, { finished: true })).toBe('in')
    expect(check(rules, { installed: true }, undefined, 'any')).toBe('in')
    expect(check(rules, {}, undefined, 'any')).toBe('out')
  })
  it('matches nothing without rules', () => {
    expect(check([])).toBe('out')
    expect(check([], {}, undefined, 'any')).toBe('out')
  })
})

describe('Game Pass games that are not installed', () => {
  const rpg: CollectionRule = { field: 'genre', anyOf: ['Role-playing'] }
  const of = (rules: CollectionRule[], data?: UserGameData, match: 'all' | 'any' = 'all') =>
    createMatcher({ match, rules }, NOW).check(catalogue({ genres: ['Role-playing'] }), data)
  it('stay out unless a rule asks for them', () => {
    expect(of([rpg])).toBe('out')
    expect(of([rpg, { field: 'installed', is: false }])).toBe('out')
    expect(createMatcher({ match: 'all', rules: [rpg] }, NOW).check(catalogue({ genres: ['Role-playing'], installed: true }), undefined)).toBe('in')
  })
  it('come in through Game Pass, Xbox, favourites and finished', () => {
    expect(of([rpg, { field: 'gamePass', is: true }])).toBe('in')
    expect(of([rpg, { field: 'store', anyOf: ['steam', 'xbox'] }])).toBe('in')
    expect(of([{ field: 'favourite', is: true }], { favourite: true })).toBe('in')
    expect(of([{ field: 'finished', is: true }], { finished: true })).toBe('in')
  })
  it('need the asking rule itself to match when any rule will do', () => {
    expect(of([rpg, { field: 'finished', is: true }], undefined, 'any')).toBe('out')
    expect(of([rpg, { field: 'finished', is: true }], { finished: true }, 'any')).toBe('in')
  })
})

describe('collections', () => {
  const games = [game({ id: 'steam:1', installed: true }), game({ id: 'steam:2' }), game({ id: 'steam:3', installed: true }), catalogue()]
  const installed = { name: 'On this PC', automatic: { match: 'all' as const, rules: [{ field: 'installed' as const, is: true }] } }
  it('hold what matches plus what was added by hand, but never hidden games', () => {
    const data = { 'steam:2': { collections: ['on this pc', 'Mine'] }, 'steam:3': { hidden: true, collections: ['Mine'] }, 'xbox:1': { collections: ['Mine'] } }
    const members = collectionMembers([installed, { name: 'Mine' }, { name: 'Empty' }], games, data, NOW)
    expect([...members.get('On this PC')!]).toEqual(['steam:1', 'steam:2'])
    expect([...members.get('Mine')!]).toEqual(['steam:2', 'xbox:1'])
    expect(members.get('Empty')!.size).toBe(0)
  })
  it('skip excluded games, unless they were added by hand', () => {
    const data = { 'steam:1': { excludedFrom: ['on THIS pc'] }, 'steam:3': { excludedFrom: ['On this PC'], collections: ['On this PC'] } }
    expect([...collectionMembers([installed], games, data, NOW).get('On this PC')!]).toEqual(['steam:3'])
  })
  it('turn HDR on for the games in them, unless the game says otherwise', () => {
    const [on, other] = [[{ ...installed, hdr: true }, { name: 'Mine', hdr: true }], [installed, { name: 'Mine' }]]
    expect(wantsHdr(games[0]!, on, undefined, NOW)).toBe(true)
    expect(wantsHdr(games[0]!, on, { hdr: false }, NOW)).toBe(false)
    expect(wantsHdr(games[0]!, on, { excludedFrom: ['On this PC'] }, NOW)).toBe(false)
    expect(wantsHdr(games[1]!, on, undefined, NOW)).toBe(false)
    expect(wantsHdr(games[1]!, on, { collections: ['Mine'] }, NOW)).toBe(true)
    expect(wantsHdr(games[0]!, other, undefined, NOW)).toBe(false)
    expect(wantsHdr(games[0]!, other, { hdr: true }, NOW)).toBe(true)
  })
  it('keep their options when read from outside', () => {
    expect(parseCollection({ name: 'Mine', hdr: true })).toEqual({ name: 'Mine', hdr: true })
    expect(parseCollection({ ...installed, hdr: true })).toEqual({ ...installed, hdr: true })
    expect(parseCollection({ name: 'Mine', hdr: false })).toEqual({ name: 'Mine' })
    expect(parseCollection({ name: 'Mine', hdr: 'yes' })).toBeUndefined()
    expect(parseCollection({ name: 'Mine', colour: 'red' })).toBeUndefined()
  })
  it('name the rules that put a game in', () => {
    const automatic = { match: 'any' as const, rules: [...installed.automatic.rules, { field: 'finished' as const, is: true }] }
    expect(reasons(automatic, games[0]!, undefined, NOW)).toEqual([{ field: 'installed', is: true }])
    expect(reasons(automatic, games[1]!, undefined, NOW)).toEqual([])
  })
})

describe('reading rules from outside', () => {
  it('reads rules about players and indie', () => {
    for (const rule of [{ field: 'players', is: 'singleOnly' }, { field: 'players', is: 'couch' }, { field: 'indie', is: false }]) expect(parseRule(rule)).toEqual(rule)
  })
  it('keeps valid rules and removes repeats', () => {
    expect(parseRule({ field: 'genre', anyOf: ['RPG', 'rpg'] })).toEqual({ field: 'genre', anyOf: ['rpg'] })
    expect(parseCollection({ name: ' Backlog ', automatic: { match: 'any', rules: [{ field: 'added', is: 'within', days: 7 }] } })).toEqual({
      name: 'Backlog', automatic: { match: 'any', rules: [{ field: 'added', is: 'within', days: 7 }] }
    })
    expect(parseCollection({ name: 'By hand', automatic: undefined })).toEqual({ name: 'By hand' })
  })
  it.each<[string, unknown]>([
    ['no object', null],
    ['unknown field', { field: 'price', is: true }],
    ['extra key', { field: 'installed', is: true, or: 1 }],
    ['missing key', { field: 'playtime', is: 'atMost' }],
    ['text for a yes or no', { field: 'finished', is: 'yes' }],
    ['unknown way to play', { field: 'players', is: 'solo' }],
    ['a list of ways to play', { field: 'players', is: ['single'] }],
    ['text for indie', { field: 'indie', is: 'true' }],
    ['unknown store', { field: 'store', anyOf: ['itch'] }],
    ['empty list', { field: 'genre', anyOf: [] }],
    ['long list', { field: 'genre', anyOf: Array.from({ length: 51 }, (_, i) => `g${i}`) }],
    ['punctuation only', { field: 'title', contains: '!!!' }],
    ['long text', { field: 'title', contains: 'x'.repeat(101) }],
    ['negative playtime', { field: 'playtime', is: 'atMost', minutes: -1 }],
    ['NaN', { field: 'size', is: 'atMost', bytes: NaN }],
    ['zero days', { field: 'added', is: 'within', days: 0 }],
    ['wrong comparison', { field: 'lastPlayed', is: 'atMost', days: 3 }]
  ])('rejects a rule with %s', (_name, rule) => {
    expect(parseRule(rule)).toBeUndefined()
  })
  it('allows 1 to 20 rules', () => {
    const make = (count: number) => parseCollection({ name: 'x', automatic: { match: 'all', rules: Array(count).fill({ field: 'installed', is: true }) } })
    expect([make(0), make(21)]).toEqual([undefined, undefined])
    expect(make(20)?.automatic?.rules).toHaveLength(20)
  })
})

it('reads letters with dots between them as one word', () => {
  expect(['S.T.A.L.K.E.R. 2: Heart', 'F.E.A.R.', 's.t.a', 'Dr. Mario', 'Vol.2 B.C'].map(normalise)).toEqual(['stalker 2 heart', 'fear', 'sta', 'dr mario', 'vol 2 bc'])
})
