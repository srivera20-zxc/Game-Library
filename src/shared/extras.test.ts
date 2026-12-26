import { describe, expect, it } from 'vitest'
import { collectionMembers, createMatcher, reasons, wantsHdr } from './collections'
import { isExtra } from './extras'
import type { Collection, Game, UserGameData } from './types'

const game = (over: Partial<Game> = {}): Game => ({ id: 'epic:1', store: 'epic', storeGameId: '1', title: 'Iron Vale', access: 'owned', installed: true, ...over })
const titled = (title: string, over: Partial<Game> = {}) => isExtra(game({ title, ...over }), undefined)

describe('titles, when the store does not say what it is', () => {
  it.each([
    'Iron Vale Benchmark', 'Iron Vale: Benchmark Tool', 'Star Harbor Bonus Content', 'Star Harbor – Digital Artbook', 'Star Harbor Art Book', 'Iron Vale - Dedicated Server',
    'Iron Vale Playtest', 'Iron Vale Tech Beta', 'Iron Vale (Beta)', 'IRON VALE™ [BETA]', 'Iron Vale: Winds Beta test', 'IronVale2Beta', 'Iron Vale Open Beta™'
  ])('moves %s', (title) => expect(titled(title)).toBe(true))

  it.each([
    'Beta Station', 'Beta', 'The Beta', 'Alpha & Beta', 'Alpha and Beta', 'Alphabeta', 'Beta 3000', 'Iron Beta Runner', 'Betafall', 'Tibeta', 'Iron Vale Betas',
    'Benchmark', 'The Benchmark', 'Benchmark Your Skills', 'Benchmarked', 'The Playtester', 'Playtest', 'Playtest Island', 'Bonus Content Hunter', 'Artbook', 'Artbook Stories',
    'Dedicated Server Tycoon', 'Bonus Stage', 'Tool Shed', 'Iron Vale Demo', 'Iron Vale', '™', ''
  ])('leaves %s', (title) => expect(titled(title)).toBe(false))
})

describe('what decides', () => {
  it('is the store before the title', () => {
    expect(titled('Deskscape', { kind: 'extra' })).toBe(true)
    expect(titled('Iron Vale Beta', { kind: 'game' })).toBe(false)
  })
  it('never guesses about the Game Pass catalogue', () => {
    expect(titled('Iron Vale Beta', { store: 'xbox', access: 'gamepass' })).toBe(false)
    expect(titled('Iron Vale Beta', { store: 'xbox', access: 'local' })).toBe(true)
  })
  it.each<[string, UserGameData, boolean]>([
    ['a favourite', { favourite: true }, false],
    ['finished', { finished: true }, false],
    ['added by hand', { collections: ['Mine'] }, false],
    ['only excluded', { excludedFrom: ['Mine'] }, true],
    ['only given HDR', { hdr: true }, true],
    ['in no collection any more', { favourite: false, collections: [] }, true],
    ['called a game', { isGame: true }, false],
    ['called not a game, over anything else', { isGame: false, favourite: true, collections: ['Mine'] }, true]
  ])('is what the user did with it: %s', (_name, data, expected) => {
    expect(isExtra(game({ title: 'Deskscape', kind: 'extra' }), data)).toBe(expected)
    expect(isExtra(game({ title: 'Iron Vale Benchmark' }), data)).toBe(expected)
  })
  it('lets the user take out a real game', () => {
    expect(isExtra(game({ kind: 'game' }), { isGame: false })).toBe(true)
    expect(isExtra(game({ access: 'gamepass', store: 'xbox' }), { isGame: false })).toBe(true)
  })
})

describe('collections', () => {
  const NOW = Date.now()
  const installed: Collection = { name: 'Installed', automatic: { match: 'all', rules: [{ field: 'installed', is: true }] }, hdr: true }
  const tool = game({ id: 'steam:2', store: 'steam', storeGameId: '2', title: 'Deskscape', kind: 'extra' })
  const members = (data: Record<string, UserGameData> = {}) => {
    const all = collectionMembers([installed, { name: 'Mine' }], [game(), tool], data, NOW)
    return [...all.values()].map((ids) => [...ids])
  }
  it('skip them, also for HDR and for the reasons shown', () => {
    expect(members()).toEqual([['epic:1'], []])
    expect(createMatcher(installed.automatic!, NOW).check(tool, undefined)).toBe('out')
    expect(reasons(installed.automatic!, tool, undefined, NOW)).toEqual([])
    expect(wantsHdr(tool, [installed], undefined, NOW)).toBe(false)
    expect(wantsHdr(tool, [installed], { isGame: true }, NOW)).toBe(true)
  })
  it('keep what an earlier version saved: a tool added by hand is still there', () => {
    expect(members({ 'steam:2': { collections: ['Mine'] } })).toEqual([['epic:1', 'steam:2'], ['steam:2']])
  })
  it('lose what the user calls not a game, even when it was added by hand', () => {
    expect(members({ 'epic:1': { collections: ['Mine'], isGame: false } })).toEqual([[], []])
  })
})
