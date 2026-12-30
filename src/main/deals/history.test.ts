import { expect, it, vi } from 'vitest'
import type { Offer } from '../../shared/deals'
import { bestOf } from '../../shared/price-history'
import { MOST_SEEN, noPrices, parseSeen, see } from './history'
import { isPriceKey, parseCharts, PriceSource, readHistory, type PriceKey, type SavedCharts } from './itad'
import { ServiceError, Services } from './service'

const HOUR = 3_600_000
const NOW = Date.parse('2026-12-30T12:00:00Z')
const offer = (id: string, cents: number, discount = 0): Offer => ({ shop: { id, name: `Shop ${id}` }, dealId: 'x', cents, discount })
const HARBOUR = { gameId: '1', steamAppId: '20', title: 'Quiet Harbour' }

it('keeps a point only when a price changes, and says when a store stops selling', () => {
  let seen = see(noPrices(), HARBOUR, { offers: [offer('7', 500, 50), offer('1', 900)] }, 1)
  seen = see(seen, HARBOUR, { offers: [offer('7', 500, 50), offer('1', 900)] }, 2)
  seen = see(seen, HARBOUR, { offers: [offer('1', 450, 50), offer('1', 700)], steam: { market: 'SE', cents: 440, text: '4,40€', discount: 50 } }, 3)
  // An older answer from the cache changes nothing.
  seen = see(seen, HARBOUR, { offers: [offer('1', 1)] }, 2)
  const lines = Object.fromEntries(seen.games['game:1']!.lines.map((line) => [line.id, line]))
  expect(lines['shop:7']!.points).toEqual([[1, 500, 50], [3, null, 0]])
  expect(lines['shop:1']!.points).toEqual([[1, 900, 0], [3, 450, 50]])
  expect(lines['steam:SE']).toEqual({ id: 'steam:SE', name: 'Steam', money: { like: '4,40€' }, points: [[3, 440, 50]], until: 3 })
  expect(parseSeen(JSON.parse(JSON.stringify(seen)))).toEqual(seen)
  expect([null, [], { games: [] }].map(parseSeen)).toEqual([undefined, undefined, undefined])
})

it('stays small, and forgets games off the wishlist first', () => {
  let seen = see(noPrices(), { gameId: '9999' }, { offers: [offer('1', 100)] }, 0)
  for (let i = 1; i <= MOST_SEEN.games; i++) seen = see(seen, { gameId: String(i) }, { offers: [offer('1', 100)] }, i, new Set(['game:9999']))
  expect(Object.keys(seen.games)).toHaveLength(MOST_SEEN.games)
  expect([seen.games['game:9999'], seen.games['game:1']].map(Boolean)).toEqual([true, false])
  for (let i = 0; i < MOST_SEEN.points + 50; i++) seen = see(seen, { gameId: '9999' }, { offers: [offer('1', 100 + i)] }, 1000 + i)
  expect(seen.games['game:9999']!.lines[0]!.points).toHaveLength(MOST_SEEN.points)
})

it('puts the lowest price of all stores together', () => {
  const line = (name: string, points: [number, number | null, number][], until = 100) => ({ id: name, name, money: { code: 'EUR' }, points, until })
  expect(bestOf([line('A', [[0, 900, 0], [10, 400, 50], [20, 900, 0]]), line('B', [[5, 800, 0], [30, null, 0]]), line('C', [[40, 100, 90]], 50)])).toEqual({
    points: [[0, 900, 0, 'A'], [5, 800, 0, 'B'], [10, 400, 50, 'A'], [20, 800, 0, 'B'], [30, 900, 0, 'A'], [40, 100, 90, 'C'], [50, 900, 0, 'A']], until: 100
  })
  expect(bestOf([])).toEqual({ points: [], until: 0 })
})

const entry = (timestamp: string, id: number, name: string, amountInt: number | null, cut = 0, currency = 'EUR') => ({ timestamp, shop: { id, name }, deal: amountInt === null ? null : { price: { amount: amountInt / 100, amountInt, currency }, regular: { amountInt: 3999, currency }, cut } })
const LOG = [entry('2026-11-20T12:00:00+01:00', 61, 'Steam', 999, 75), entry('2026-01-01T00:00:00Z', 61, 'Steam', 3999), entry('2026-05-01T00:00:00Z', 35, 'GOG', 3999), entry('2026-06-01T00:00:00Z', 35, 'GOG', null), { timestamp: 'x' }, null]

it('reads the history of each store, the oldest first', () => {
  expect(readHistory(LOG, NOW)).toEqual([
    { id: 'itad:61:EUR', name: 'Steam', money: { code: 'EUR' }, until: NOW, points: [[Date.parse('2026-01-01'), 3999, 0], [Date.parse('2026-11-20T11:00:00Z'), 999, 75]] },
    { id: 'itad:35:EUR', name: 'GOG', money: { code: 'EUR' }, until: NOW, points: [[Date.parse('2026-05-01'), 3999, 0], [Date.parse('2026-06-01'), null, 0]] }
  ])
  // Two currencies are two lines, and the old one ends.
  expect(readHistory([entry('2026-01-01T00:00:00Z', 61, 'Steam', 100, 0, 'TRY'), entry('2026-02-01T00:00:00Z', 61, 'Steam', 300, 0, 'USD')], NOW).map(({ id, points }) => [id, points.at(-1)![1]])).toEqual([['itad:61:TRY', null], ['itad:61:USD', 300]])
  expect(readHistory('no', NOW)).toEqual([])
})

const KEY = 'made-up-key-for-this-test'
function setUp(respond: (url: URL) => Response, saved?: PriceKey) {
  const world = { now: NOW, asked: [] as string[], keys: [] as (string | null)[], agents: [] as (string | null)[], file: saved as PriceKey | undefined, charts: {} as SavedCharts, answers: {} as unknown }
  const services = new Services({
    system: { fetch: async (url, init) => { const headers = new Headers(init?.headers); world.asked.push(String(url)); world.keys.push(headers.get('itad-api-key')); world.agents.push(headers.get('user-agent')); return respond(new URL(String(url))) }, sleep: async () => {} },
    userAgent: 'GameLibrary/1.2.3', cache: { load: async () => ({}), save: async (answers) => void (world.answers = answers) }, online: () => true, now: () => world.now
  })
  const file = { version: 0, read: async () => world.file, assertCanEncrypt: async () => {}, save: vi.fn(async (key: PriceKey) => { file.version++; world.file = key }), delete: async () => { file.version++; world.file = undefined } }
  const source = new PriceSource({ services, file, cache: { load: async () => world.charts, save: async (charts) => void (world.charts = structuredClone(charts)) }, now: () => world.now, onChange: () => {} })
  return { world, source }
}
const found = (title: string) => Response.json({ found: true, game: { id: '018d937f-07fc-72ed-8517-d8e24cb1eb22', title } })
const service = (url: URL) => (url.pathname.includes('lookup') ? found('Quiet Harbour') : Response.json(LOG))

it('asks nothing without a key', async () => {
  const { world, source } = setUp(service)
  expect(await source.history(HARBOUR, 'SE')).toEqual({})
  expect([world.asked, source.state]).toEqual([[], 'none'])
})

it('checks a key first, sends it only in a header, and keeps answers for half a day', async () => {
  const { world, source } = setUp(service)
  expect(await source.setKey(KEY)).toEqual({ ok: true })
  expect([source.state, world.file]).toEqual(['connected', { key: KEY }])
  const { chart } = await source.history(HARBOUR, 'SE')
  expect(chart).toMatchObject({ title: 'Quiet Harbour', market: 'SE', lines: [{ name: 'Steam' }, { name: 'GOG' }] })
  expect(world.asked).toHaveLength(3)
  expect(world.asked.every((url) => url.startsWith('https://api.isthereanydeal.com/') && !url.includes(KEY))).toBe(true)
  expect(new Set(world.keys)).toEqual(new Set([KEY]))
  expect(new Set(world.agents)).toEqual(new Set(['GameLibrary/1.2.3']))
  expect(JSON.stringify([world.charts, world.answers])).not.toContain(KEY)
  expect(parseCharts(JSON.parse(JSON.stringify(world.charts)))).toEqual(world.charts)

  await source.history(HARBOUR, 'SE')
  expect(world.asked).toHaveLength(3)
  await source.history(HARBOUR, 'DE')
  expect(world.asked).toHaveLength(5)
  expect(await source.removeKey()).toEqual({ ok: true })
  expect([world.file, world.charts, source.state]).toEqual([undefined, {}, 'none'])
})

it('does not keep a wrong key, and says so when a saved one stops working', async () => {
  const wrong = setUp(() => new Response('{}', { status: 403 }))
  const answer = await wrong.source.setKey(KEY)
  expect(answer).toEqual({ ok: false, error: 'IsThereAnyDeal did not accept this key. Check it and try again.' })
  expect(wrong.world.file).toBeUndefined()

  const old = setUp(() => new Response('{}', { status: 401 }), { key: KEY })
  await expect(old.source.history(HARBOUR, 'SE')).rejects.toThrow('does not accept your key any more')
  expect(old.world.file).toEqual({ key: KEY, expired: true })
  await expect(old.source.history(HARBOUR, 'SE')).rejects.toThrow(ServiceError)
  expect(old.world.asked).toHaveLength(1)
})

it('shows the last history while the service is away', async () => {
  let away = false
  const { world, source } = setUp((url) => (away ? new Response('', { status: 500 }) : service(url)), { key: KEY })
  await source.history(HARBOUR, 'SE')
  away = true
  world.now += 13 * HOUR
  expect(await source.history(HARBOUR, 'SE')).toMatchObject({ chart: { title: 'Quiet Harbour' }, old: expect.stringContaining('did not answer') })
})

it('looks an edition up by its name, because it shares the number of the plain game', async () => {
  const { world, source } = setUp((url) => (url.searchParams.has('appid') ? found('Quiet Harbour') : url.searchParams.has('title') ? found('Quiet Harbour Deluxe Edition') : Response.json(LOG)), { key: KEY })
  expect((await source.history({ ...HARBOUR, title: 'Quiet Harbour Deluxe Edition' }, 'SE')).chart!.title).toBe('Quiet Harbour Deluxe Edition')
  expect(world.asked).toHaveLength(3)
})

it('knows what a key can look like', () => {
  expect([KEY, 'a b c d e f g h i j', 'short', 'https://evil.example/aaaaaaa', 5].map(isPriceKey)).toEqual([true, false, false, false, false])
})
