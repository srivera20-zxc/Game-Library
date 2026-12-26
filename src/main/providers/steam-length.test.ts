import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Game } from '../../shared/types'
import { openStore } from '../store'
import { parseSavedLengths, readLength, SteamLength, type SteamLengthOptions } from './steam-length'
import { fakeSystem, makeFiles } from './testing'

const DAY = 86_400_000
const SECRET = 'A private opinion'
const AUTHOR = '76561190000000001'
const game = (appId: string, over: Partial<Game> = {}): Game => ({ id: `steam:${appId}`, store: 'steam', storeGameId: appId, title: `Game ${appId}`, access: 'owned', installed: true, modes: ['single'], ...over })
const review = (minutes: unknown, over: object = {}) => ({ recommendationid: '1', review: SECRET, author: { steamid: AUTHOR, playtime_forever: 99_999, playtime_at_review: minutes }, ...over })
const answer = (minutes: unknown[]) => ({ response: { query_summary: { num_reviews: minutes.length }, reviews: minutes.map((value) => review(value)), cursor: 'x' } })
/** 60, 120 and so on, up to 21 hours: a middle of 11 hours. */
const HOURS = Array.from({ length: 21 }, (_, i) => 60 * (i + 1))

describe('reading an answer', () => {
  it('takes the middle half by the playtime at the time of the review', () => {
    expect(readLength(answer([...HOURS].reverse()))).toEqual({ length: { low: 360, middle: 660, high: 960 } })
  })
  it('leaves out refunds, and values that cannot be right', () => {
    const { reviews } = answer(HOURS).response
    const odd = [review(1, { refunded: true }), ...[0, -5, null, '900', Infinity, 1e12, undefined].map((value) => review(value)), null, 'text', { author: AUTHOR }]
    expect(readLength({ response: { reviews: [...odd, ...reviews] } })).toEqual({ length: { low: 360, middle: 660, high: 960 } })
  })
  it('gives no length for fewer than 20 usable reviews', () => {
    expect(readLength(answer(HOURS.slice(0, 20)))?.length).toBeDefined()
    expect(readLength(answer([...HOURS.slice(0, 19), 0]))).toEqual({})
    expect(readLength({ response: {} })).toEqual({})
  })
  it('uses at most 100 reviews', () => {
    expect(readLength(answer([...Array(100).fill(60), ...Array(5000).fill(9000)]))).toEqual({ length: { low: 60, middle: 60, high: 60 } })
  })
  it.each([[null], [[]], [{}], [{ response: [] }], [{ response: { reviews: 'none' } }]])('does not take %j for an answer', (value) => expect(readLength(value)).toBeUndefined())
})

function setUp(over: Partial<SteamLengthOptions> = {}) {
  const requests: { url: URL; init?: RequestInit }[] = []
  const slept: number[] = []
  const state: { on: boolean; respond: (appId: string) => Response } = { on: true, respond: () => Response.json(answer(HOURS)) }
  const system = fakeSystem({
    fetch: async (address, init) => {
      const url = new URL(address)
      requests.push({ url, init })
      return state.respond(String(JSON.parse(url.searchParams.get('input_json')!).appid))
    },
    sleep: async (ms) => void slept.push(ms)
  })
  const asked = () => requests.map(({ url }) => String(JSON.parse(url.searchParams.get('input_json')!).appid))
  const open = () => SteamLength.open({ system, isOn: () => state.on, appIdOf: (one) => (one.store === 'steam' ? one.storeGameId : undefined), ...over })
  return { requests, slept, state, asked, open }
}

describe('looking up', () => {
  it('fills the length, and sends only the number of the game to Steam', async () => {
    const { requests, open } = setUp()
    const lengths = await open()
    await lengths.lookUp([game('7')])
    expect(lengths.fill([game('7')])[0]?.length).toEqual({ low: 360, middle: 660, high: 960 })
    const [{ url, init }] = requests as [(typeof requests)[number]]
    expect(url.origin + url.pathname).toBe('https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/')
    expect([...url.searchParams.keys()]).toEqual(['input_json'])
    expect(JSON.parse(url.searchParams.get('input_json')!)).toEqual({ appid: 7, filter: 1, languages: ['all'], purchase_type: 1, num_per_page: 100 })
    expect(Object.keys(init!).sort()).toEqual(['redirect', 'signal'])
    expect(init!.redirect).toBe('error')
  })

  it('asks nothing while the switch is off, and stops when it goes off', async () => {
    const { asked, state, open } = setUp()
    state.on = false
    const lengths = await open()
    await lengths.lookUp([game('7')])
    expect(asked()).toEqual([])
    state.on = true
    state.respond = () => {
      state.on = false
      return Response.json(answer(HOURS))
    }
    await lengths.lookUp([game('7'), game('8')])
    expect(asked()).toEqual(['7'])
    expect(lengths.fill([game('7')])[0]?.length).toBeDefined()
  })

  it('begins with installed games, ends with the catalogue, and asks once for a game that is in two stores', async () => {
    const { asked, open } = setUp({ appIdOf: (one) => one.storeGameId })
    const pass = game('1', { id: 'xbox:1', store: 'xbox', access: 'gamepass', installed: false })
    await (await open()).lookUp([pass, game('2', { installed: false }), game('3'), game('3', { id: 'epic:3', store: 'epic' })])
    expect(asked()).toEqual(['3', '2', '1'])
  })

  it('skips games without single-player, without a number on Steam, or with something else in its place', async () => {
    const { asked, open } = setUp()
    const games = [game('1', { modes: ['multiplayer', 'coop'] }), game('2', { modes: undefined }), game('3', { store: 'epic' }), game('4&key=1'), game('__proto__')]
    const lengths = await open()
    await lengths.lookUp(games)
    expect(asked()).toEqual([])
    expect(lengths.fill(games)).toEqual(games)
  })

  it('asks once, across restarts and without internet, and again when an answer is old', async () => {
    const directory = await makeFiles({})
    const store = openStore(directory)
    let now = 1e12
    const { asked, state, open } = setUp({ cache: store.steamLengths, now: () => now })
    state.respond = (appId) => Response.json(answer(appId === '7' ? HOURS : []))
    await (await open()).lookUp([game('7'), game('8')])
    expect(asked()).toEqual(['7', '8'])

    const later = await open()
    state.respond = () => { throw new TypeError('offline') }
    expect(later.fill([game('7'), game('8')]).map(({ length }) => length?.middle)).toEqual([660, undefined])
    await later.lookUp([game('7'), game('8')])
    expect(asked()).toHaveLength(2)

    now += 70 * DAY
    await later.lookUp([game('7'), game('8')])
    expect(asked().slice(2)).toEqual(['8'])
    now += 120 * DAY
    await later.lookUp([game('7')])
    expect(asked().slice(3)).toEqual(['7'])
    expect(later.fill([game('7')])[0]?.length?.middle).toBe(660)

    const saved = await readFile(join(directory, 'steam-lengths.json'), 'utf8')
    expect(JSON.parse(saved)).toEqual({ 7: { at: 1e12, length: { low: 360, middle: 660, high: 960 } }, 8: { at: 1e12 } })
  })

  it('waits when Steam limits it, then goes on, and gives up in the end', async () => {
    const { asked, slept, state, open } = setUp()
    let refusals = 1
    state.respond = () => (refusals-- > 0 ? new Response('', { status: 429 }) : Response.json(answer(HOURS)))
    const lengths = await open()
    await lengths.lookUp([game('7'), game('8')])
    expect(slept).toEqual([300_000, 1_700, 1_700])
    expect(asked()).toEqual(['7', '7', '8'])

    refusals = Infinity
    await lengths.lookUp([game('9'), game('10')])
    expect(asked().slice(3)).toEqual(['9', '9', '9', '9'])
  })

  it('stops when it is closed, and after a round without any answer', async () => {
    const many = Array.from({ length: 30 }, (_, i) => game(String(i + 1)))
    const offline = setUp()
    offline.state.respond = () => new Response('', { status: 503 })
    await (await offline.open()).lookUp(many)
    expect(offline.asked()).toHaveLength(10)

    const online = setUp()
    const lengths = await online.open()
    const done = lengths.lookUp(many)
    lengths.close()
    await done
    expect(online.asked()).toHaveLength(1)
  })

  it('refuses an answer that is damaged or far too large, and saves and logs nothing of it', async () => {
    const directory = await makeFiles({})
    const logs = (['log', 'warn', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined))
    const { asked, state, open } = setUp({ cache: openStore(directory).steamLengths })
    let sent = 0
    const endless = () => new ReadableStream({
      pull(controller) {
        sent++
        controller.enqueue(new TextEncoder().encode(SECRET.padEnd(1024 * 1024)))
      }
    })
    state.respond = (appId) => (appId === '1' ? new Response(`{"review":"${SECRET}`) : appId === '2' ? new Response(endless()) : Response.json(answer(HOURS)))
    const lengths = await open()
    await lengths.lookUp([game('1'), game('2'), game('3')])
    expect(asked()).toEqual(['1', '2', '3'])
    expect(sent).toBeLessThan(12)
    expect(lengths.fill([game('1'), game('2'), game('3')]).map(({ length }) => length !== undefined)).toEqual([false, false, true])
    const saved = await readFile(join(directory, 'steam-lengths.json'), 'utf8')
    expect(saved).not.toContain(SECRET)
    expect(saved).not.toContain(AUTHOR)
    for (const log of logs) {
      expect(log).not.toHaveBeenCalled()
      log.mockRestore()
    }
  })
})

it('starts again when the saved lengths are damaged', async () => {
  const store = openStore(await makeFiles({ 'steam-lengths.json': '{"7":{"at":"now"}}' }))
  expect(await store.steamLengths.load()).toEqual({})
  expect(store.notices()).toEqual([])
  expect(parseSavedLengths({ 7: { at: 1 }, 8: { at: 1, length: { low: 1, middle: 1, high: 2 } } })).toBeDefined()
  for (const bad of [null, [], { 7: 1 }, { 7: { at: 1, length: { low: 1 } } }, { 7: { at: 1, length: { low: 3, middle: 2, high: 4 } } }, { 7: { at: 1, length: null } }]) expect(parseSavedLengths(bad)).toBeUndefined()
})
