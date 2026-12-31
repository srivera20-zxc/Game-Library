import { describe, expect, it } from 'vitest'
import { dealsUrl, groupDeals, readDeals, readGames, readSearch, readShops, shopNames } from './cheapshark'
import { readGiveaways } from './free-games'
import { linkAddress } from './links'

const ID = 'HbFcJnIgpBCSwS4Qb%2B7mXtKwv8%2BMkRyOmH6v3Rng4Gw%3D'
const PLAIN_ID = 'HbFcJnIgpBCSwS4Qb+7mXtKwv8+MkRyOmH6v3Rng4Gw='
const raw = { gameID: '10', title: 'Quiet Harbour', storeID: '7', dealID: ID, salePrice: '7.49', normalPrice: '14.99', steamRatingPercent: '97', steamAppID: '20', thumb: 'https://pictures.example/a.jpg' }
const shop = shopNames(readShops([{ storeID: '1', storeName: 'Steam', isActive: 1 }, { storeID: '7', storeName: 'GOG', isActive: 1 }, { storeID: '3', storeName: 'GreenManGaming', isActive: 1 }, { storeID: '4', storeName: 'Closed', isActive: 0 }]))
const deal = { gameId: '10', title: 'Quiet Harbour', steamAppId: '20', pictureUrl: 'https://pictures.example/a.jpg', offer: { shop: { id: '7', name: 'GOG' }, dealId: PLAIN_ID, cents: 749, was: 1499, discount: 50 }, others: 0, rating: 97 }

describe('deals from CheapShark', () => {
  it('reads what is there and leaves out what cannot be used', () => {
    const odd = [null, 'x', [], {}, { ...raw, gameID: '../1' }, { ...raw, title: '' }, { ...raw, salePrice: '-1' }, { ...raw, salePrice: 7 }, { ...raw, salePrice: '1e9' }, { ...raw, dealID: 'https://evil.example/aaaaaaaaaaaaaaaaaa' }, { ...raw, dealID: '%E0%A4%A' }, { ...raw, storeID: 'GOG' }]
    expect(readDeals([...odd, raw], shop)).toEqual([deal])
    expect([undefined, null, {}, 'x'].map((body) => readDeals(body, shop))).toEqual([[], [], [], []])
  })

  it('does without the parts that are missing or odd', () => {
    const { pictureUrl: _, steamAppId: __, rating: ___, ...bare } = deal
    expect(readDeals([{ ...raw, steamAppID: null, thumb: 'http://pictures.example/a.jpg', steamRatingPercent: '0', storeID: '99', normalPrice: 'free' }], shop)).toEqual([
      { ...bare, offer: { shop: { id: '99', name: 'Another store' }, dealId: PLAIN_ID, cents: 749, discount: 0 } }
    ])
  })

  it('shows a game once, with its lowest price, and with Steam at the same price', () => {
    const at = (storeID: string, salePrice: string, gameID = '10') => ({ ...raw, storeID, salePrice, gameID })
    const [first, second, ...rest] = groupDeals(readDeals([at('7', '7.49'), at('3', '5.00', '11'), at('3', '6.99'), at('1', '6.99')], shop))
    expect(rest).toEqual([])
    expect([first!.offer.shop.name, first!.offer.cents, first!.others]).toEqual(['Steam', 699, 2])
    expect(second!.gameId).toBe('11')
  })

  it('puts the choices of the user in the question', () => {
    const asked = new URL(dealsUrl({ title: 'a&b=c', shopId: '25', topPrice: 10, sort: 'price' }, 2)).searchParams
    expect(Object.fromEntries(asked)).toEqual({ onSale: '1', pageSize: '60', pageNumber: '2', sortBy: 'Price', title: 'a&b=c', storeID: '25', upperPrice: '10' })
  })

  it('reads the games of a search and all prices of one', () => {
    expect(readSearch([{ gameID: '10', external: 'Quiet Harbour', cheapest: '7.49', cheapestDealID: ID, steamAppID: '20' }, { gameID: '11' }])).toEqual([{ gameId: '10', title: 'Quiet Harbour', steamAppId: '20', cents: 749, dealId: PLAIN_ID }])
    const offers = [{ storeID: '1', dealID: ID, price: '14.99', retailPrice: '14.99' }, { storeID: '7', dealID: ID, price: '7.49', retailPrice: '14.99' }, { storeID: '7', dealID: ID, price: null }]
    const games = readGames({ 10: { info: { title: 'Quiet Harbour' }, cheapestPriceEver: { price: '2.99', date: 1712840581 }, deals: offers }, 11: null, 12: { info: { title: 'Bare' }, cheapestPriceEver: { price: '1.00', date: 'x' }, deals: null } }, shop)
    expect([...games.keys()]).toEqual(['10', '12'])
    expect(games.get('10')!.offers.map((one) => [one.shop.name, one.cents, one.was])).toEqual([['GOG', 749, 1499], ['Steam', 1499, undefined]])
    expect(games.get('10')!.lowest).toEqual({ cents: 299, on: '2024-04-11T13:03:01.000Z' })
    expect(games.get('12')).toEqual({ gameId: '12', title: 'Bare', offers: [] })
  })
})

describe('free games', () => {
  const give = { type: 'Game', status: 'Active', title: 'Quiet Harbour (Epic Games) Giveaway', platforms: 'PC, Epic Games Store', worth: '$19.99', end_date: '2026-12-31 23:59:00', image: 'https://pictures.example/a.jpg', open_giveaway_url: 'https://www.gamerpower.com/open/quiet-harbour' }
  const now = Date.parse('2026-12-30T12:00:00Z')
  it('keeps full PC games that can still be claimed', () => {
    const others = [
      { type: 'DLC' }, { status: 'Expired' }, { platforms: 'Playstation 5' }, { title: 'Quiet Harbour Beta Key Giveaway' }, { title: undefined }, { end_date: '2026-12-28 23:59:00' },
      { open_giveaway_url: 'https://evil.example/open/quiet-harbour' }, { open_giveaway_url: 'https://www.gamerpower.com/open/../x' }
    ].map((patch) => ({ ...give, ...patch }))
    expect(readGiveaways([...others, null, give], now)).toEqual([{ page: 'quiet-harbour', title: 'Quiet Harbour', shop: 'Epic Games', big: true, worth: 1999, until: '2026-12-31', pictureUrl: 'https://pictures.example/a.jpg' }])
    expect(readGiveaways({ status: 0 }, now)).toEqual([])
  })
  it('puts the well-known stores first, and there what ends first', () => {
    const all = [['C (itchio) Giveaway', 'PC, Itch.io', '2026-12-30 23:59:00'], ['B (Steam) Key Giveaway', 'PC, Steam', 'N/A'], ['A (GOG) Giveaway', 'PC, GOG', '2027-01-02 23:59:00']]
    expect(readGiveaways(all.map(([title, platforms, end_date]) => ({ ...give, title, platforms, end_date, worth: 'N/A' })), now).map(({ title, shop, until }) => [title, shop, until])).toEqual([
      ['A', 'GOG', '2027-01-02'], ['B', 'Steam', undefined], ['C', 'itch.io', '2026-12-30']
    ])
  })
})

it('opens known pages only', () => {
  expect(linkAddress({ to: 'deal', id: PLAIN_ID })).toBe(`https://www.cheapshark.com/redirect?dealID=${ID}`)
  expect(linkAddress({ to: 'game', id: PLAIN_ID })).toBe(`https://www.cheapshark.com/#deal:${ID}`)
  expect(linkAddress({ to: 'gamepass' })).toBe('https://www.xbox.com/xbox-game-pass/pc-game-pass')
  expect(linkAddress({ to: 'giveaway', page: 'quiet-harbour' })).toBe('https://www.gamerpower.com/open/quiet-harbour')
  expect(linkAddress({ to: 'steam', appId: '570' })).toBe('https://store.steampowered.com/app/570/')
  expect(linkAddress({ to: 'history', title: 'DOOM', appId: '379720' })).toBe('https://isthereanydeal.com/steam/app/379720/')
  expect(linkAddress({ to: 'history', title: ' Tom & Jerry #2 ' })).toBe('https://isthereanydeal.com/search/?q=Tom+%26+Jerry+%232')
  const bad = [{ to: 'game', id: 'x' }, { to: 'history', title: ' ' }, { to: 'deal', id: '../x' }, { to: 'deal', id: `${PLAIN_ID}&url=https://evil.example` }, { to: 'giveaway', page: '../../x' }, { to: 'steam', appId: '1/../2' }, { to: 'https://evil.example' }]
  expect(bad.map((link) => linkAddress(link as never))).toEqual(bad.map(() => undefined))
})
