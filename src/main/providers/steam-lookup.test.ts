import { describe, expect, it, vi } from 'vitest'
import type { Game } from '../../shared/types'
import { openStore } from '../store'
import type { SteamStoreItem } from './steam'
import { plainTitle } from '../../shared/titles'
import { matchTitle, parseSavedLookups, SteamLookup } from './steam-lookup'
import type { System } from './system'
import { fakeSystem, makeFiles } from './testing'

const DAY = 86_400_000
const pass = (title: string, over: Partial<Game> = {}): Game => ({ id: `xbox:${title}`, store: 'xbox', storeGameId: title, title, access: 'gamepass', installed: false, companies: ['Maker'], ...over })
const steam = (appId: string, over: Partial<Game> = {}): Game => ({ id: `steam:${appId}`, store: 'steam', storeGameId: appId, title: `Game ${appId}`, access: 'owned', installed: false, ...over })

describe('titles', () => {
  it.each([
    ['DOOM Eternal Standard Edition (PC)', 'DOOM Eternal'],
    ['Call of Duty®: Modern Warfare® III - Standard Edition (Windows)', 'Call of Duty: Modern Warfare III'],
    ['Schedule I (Game Preview)', 'Schedule I'],
    ['RESIDENT EVIL 3 for Windows', 'RESIDENT EVIL 3'],
    ['Genesis Noir: Windows Edition', 'Genesis Noir'],
    ['Psychonauts (Windows 10)', 'Psychonauts'],
    ['Hollow Knight: Voidheart Edition', 'Hollow Knight: Voidheart Edition'],
    ['Broken Windows', 'Broken'],
    ['Windows', 'Windows']
  ])('%s is %s', (title, plain) => expect(plainTitle(title)).toBe(plain))

  const item = (title: string, companies: string[] = ['Maker'], type = 0): SteamStoreItem => ({ title, companies, type, tags: [] })
  const match = (title: string, companies: string[] | undefined, ...items: SteamStoreItem[]) =>
    matchTitle({ title, companies }, new Map(items.map((entry, i) => [String(i + 1), entry])))?.appId

  it('match in spite of symbols, case and accents', () => {
    expect(match('The Crew® 2 (PC)', ['Maker'], item('The Crew™ 2'))).toBe('1')
    expect(match("Pokémon's Way", ['Maker'], item('POKEMONS WAY'))).toBe('1')
  })
  it('do not match when they are only alike', () => {
    expect(match('Fallout', ['Maker'], item('Fallout 4'), item('Fallout 76'))).toBeUndefined()
    expect(match('Keeper', ['Maker'], item('Dome Keeper'))).toBeUndefined()
    expect(match('Grounded', ['Maker'], item('Grounded Demo'), item('Grounded', ['Maker'], 11))).toBeUndefined()
    expect(match('!!!', ['Maker'], item('???'))).toBeUndefined()
  })
  it('need a company in common, however the stores spell it', () => {
    expect(match('Limbo', ['Playdead'], item('Limbo', ['Someone Else']))).toBeUndefined()
    expect(match('Nine Sols', ['Red Candle Games'], item('Nine Sols', ['RedCandleGames']))).toBe('1')
    expect(match('Disco Elysium', ['ZA/UM'], item('Disco Elysium', ['ZA/UM']))).toBe('1')
    expect(match('Anno 1800', ['BLUE BYTE / UBISOFT'], item('Anno 1800', ['Ubisoft Mainz']))).toBe('1')
  })
  it('that several games share go to the one by the same maker, or to none', () => {
    expect(match('INSIDE', ['Playdead'], item('Inside', ['HeadArrow']), item('INSIDE', ['Playdead']))).toBe('2')
    expect(match('Twin', ['Maker'], item('Twin'), item('Twin'))).toBeUndefined()
    expect(match('Twin', [], item('Twin', ['A']), item('Twin', ['B']))).toBeUndefined()
  })
})

/** Answers title searches from `items` and genre requests from `declared`, and notes what was asked. */
function fakeSteam(items: Record<string, object>, declared: Record<string, string[]> = {}) {
  const asked: string[] = []
  const slept: number[] = []
  const state: { fail?: () => Response | undefined } = {}
  const fetch: System['fetch'] = async (url) => {
    const { searchParams, pathname } = new URL(url)
    const isSearch = pathname.includes('SearchSuggestions')
    const key = isSearch ? (JSON.parse(searchParams.get('input_json')!) as { search_term: string }).search_term : searchParams.get('appids')!
    asked.push(key)
    const failure = state.fail?.()
    if (failure) return failure
    if (isSearch) return Response.json({ response: { store_items: items[key] ? [items[key]] : [] } })
    const genres = declared[key]?.map((id) => ({ id, description: '?' }))
    return Response.json({ [key]: genres ? { success: true, data: { genres } } : { success: false } })
  }
  const system = fakeSystem({ fetch, sleep: async (ms) => void slept.push(ms) })
  return { asked, slept, state, system }
}
const found = (id: number, name: string, modes: number[], indieVotes = 0) => ({
  id, success: 1, type: 0, name,
  tags: [{ tagid: 1, weight: 100 }, ...(indieVotes ? [{ tagid: 492, weight: indieVotes }] : [])],
  categories: { supported_player_categoryids: modes },
  basic_info: { developers: [{ name: 'Maker' }] }
})

describe('looking up', () => {
  it('fills player modes and indie, and keeps what the store itself said', async () => {
    const { system } = fakeSteam({ A: found(1, 'A', [2, 9], 80), B: found(2, 'B', [2]), C: found(3, 'C', [1]) }, { 2: ['1', '23'], 3: ['1'], 7: ['23'] })
    const onChange = vi.fn()
    const lookup = await SteamLookup.open({ system, onChange })
    const games = [pass('A'), pass('B', { modes: ['multiplayer'] }), pass('C'), pass('D', { modes: ['single'] }), steam('7'), steam('8', { indie: false })]
    expect(lookup.fill(games).map(({ indie }) => indie)).toEqual([undefined, undefined, undefined, undefined, undefined, false])
    await lookup.lookUp(games)
    expect(lookup.fill(games).map(({ modes, indie }) => [modes, indie])).toEqual([
      [['single', 'multiplayer', 'coop'], true],
      [['single', 'multiplayer'], true],
      [['multiplayer'], undefined],
      [['single'], undefined],
      [undefined, true],
      [undefined, false]
    ])
    expect(onChange).toHaveBeenCalled()
  })

  it('says VR for other stores only when their version cannot differ, and asks again for answers without it', async () => {
    const withVr = (id: number, name: string, features: number[]) => ({ ...found(id, name, [2]), categories: { supported_player_categoryids: [2], feature_categoryids: features } })
    const { system, asked } = fakeSteam({ A: withVr(1, 'A', [54]), B: withVr(2, 'B', [53]), C: withVr(3, 'C', [22]) }, { 1: ['1'], 2: ['1'], 3: ['1'], 4: ['1'] })
    const at = Date.now()
    const old = (appId: string, title: string) => ({ at, title, match: { appId, share: 0, companies: [] } })
    const games = [pass('A'), pass('B'), pass('C'), pass('Gone')]
    let saved = { matches: Object.fromEntries(games.map((game, i) => [game.id, old(String(i + 1), game.title)])), declared: {} }
    const cache = { load: async () => structuredClone(saved), save: async (next: unknown) => void (saved = JSON.parse(JSON.stringify(next))) }
    const lookup = await SteamLookup.open({ system, cache })
    await lookup.lookUp(games)
    expect(lookup.fill(games).map(({ vr }) => vr)).toEqual(['only', undefined, 'none', undefined])
    asked.length = 0
    await (await SteamLookup.open({ system, cache })).lookUp(games)
    expect(asked).toEqual([])
  })

  it('does not call a Steam game not indie only because its developer does not say indie', async () => {
    const { system } = fakeSteam({}, { 7: ['1'] })
    const lookup = await SteamLookup.open({ system })
    await lookup.lookUp([steam('7')])
    expect(lookup.fill([steam('7')])[0]?.indie).toBeUndefined()
  })

  const epic = (title: string, over: Partial<Game> = {}): Game => ({ ...pass(title), id: `epic:${title}`, store: 'epic', access: 'owned', ...over })

  it('fills Epic games before the catalogue, and keeps what Epic said when Steam cannot tell', async () => {
    const { system, asked } = fakeSteam({ A: found(1, 'A', [2], 80), B: found(2, 'B', [2]), C: found(3, 'C', [2]), Other: found(4, 'Other', [2], 80) }, { 3: ['23'] })
    const lookup = await SteamLookup.open({ system })
    const games = [pass('Public'), epic('A', { modes: ['coop'] }), epic('B', { indie: true }), epic('C'), epic('Other', { companies: ['Someone Else'] })]
    await lookup.lookUp(games)
    expect(asked.slice(0, 4).sort()).toEqual(['A', 'B', 'C', 'Other'])
    expect(lookup.fill(games).slice(1).map(({ modes, indie }) => [modes, indie])).toEqual([
      [['single', 'multiplayer', 'coop'], true],
      [['single'], true],
      [['single'], true],
      [undefined, undefined]
    ])
  })

  it('knows from answers saved by an earlier version that they are games, without asking again', async () => {
    const { system, asked } = fakeSteam({})
    const saved = { matches: { 'epic:A Beta': { at: 1e12, title: 'A Beta', match: { appId: '1', vr: 'none' as const, released: 'unknown', share: 1, companies: [] } }, 'epic:B Beta': { at: 1e12, title: 'B Beta' } }, declared: {} }
    const lookup = await SteamLookup.open({ system, now: () => 1e12, cache: { load: async () => saved, save: async () => undefined } })
    const games = [epic('A Beta'), epic('B Beta')]
    await lookup.lookUp(games)
    expect(asked).toEqual([])
    expect(lookup.fill(games).map(({ kind }) => kind)).toEqual(['game', undefined])
  })

  it('never sends titles of Xbox games outside the public catalogue', async () => {
    const { system, asked } = fakeSteam({})
    const lookup = await SteamLookup.open({ system })
    const games = [
      pass('Owned On Xbox', { access: 'local', installed: true }),
      pass('Public')
    ]
    await lookup.lookUp(games)
    expect(asked).toEqual(['Public'])
    expect(games.map((game) => lookup.appIdOf(game))).toEqual([undefined, undefined])
    expect(lookup.appIdOf(steam('7'))).toBe('7')
    expect(lookup.fill(games)).toEqual(games)
  })

  it('asks once, across restarts, and again when an answer is old', async () => {
    const store = openStore(await makeFiles({}))
    const { system, asked } = fakeSteam({ A: found(1, 'A', [2]) }, { 1: ['23'] })
    let now = 1e12
    const start = () => SteamLookup.open({ system, cache: store.steamLookups, now: () => now })
    const games = [pass('A'), pass('Not on Steam')]
    await (await start()).lookUp(games)
    expect(asked).toEqual(['A', 'Not on Steam', '1'])

    const later = await start()
    expect(later.fill(games)[0]).toMatchObject({ modes: ['single'], indie: true })
    await later.lookUp(games)
    expect(asked).toHaveLength(3)

    now += 20 * DAY
    await later.lookUp(games)
    expect(asked.slice(3)).toEqual(['Not on Steam'])
  })

  it('keeps known answers when Steam cannot be reached or no longer has the game', async () => {
    let now = 1e12
    const items: Record<string, object> = { A: found(1, 'A', [2], 90) }
    const { system, state } = fakeSteam(items)
    const lookup = await SteamLookup.open({ system, now: () => now })
    await lookup.lookUp([pass('A')])
    now += 100 * DAY
    state.fail = () => new Response('', { status: 500 })
    await lookup.lookUp([pass('A')])
    expect(lookup.fill([pass('A')])[0]).toMatchObject({ modes: ['single'], indie: true })
    state.fail = undefined
    delete items.A
    await lookup.lookUp([pass('A')])
    expect(lookup.fill([pass('A')])[0]).toMatchObject({ modes: ['single'], indie: true })
  })

  it('waits when Steam limits it, then goes on, and gives up in the end', async () => {
    const { system, state, slept, asked } = fakeSteam({}, { 7: ['23'] })
    let refusals = 1
    state.fail = () => (refusals-- > 0 ? new Response('', { status: 429 }) : undefined)
    const lookup = await SteamLookup.open({ system })
    await lookup.lookUp([steam('7')])
    expect(slept).toContain(300_000)
    expect(lookup.fill([steam('7')])[0]?.indie).toBe(true)

    refusals = Infinity
    asked.length = 0
    await lookup.lookUp([steam('9')])
    expect(asked).toEqual(['9', '9', '9', '9'])
  })

  it('stops when it is closed, and after a round without any answer', async () => {
    const offline = fakeSteam({})
    offline.state.fail = () => new Response('', { status: 503 })
    const many = Array.from({ length: 90 }, (_, i) => pass(`G${i}`))
    await (await SteamLookup.open({ system: offline.system })).lookUp(many)
    expect(new Set(offline.asked).size).toBe(30)

    const online = fakeSteam({})
    const lookup = await SteamLookup.open({ system: online.system })
    const done = lookup.lookUp(many)
    lookup.close()
    await done
    expect(online.asked.length).toBeLessThan(5)
  })
})

it('starts again when the saved answers are damaged', async () => {
  const directory = await makeFiles({ 'steam-lookups.json': '{"matches":{"a":{"at":"now"}},"declared":{}}' })
  const store = openStore(directory)
  expect(await store.steamLookups.load()).toEqual({ matches: {}, declared: {} })
  expect(store.notices()).toEqual([])
  expect(parseSavedLookups({ matches: { a: { at: 1, title: 'A', match: { appId: '1', share: 0, companies: [] } } }, declared: { 1: { at: 1 } } })).toBeDefined()
  for (const bad of [null, [], {}, { matches: {}, declared: { 1: { at: 1, indie: 'yes' } } }]) expect(parseSavedLookups(bad)).toBeUndefined()
})

it('gives games of other stores their release date, and asks again when a saved answer has none', async () => {
  const fake = fakeSteam({ Hades: { ...found(1, 'Hades', [2]), release: { steam_release_date: 1600353507 } } })
  const old = { matches: { 'xbox:Hades': { at: Date.now(), title: 'Hades', match: { appId: '1', vr: 'none' as const, share: 0, companies: ['Maker'] } } }, declared: {} }
  const lookup = await SteamLookup.open({ system: fake.system, cache: { load: async () => old, save: async () => undefined } })
  const games = [pass('Hades', { indie: true })]
  await lookup.lookUp(games)
  expect(lookup.fill(games)[0]!.released).toBe('2020-09-17')
  await lookup.lookUp(games)
  expect(fake.asked.filter((title) => title === 'Hades')).toHaveLength(1)
})
