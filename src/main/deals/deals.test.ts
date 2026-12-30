import { expect, it, vi } from 'vitest'
import type { PricedGame, Wish } from '../../shared/deals'
import { Deals } from './deals'
import { ServiceError } from './service'
import { emptyWishlist, parseWishlist, type SavedWishlist } from './wishlist'

const ID = 'HbFcJnIgpBCSwS4Qb%2B7mXtKwv8%2BMkRyOmH6v3Rng4Gw%3D'
const HOUR = 3_600_000
const START = Date.parse('2026-12-30T12:00:00Z')
const line = (gameID: string, title: string, steamAppID: string | null, salePrice = '5.00', storeID = '7') => ({ gameID, title, steamAppID, dealID: ID, storeID, salePrice, normalPrice: '10.00' })
const onSteam = (id: number, name: string, cents = 450) => ({ id, success: 1, name, best_purchase_option: { final_price_in_cents: String(cents), formatted_final_price: `${cents / 100}€`, formatted_original_price: '9€', discount_pct: 50 } })

/** Answers by what is in the address. */
async function setUp(answers: Record<string, unknown>, list: SavedWishlist = emptyWishlist(), steamId: string | undefined = '76561197960265729', currency?: string) {
  const world = { now: START, asked: [] as string[], saved: list, opened: [] as string[], answers }
  const answer = async (name: string, url: string) => {
    const asked = decodeURIComponent(url)
    world.asked.push(asked)
    const found = Object.entries(world.answers).find(([part]) => asked.includes(part))?.[1]
    if (found === undefined) throw new ServiceError(`${name} did not answer.`)
    return typeof found === 'function' ? (found as (asked: string) => unknown)(asked) : found
  }
  const deals = await Deals.open({
    services: { get: async (name, url) => ({ body: await answer(name, url), at: world.now }), ask: answer },
    file: { load: async () => list, save: async (saved) => void (world.saved = structuredClone(saved)) },
    settings: () => ({ market: 'SE', ...(currency && { deals: { currency } }) }),
    steamId: async () => steamId,
    open: async (address) => void world.opened.push(address),
    onChange: () => {},
    now: () => world.now
  })
  return { deals, world }
}
const QUERY = { title: '', minDiscount: 0, topPrice: 0, sort: 'best', page: 0 } as const
const SHOPS = [{ storeID: '7', storeName: 'GOG', isActive: 1 }, { storeID: '1', storeName: 'Steam', isActive: 1 }]

it('finds deals, and adds the price on Steam only for the same game', async () => {
  const items = { response: { store_items: [onSteam(20, 'Quiet Harbour™'), onSteam(30, 'Some Pack'), onSteam(40, 'Loud Harbour')] } }
  const { deals, world } = await setUp({ '/stores': SHOPS, '/deals': [line('1', 'Quiet Harbour', '20'), line('2', 'Night Train', '30'), line('3', 'Loud Harbour Deluxe Edition', '40'), line('4', 'Cheap', null, '1.00')], GetItems: items })
  const found = await deals.findDeals(QUERY)
  expect(found.ok && found.data.deals.map(({ title, steam, steamAppId, offer }) => [title, steam?.text, steamAppId, offer.shop.name])).toEqual([
    ['Quiet Harbour', '4.5€', '20', 'GOG'], ['Night Train', undefined, undefined, 'GOG'], ['Loud Harbour Deluxe Edition', undefined, '40', 'GOG'], ['Cheap', undefined, undefined, 'GOG']
  ])
  const strict = await deals.findDeals({ ...QUERY, minDiscount: 75 })
  expect(strict.ok && strict.data.deals.map(({ title }) => title)).toEqual(['Cheap'])
  expect(world.asked.find((url) => url.includes('GetItems'))).toContain('"country_code":"SE"')
})

it('opens a game from the page without asking again, for an hour', async () => {
  const items = { response: { store_items: [onSteam(20, 'Quiet Harbour')] } }
  const both = { 1: { info: { title: 'Quiet Harbour', steamAppID: '20' }, deals: [{ storeID: '7', dealID: ID, price: '5.00', retailPrice: '10.00' }, { storeID: '1', dealID: ID, price: '4.00', retailPrice: '10.00' }] } }
  const { deals, world } = await setUp({ '/stores': SHOPS, '/deals': [line('1', 'Quiet Harbour', '20')], '/games?ids=': both, GetItems: items })
  await deals.findDeals(QUERY)
  await vi.waitFor(() => expect(world.asked.some((url) => url.includes('ids=1'))).toBe(true))
  world.asked = []
  const open = async () => { const found = await deals.compare({ gameId: '1', steamAppId: '20' }); return found.ok && [found.data.offers.map(({ shop }) => shop.name), found.data.steam?.text] }
  expect(await open()).toEqual([['Steam', 'GOG'], '4.5€'])
  expect(world.asked.filter((url) => !url.includes('/stores'))).toEqual([])
  world.now += HOUR
  expect(await open()).toEqual([['Steam', 'GOG'], '4.5€'])
  expect(world.asked.filter((url) => !url.includes('/stores'))).toHaveLength(2)
})

const ECB = `<Cube time='2026-12-30'><Cube currency='USD' rate='1.25'/><Cube currency='SEK' rate='12.5'/></Cube>`
it('asks for exchange rates only for another currency', async () => {
  const answers = { '/deals': [line('1', 'Quiet Harbour', null)], '/stores': SHOPS, 'ecb.europa.eu': ECB }
  const plain = await setUp(answers)
  await plain.deals.findDeals(QUERY)
  expect(plain.world.asked.some((url) => url.includes('ecb'))).toBe(false)
  const { deals, world } = await setUp(answers, emptyWishlist(), undefined, 'SEK')
  await deals.findDeals(QUERY)
  expect(deals.state).toMatchObject({ rates: { on: '2026-12-30', perDollar: { EUR: 0.8, SEK: 10 } } })
  world.answers['ecb.europa.eu'] = '<html>'
  await deals.findDeals(QUERY)
  await vi.waitFor(() => expect(deals.state).toMatchObject({ rates: { on: '2026-12-30' }, ratesProblem: expect.stringContaining('no rates') }))
})

const match = (id: string, external: string) => ({ gameID: id, external, cheapest: '5.00', cheapestDealID: ID })
it('asks again only when a search finds nothing good, and three times at most', async () => {
  const { deals, world } = await setUp({ 'title=ELDEN+RING': [match('2', 'Elden Gunfire'), match('1', 'ELDEN RING')], 'title=elden+ring': [match('1', 'ELDEN RING')], 'title=harbour&': [match('4', 'Harbour Lights'), match('3', 'Quiet Harbour')], '/games?title': [] })
  const search = async (typed: string) => {
    world.asked = []
    const found = await deals.findGames(typed)
    return [found.ok && found.data.games.map(({ title }) => title), found.ok && found.data.instead, world.asked.filter((url) => url.includes('/games?title')).length]
  }
  expect(await search('eldin ring')).toEqual([['ELDEN RING'], 'ELDEN RING', 2])
  expect(await search('elden ring')).toEqual([['ELDEN RING'], undefined, 1])
  expect(await search('harbour quiet')).toEqual([['Quiet Harbour'], undefined, 2])
  expect((await search('harbour qiuet'))[0]).toEqual(['Quiet Harbour'])
  expect((await search('zzzz qqqq xxxx'))[2]).toBe(2)
})

it('never sends a title of the library in place of what was typed', async () => {
  const { deals, world } = await setUp({ '/games?title': [] })
  await deals.findGames('secrit gardn')
  expect(world.asked.filter((url) => url.includes('title')).map((url) => new URL(url).searchParams.get('title'))).toEqual(['secrit gardn', 'secrit'])
})

it('gives games to recommend from public lists, and remembers the ones that the user does not want', async () => {
  const tags = { response: { tags: [{ tagid: 19, name: 'Action' }] } }
  const item = { ...onSteam(20, 'Quiet Harbour'), type: 0, tags: [{ tagid: 19, weight: 9 }], categories: { supported_player_categoryids: [2] } }
  const items = { response: { store_items: [item, { ...item, id: 30, name: 'Harbour Soundtrack', type: 11 }] } }
  const { deals, world } = await setUp({ '/stores': SHOPS, 'sortBy=DealRating': [line('1', 'Quiet Harbour', '20'), line('2', 'Harbour Soundtrack', '30'), line('3', 'No Number', null)], 'sortBy=ReviewCount': [line('1', 'Quiet Harbour', '20')], GetItems: items, GetTagList: tags })
  const found = await deals.findCandidates()
  expect(found).toMatchObject({ ok: true, data: [{ title: 'Quiet Harbour', genres: ['Action'], modes: ['single'], others: 0 }] })
  expect(found.ok && found.data).toHaveLength(1)
  expect(world.asked.filter((url) => url.includes('/deals'))).toHaveLength(2)

  expect(await deals.changeWishlist({ pass: HARBOUR })).toEqual({ ok: true })
  await deals.changeWishlist({ add: { gameId: '5', title: 'Other' } })
  expect(world.saved).toMatchObject({ wishes: [{ title: 'Other' }], passed: [{ id: 'steam:20', title: 'Quiet Harbour' }] })
  expect(parseWishlist(JSON.parse(JSON.stringify(world.saved)))!.passed).toEqual(world.saved.passed)
  await deals.changeWishlist({ unpass: 'steam:20' })
  expect(world.saved.passed).toEqual([])
})

it('finds deals for a name with a typing error, also on the next page', async () => {
  const { deals, world } = await setUp({ '/stores': SHOPS, 'title=ELDEN+RING': [line('1', 'ELDEN RING', null)], '/deals': [] })
  expect(await deals.findDeals({ ...QUERY, title: 'eldin ring' })).toMatchObject({ ok: true, data: { instead: 'ELDEN RING', deals: [{ title: 'ELDEN RING' }] } })
  await deals.findDeals({ ...QUERY, title: 'eldin ring', page: 1 })
  expect(world.asked.findLast((url) => url.includes('/deals'))).toContain('title=ELDEN+RING')
})

it('still has the deals when Steam or the names of the stores are away', async () => {
  const { deals, world } = await setUp({ '/deals': [line('1', 'Quiet Harbour', '20')] })
  expect(await deals.findDeals(QUERY)).toMatchObject({ ok: true, data: { shops: [], deals: [{ title: 'Quiet Harbour', offer: { shop: { name: 'Another store' } } }] } })
  world.answers = {}
  expect(await deals.findDeals(QUERY)).toEqual({ ok: false, error: 'CheapShark did not answer.' })
  expect(await deals.findFreeGames()).toEqual({ ok: false, error: 'GamerPower did not answer.' })
})

it('asks for more pages until there is enough to show', async () => {
  const page = (asked: string) => { const at = /pageNumber=(\d+)/.exec(asked)![1]; return Array.from({ length: 60 }, (_, i) => line(`1${at}${i % 10}`, `Game ${at}${i % 10}`, null, '5.00', String(1 + (i % 6)))) }
  const { deals, world } = await setUp({ '/stores': SHOPS, '/deals': page })
  const found = await deals.findDeals(QUERY)
  expect(found.ok && [found.data.deals.length, found.data.next]).toEqual([30, 3])
  expect(world.asked.filter((url) => url.includes('/deals'))).toHaveLength(3)
})

const HARBOUR: PricedGame = { gameId: '1', title: 'Quiet Harbour', steamAppId: '20' }
const prices = (price: string) => ({ 1: { info: { title: 'Quiet Harbour', steamAppID: '20' }, cheapestPriceEver: { price: '2.99', date: 1712840581 }, deals: [{ storeID: '7', dealID: ID, price, retailPrice: '10.00' }] } })

it('keeps the wishlist with its prices, and asks again only when they are old', async () => {
  const { deals, world } = await setUp({ '/stores': SHOPS, '/games?ids': prices('5.00'), GetItems: { response: { store_items: [onSteam(20, 'Quiet Harbour')] } } })
  expect(await deals.changeWishlist({ add: HARBOUR })).toEqual({ ok: true })
  await deals.changeWishlist({ add: { ...HARBOUR, title: 'The same again' } })
  await deals.refresh(1)
  expect(deals.wishlist).toMatchObject({ wishes: [{ id: 'steam:20', title: 'Quiet Harbour' }], prices: { 'steam:20': { best: { cents: 500 }, lowest: 299, steam: { cents: 450, market: 'SE' } } } })
  // What was saved comes back the same after a restart.
  expect(parseWishlist(JSON.parse(JSON.stringify(world.saved)))).toEqual(world.saved)

  const asked = world.asked.length
  await deals.refresh(1)
  expect(world.asked).toHaveLength(asked)
  world.now += 2 * HOUR
  world.answers['/games?ids'] = prices('4.00')
  await deals.refresh(1)
  expect(deals.wishlist.prices['steam:20']!.best!.cents).toBe(400)

  expect(await deals.changeWishlist({ target: { cents: 450 }, of: 'steam:20' })).toEqual({ ok: true })
  expect(world.saved.wishes[0]!.target).toEqual({ cents: 450 })
  await deals.changeWishlist({ target: null, of: 'steam:20' })
  expect(world.saved.wishes[0]).not.toHaveProperty('target')
  await deals.changeWishlist({ remove: 'steam:20' })
  expect(world.saved).toEqual(emptyWishlist())
  expect(await deals.changeWishlist({ target: null, of: 'steam:20' })).toMatchObject({ ok: false })
})

it('keeps the prices that it sees for wishes and opened games, without asking for more', async () => {
  const { deals, world } = await setUp({ '/stores': SHOPS, '/games?ids': prices('5.00'), GetItems: { response: { store_items: [onSteam(20, 'Quiet Harbour')] } } })
  await deals.compare({ gameId: '1', steamAppId: '20' })
  const asked = world.asked.length
  const history = async () => { const found = await deals.findHistory(HARBOUR); return found.ok && found.data.seen.map(({ id, points }) => [id, points.map(([, cents]) => cents)]) }
  expect(await history()).toEqual([['shop:7', [500]], ['steam:SE', [450]]])
  expect(world.asked).toHaveLength(asked)
  await deals.changeWishlist({ add: HARBOUR })
  await deals.refresh(1)
  world.now += 2 * HOUR
  world.answers['/games?ids'] = prices('4.00')
  await deals.refresh(1)
  expect(await history()).toEqual(expect.arrayContaining([['shop:7', [500, 400]], ['steam:SE', [450]]]))
  expect(deals.state.seenGames).toBe(1)
  await deals.clearSeenPrices()
  expect(await history()).toEqual([])
})

it('keeps the last prices and says why there are no new ones', async () => {
  const wish: Wish = { id: 'steam:20', title: 'Quiet Harbour', gameId: '1', steamAppId: '20', addedAt: '2026-12-01T00:00:00.000Z' }
  const { deals } = await setUp({ '/stores': SHOPS }, { wishes: [wish], prices: { 'steam:20': { at: START - 5 * HOUR, lowest: 299 } } })
  await deals.refresh(1)
  expect(deals.wishlist).toEqual({ wishes: [wish], prices: { 'steam:20': { at: START - 5 * HOUR, lowest: 299 } }, problem: expect.stringContaining('did not answer') })
})

it('adds the Steam wishlist of the account on this PC once', async () => {
  const { deals, world } = await setUp({
    GetWishlist: { response: { items: [{ appid: 30, priority: 0, date_added: 1712840581 }, { appid: 20, priority: 1 }, { appid: 'x' }, { appid: 99 }] } },
    GetItems: { response: { store_items: [onSteam(20, 'Quiet Harbour'), onSteam(30, 'Night Train')] } },
    '/stores': SHOPS, steamAppID: [line('7', 'Quiet Harbour Soundtrack Edition', '20'), line('1', 'Quiet Harbour', '20')], '/games?ids': prices('5.00')
  })
  expect(await deals.importFromSteam()).toEqual({ ok: true, note: '2 games were added from your Steam wishlist.' })
  await deals.refresh(1)
  expect(deals.wishlist.wishes.map(({ title, gameId, addedAt }) => [title, gameId, addedAt.slice(0, 4)])).toEqual([['Quiet Harbour', '1', '2026'], ['Night Train', undefined, '2024']])
  // The number of the account goes to Steam and to nobody else.
  expect(world.asked.filter((url) => url.includes('76561197960265729')).every((url) => url.startsWith('https://api.steampowered.com/IWishlistService/'))).toBe(true)
  world.answers.GetWishlist = { response: {} }
  expect(await deals.importFromSteam()).toMatchObject({ ok: false, error: expect.stringContaining('privacy') })
})

it('says what to do when nobody is signed in to Steam', async () => {
  const { deals, world } = await setUp({})
  vi.spyOn(deals['options'], 'steamId').mockResolvedValue(undefined)
  expect(await deals.importFromSteam()).toEqual({ ok: false, error: 'Open Steam and sign in, then try again.' })
  expect(world.asked).toEqual([])
})

it.each([null, [], { wishes: 'x' }, { wishes: [{ id: 'steam:1', title: 'No numbers', addedAt: '2026-12-01' }] }])('knows a damaged wishlist: %j', (raw) => expect(parseWishlist(raw)).toBeUndefined())
