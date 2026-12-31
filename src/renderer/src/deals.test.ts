import { describe, expect, it } from 'vitest'
import { wishState, type Deal, type Offer, type SteamPrice, type Wish } from '../../shared/deals'
import { MARKETS, PRICE_REGIONS } from '../../shared/markets'
import type { Game } from '../../shared/types'
import { DEFAULT_PREFS, parsePrefs } from './prefs'
import { amountText, bestOf, byRealPrice, moneyOf, dealsShown, endOf, FIRST_FILTERS, haveGames, opens, parseAmount, priceOf, regions, usd, wishesShown } from './deals'

const game = (title: string, patch: Partial<Game> = {}): Game => ({ id: `epic:${title}`, store: 'epic', storeGameId: title, title, access: 'owned', installed: false, ...patch })
const have = (games: Game[], settings = {}) => haveGames({ games, userData: {}, settings: { market: 'SE', language: 'sv-se', hdrOffAfter: true, gameLengths: true, ...settings } })

describe('games that the user has', () => {
  const library = [game('Quiet Harbour®'), game('Night Train', { store: 'xbox', access: 'gamepass' }), game('Loud Harbour (PC)', { store: 'steam', storeGameId: '20' }), game('Old Oak', { access: 'gamepass', store: 'xbox' }), game('Old Oak'), game('Salt & Sail'), game('Quiet Harbour Soundtrack', { kind: 'extra' })]
  it.each<[string, string | undefined, string | undefined]>([
    ['quiet harbour', undefined, 'owned'], ['Night Train - Windows Edition', undefined, 'gamepass'], ['Loud Harbour', undefined, 'owned'], ['Another Name', '20', 'owned'],
    ['Old Oak', undefined, 'owned'], ['Salt and Sail', undefined, 'owned'], ['Quiet Harbour 2', undefined, undefined], ['Quiet Harbour Soundtrack', undefined, undefined], ['™', undefined, undefined]
  ])('%s (%s): %s', (title, steamAppId, expected) => expect(have(library)({ title, steamAppId })).toBe(expected))
  it('forgets Game Pass for those who turned it off', () => expect(have(library, { gamePassCatalogue: false })({ title: 'Night Train' })).toBeUndefined())
  it('hides them from the deals, but not what is in Game Pass', () => {
    const deals = ['Quiet Harbour', 'Night Train', 'New Game', 'New Game'].map((title, i) => ({ gameId: String(Math.min(i, 2)), title }) as Deal)
    expect(dealsShown(deals, have(library), false).map(({ title }) => title)).toEqual(['Night Train', 'New Game'])
    expect(dealsShown(deals, have(library), true)).toHaveLength(3)
  })
})

const offer: Offer = { shop: { id: '7', name: 'GOG' }, dealId: 'x', cents: 749, was: 1499, discount: 50 }
const steam: SteamPrice = { market: 'SE', cents: 739, text: '7,39€', wasText: '14,79€', discount: 50 }

it('says prices in the money that they are in', () => {
  expect([0, 749, 123456].map(usd)).toEqual(['Free', '$7.49', '$1,234.56'])
  expect(priceOf(offer, steam, moneyOf(undefined, undefined))).toEqual({ now: '$7.49', was: '$14.99', discount: 50 })
  expect(priceOf({ ...offer, shop: { id: '1', name: 'Steam' } }, steam, moneyOf('EUR', RATES))).toEqual({ now: '7,39€', was: '14,79€', discount: 50 })
})

it('says where a deal opens, and sends the number on Steam only for a deal there', () => {
  const onSteam = { shop: { id: '1', name: 'Steam' }, dealId: 'x' }
  expect(opens(onSteam, '20', true)).toEqual({ link: { to: 'deal', id: 'x', appId: '20' }, where: 'Open in Steam' })
  expect(opens(onSteam, '20', false).where).toBe('Open Steam in your browser')
  expect(opens(onSteam, undefined, true)).toEqual({ link: { to: 'deal', id: 'x' }, where: 'Open Steam in your browser' })
  expect(opens(offer, '20', true)).toEqual({ link: { to: 'deal', id: 'x' }, where: 'Open GOG in your browser' })
})

it('reads the amounts that people type', () => {
  expect(['12', ' 12,5 ', '9.99', '0'].map(parseAmount)).toEqual([1200, 1250, 999, 0])
  expect(['', 'x', '-1', '1.234', '9999999', '100001'].map(parseAmount)).toEqual(Array(6).fill(undefined))
  expect([1200, 1250].map(amountText)).toEqual(['12', '12.50'])
})

it('says when a giveaway ends, by the day here', () => {
  const now = new Date(2026, 11, 30, 23, 30).getTime()
  expect(['2026-12-30', '2026-12-31', '2027-01-02', undefined].map((day) => endOf(day, now))).toEqual([
    { text: 'Ends today', soon: true }, { text: 'Ends tomorrow', soon: true }, { text: 'Free until 2 Jan 2027', soon: false }, { text: 'No end date given', soon: false }
  ])
})

describe('the wishlist', () => {
  const wish = (title: string, target?: Wish['target']): Wish => ({ id: `game:${title}`, title, gameId: '1', addedAt: '2026-12-01T00:00:00.000Z', ...(target && { target }) })
  it.each<[string, Wish['target'], boolean]>([
    ['the best price in dollars', { cents: 749 }, true], ['too little', { cents: 748 }, false], ['the price on Steam here', { cents: 739, market: 'SE' }, true], ['a price for another region', { cents: 9999, market: 'NO' }, false], ['no price of their own', undefined, false]
  ])('reaches %s', (_, target, reached) => expect(wishState(wish('A', target), { at: 1, best: offer, steam }, 'SE')).toEqual({ onSale: true, reached }))
  it('has nothing to say without prices', () => expect(wishState(wish('A', { cents: 100 }), undefined, 'SE')).toEqual({ onSale: false, reached: false }))
  it('starts with the games worth a look', () => {
    const wishes = [wish('Apple'), wish('Banana'), wish('Cherry', { cents: 800 })]
    const prices = { 'game:Banana': { at: 1, best: offer }, 'game:Cherry': { at: 1, best: offer }, 'game:Apple': { at: 1 } }
    expect(wishesShown({ wishes, prices }, 'SE').map((one) => one.wish.title)).toEqual(['Cherry', 'Banana', 'Apple'])
    expect(wishesShown({ wishes, prices }, 'SE', 'APP').map((one) => one.wish.title)).toEqual(['Apple'])
  })
})

const RATES = { on: '2026-12-30', perDollar: { EUR: 0.5, JPY: 160 } }
it('marks every converted price, and says what the store asks', () => {
  const offer = { shop: { id: '7', name: 'GOG' }, dealId: 'x', cents: 749, was: 1499, discount: 50 }
  expect(priceOf(offer, undefined, moneyOf('EUR', RATES))).toEqual({ now: '≈€3.75', was: '≈€7.50', asked: '$7.49', discount: 50 })
  expect(moneyOf('JPY', RATES).text(1000)).toBe('≈¥1,600')
  expect(moneyOf('EUR', RATES).text(0)).toBe('Free')
  // Without a rate, nothing is made up.
  expect(moneyOf('SEK', RATES).text(749)).toBe('$7.49')
  expect(moneyOf('EUR', undefined)).toMatchObject({ currency: 'USD' })
})

it('compares with what Steam asks in the region of the user', () => {
  const offer = (id: string, cents: number): Offer => ({ shop: { id, name: id === '1' ? 'Steam' : `Shop ${id}` }, dealId: id, cents, discount: 10 })
  const steam = (cents: number, text: string): SteamPrice => ({ market: 'GT', cents, text, discount: 75 })
  const offers = [offer('2', 500), offer('3', 550), offer('1', 624)]
  expect(byRealPrice(offers, steam(124, '$1.24')).map(({ dealId }) => dealId)).toEqual(['1', '2', '3'])
  expect(byRealPrice(offers, steam(9900, 'CLP$9.900')).map(({ dealId }) => dealId)).toEqual(['2', '3', '1'])
  expect(bestOf(offers[0]!, steam(124, '$1.24'))).toMatchObject({ shop: { id: '1', name: 'Steam' }, cents: 124, discount: 75 })
  expect(bestOf(offers[0]!, steam(501, '$5.01'))).toBe(offers[0])
  expect(bestOf(offers[0]!, steam(124, 'C$ 1.24'))).toBe(offers[0])
})

it('lists every region once, by name', () => {
  expect(new Set(PRICE_REGIONS).size).toBe(PRICE_REGIONS.length)
  const listed = regions(PRICE_REGIONS, 'GT')
  expect(listed).toContainEqual({ code: 'GT', name: 'Guatemala' })
  expect(listed.filter(({ code, name }) => code === name)).toEqual([])
  expect(new Set(listed.map(({ name }) => name)).size).toBe(listed.length)
  // One that is not in the list stays, when it is in use.
  expect(regions(MARKETS, 'DO').map(({ code }) => code)).toContain('DO')
})

it('remembers the choices on the page, except damaged ones', () => {
  const deals = { shopId: '25', minDiscount: 50, topPrice: 10, sort: 'price', showOwned: true } as const
  expect(parsePrefs(JSON.stringify({ ...DEFAULT_PREFS, deals })).deals).toEqual(deals)
  expect(parsePrefs(JSON.stringify({ deals: { shopId: 'x', minDiscount: 51, topPrice: '10', sort: 'constructor', showOwned: 1 } })).deals).toEqual(FIRST_FILTERS)
})
