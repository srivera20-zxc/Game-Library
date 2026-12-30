import type { Candidate, Comparison, Deal, DealPage, DealQuery, Found, FoundGames, FreeGame, Offer, Rates, Shop, SteamPrice, Wish, Wishlist } from '../../shared/deals'
import type { PriceHistory, PriceLine, PricePoint } from '../../shared/price-history'
import { normalise } from '../../shared/collections'
import { wishId } from '../../shared/deals'
import { correct, rankTitles } from '../../shared/find'

/** Sample prices for the Deals page. `?deals=`: `loading`, `offline`, `down`, `old`, `empty` or `nowishes`. */

const SHOPS: Shop[] = [['1', 'Steam'], ['25', 'Epic Games'], ['7', 'GOG'], ['3', 'Green Man Gaming'], ['15', 'Fanatical'], ['23', 'GameBillet'], ['30', 'IndieGala'], ['2', 'GamersGate']].map(([id, name]) => ({ id: id!, name: name! }))
type Sample = [title: string, appId: number, shop: string, cents: number, was: number, others: number, rating: number, steam?: [now: number, was: number]]
const SAMPLES: Sample[] = [
  ['Cyberpunk 2077', 1091500, '1', 1799, 5999, 1, 89, [1799, 5999]],
  ['Titan Quest II', 1154030, '25', 2639, 3999, 1, 81, [2639, 3999]],
  ['Fury Unleashed', 465200, '2', 200, 1999, 0, 88, [195, 1950]],
  ['Terraria', 105600, '1', 499, 999, 1, 97, [487, 975]],
  ['Spiritfarer', 972660, '7', 749, 2999, 2, 96, [799, 2999]],
  ["Baldur's Gate 3", 1086940, '7', 3899, 5999, 1, 96, [3899, 5999]],
  ['ELDEN RING', 1245620, '23', 3390, 5999, 7, 94, [3899, 5999]],
  ['Rust', 252490, '1', 1999, 3999, 1, 86, [1999, 3999]],
  ['The Survivalists', 897450, '25', 0, 2499, 0, 75, [249, 2499]],
  ["Garry's Mod", 4000, '1', 499, 999, 1, 97, [499, 999]],
  ['Thronebreaker: The Witcher Tales', 973760, '1', 399, 1999, 1, 87, [399, 1999]],
  ['Hades', 1145360, '1', 624, 2499, 0, 98, [612, 2450]],
  ['Hollow Knight', 367520, '7', 749, 1499, 2, 97, [739, 1479]],
  ['Disco Elysium - The Final Cut', 632470, '15', 799, 3999, 4, 93, [999, 3999]],
  ['Red Dead Redemption 2', 1174180, '23', 1379, 5999, 5, 92, [1499, 5999]],
  ['Slay the Spire', 646570, '1', 624, 2499, 1, 97, [612, 2450]],
  ['Subnautica', 264710, '30', 899, 2999, 2, 97, [989, 2999]],
  ['Heroes of Might and Magic 3: Complete', 0, '7', 499, 999, 0, 0],
  ['Stray', 1332010, '3', 1349, 2999, 3, 97, [1499, 2999]],
  ['Sid Meier’s Civilization VI', 289070, '15', 299, 5999, 6, 86, [599, 5999]],
  ['Vampire Survivors', 1794680, '1', 374, 499, 0, 98, [374, 499]],
  ['DAVE THE DIVER', 1868140, '1', 1199, 1999, 2, 97, [1199, 1999]],
  ['Dead Cells', 588650, '7', 1249, 2499, 3, 97, [1249, 2499]],
  ['Control Ultimate Edition', 870780, '25', 399, 3999, 5, 89, [399, 3999]],
  ['Outer Wilds', 753640, '3', 1499, 2499, 1, 95, [1379, 2299]]
]
const inEuros = (cents: number): string => `${(cents / 100).toFixed(2).replace('.', ',')}€`
const discount = (now: number, was: number): number => Math.round((1 - now / was) * 100)
const art = (appId: number, file: string): string => `https://shared.steamstatic.com/store_item_assets/steam/apps/${appId}/${file}`
const steamPrice = (now: number, was: number): SteamPrice => ({ market: 'DE', cents: now, text: inEuros(now), wasText: inEuros(was), discount: discount(now, was) })
const offer = (shop: string, cents: number, was: number, id: string): Offer => ({ shop: SHOPS.find((one) => one.id === shop)!, dealId: `${id}x`.padEnd(43, 'A') + '=', cents, was, discount: discount(cents, was) })

const DEALS: Deal[] = SAMPLES.map(([title, appId, shop, cents, was, others, rating, steam], index) => ({
  gameId: String(100 + index), title, offer: offer(shop, cents, was, `deal${index}`), others,
  ...(rating && { rating }),
  ...(appId ? { steamAppId: String(appId), pictureUrl: art(appId, 'header.jpg'), heroUrl: art(appId, 'library_hero.jpg') } : {}),
  ...(steam && { steam: steamPrice(...steam) })
}))

const inDays = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
const FREE: FreeGame[] = ([
  ['The Survivalists', 'Epic Games', 2499, 0, 897450], ['Bunnyhop', 'Epic Games', 499, 1, 0], ["Anna's Quest", 'GOG', 1999, 3, 327220], ['Fury Unleashed', 'Epic Games', 1999, 4, 465200], ['Thronebreaker: The Witcher Tales', 'Steam', 1999, undefined, 973760],
  ['Hotdog Killer', 'itch.io', 350, 2, 0], ['Exit Limbo: Opening', 'IndieGala', 699, undefined, 0]
] as [string, string, number, number | undefined, number][]).map(([title, shop, worth, days, appId], index) => ({
  page: normalise(title).replaceAll(' ', '-'), title, shop, big: index < 5, worth, ...(days !== undefined && { until: inDays(days) }), ...(appId && { pictureUrl: art(appId, 'header.jpg') })
}))

const wish = (title: string, target?: Wish['target']): Wish => {
  const { gameId, steamAppId, pictureUrl } = DEALS.find((deal) => deal.title === title)!
  return { id: wishId({ gameId, steamAppId }), title, gameId, steamAppId, pictureUrl, addedAt: '2026-12-01T10:00:00.000Z', ...(target && { target }) }
}
export function mockWishlist(kind: string | null): Wishlist {
  if (kind === 'nowishes') return { wishes: [], prices: {} }
  const wishes = [wish('Outer Wilds', { cents: 1500 }), wish('Stray', { cents: 1000 }), wish('Subnautica'), wish('ELDEN RING', { cents: 2500, market: 'DE' }), { ...wish('Dead Cells'), title: 'Dead Cells' }]
  const at = Date.now() - 40 * 60_000
  const prices = Object.fromEntries(wishes.map(({ id, title }) => {
    const { offer: best, steam } = DEALS.find((deal) => deal.title === title)!
    if (title === 'Dead Cells') return [id, { at, best: { shop: best.shop, dealId: best.dealId, cents: 2499, discount: 0 }, lowest: 999 }]
    return [id, { at, best, steam, lowest: Math.round(best.cents * 0.8) }]
  }))
  return { wishes, prices, ...((kind === 'offline' || kind === 'down') && { problem: problemOf(kind)! }) }
}

/** Made up, with a sale now and then. `many`: from IsThereAnyDeal, else what the app saw itself. */
function sampleHistory(kind: string | null, connected: boolean): PriceHistory {
  const day = 86_400_000
  const now = Date.now()
  const line = (id: string, name: string, days: number, full: number, every: number, low: number, code: string): PriceLine => {
    const points: PricePoint[] = [[now - days * day, full, 0]]
    for (let ago = days - every; ago > 12; ago -= every) {
      const off = 25 + ((ago * 7) % 4) * 10 + (ago < 200 ? 10 : 0)
      points.push([now - ago * day, Math.max(low, Math.round((full * (1 - off / 100)) / 10) * 10 - 1), off], [now - (ago - 9) * day, full, 0])
    }
    if (days > 20) points.push([now - 4 * day, Math.round(full * 0.4), 60])
    return { id, name, money: { code }, points, until: now }
  }
  if (kind === 'nohistory') return { seen: [] }
  const seen: PriceLine[] = [line('shop:1', 'Steam', 47, 2499, 21, 999, 'USD'), line('shop:7', 'GOG', 47, 2499, 17, 899, 'USD'), { ...line('steam:DE', 'Steam', 47, 2450, 21, 979, 'EUR'), money: { like: '24,50€' } }]
  if (!connected) return { seen }
  return { seen, itad: { title: 'Hades', market: 'DE', at: now - 3 * 3_600_000, lines: [line('itad:61:EUR', 'Steam', 1500, 2450, 74, 612, 'EUR'), line('itad:35:EUR', 'GOG', 1200, 2499, 91, 749, 'EUR'), line('itad:16:EUR', 'Epic Game Store', 1100, 2499, 120, 899, 'EUR')] } }
}

const SAMPLE_GENRES = [['Role-playing', 'Open World', 'Action'], ['Roguelite', 'Action'], ['Platformer', 'Indie'], ['Sandbox', 'Survival'], ['Strategy', 'Turn-Based'], ['Adventure', 'Story Rich'], ['Puzzle', 'Exploration']]

export const SAMPLE_RATES: Rates = { on: '2026-12-30', perDollar: { EUR: 0.94, GBP: 0.79, SEK: 10.6, JPY: 162.5 } }

const problemOf = (kind: string | null, who = 'CheapShark'): string | undefined =>
  kind === 'offline' ? 'This PC is not connected to the internet.' : kind === 'down' || kind === 'old' ? `${who} did not answer. Try again later.` : undefined
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

export function mockDeals(kind: string | null, connected: () => boolean) {
  const answer = async <T,>(data: T, who?: string): Promise<Found<T>> => {
    await wait(kind === 'loading' ? 1e9 : 250)
    const problem = problemOf(kind, who)
    if (problem && kind !== 'old') return { ok: false, error: problem }
    return { ok: true, data, at: Date.now() - (problem ? 5 * 3_600_000 : 60_000), ...(problem && { old: problem }) }
  }
  return {
    findDeals({ title, shopId, minDiscount, topPrice, sort, page }: DealQuery): Promise<Found<DealPage>> {
      const found = DEALS.filter((deal) => normalise(deal.title).includes(normalise(title)) && (!shopId || deal.offer.shop.id === shopId) && deal.offer.discount >= minDiscount && (!topPrice || deal.offer.cents <= topPrice * 100))
      if (sort === 'price') found.sort((a, b) => a.offer.cents - b.offer.cents)
      if (sort === 'discount') found.sort((a, b) => b.offer.discount - a.offer.discount)
      if (sort === 'title') found.sort((a, b) => a.title.localeCompare(b.title))
      const deals = kind === 'empty' ? [] : page === 0 ? found : found.map((deal) => ({ ...deal, gameId: `${deal.gameId}${page}`, title: `${deal.title}: More` }))
      return answer({ deals, shops: SHOPS, ...(page < 1 && found.length > 12 && { next: page + 1 }) })
    },
    findCandidates: (): Promise<Found<Candidate[]>> => answer(kind === 'empty' ? [] : DEALS.map((deal, index) => ({ ...deal, genres: SAMPLE_GENRES[index % SAMPLE_GENRES.length], modes: ['single'], indie: index % 3 === 1 }))),
    findFreeGames: (): Promise<Found<FreeGame[]>> => answer(kind === 'empty' ? [] : FREE, 'GamerPower'),
    findPrices(typed: string): Promise<Found<FoundGames>> {
      const found = rankTitles(typed, DEALS)
      const instead = found[0] && !found[0].fit.exact ? correct(typed, DEALS.map(({ title }) => title)) : undefined
      return answer({ games: found.map(({ item: { gameId, title, steamAppId, pictureUrl, offer } }) => ({ gameId, title, steamAppId, pictureUrl, cents: offer.cents })), ...(instead && { instead }) })
    },
    findHistory: async (): Promise<Found<PriceHistory>> => answer(sampleHistory(kind, connected())),
    comparePrices({ gameId, steamAppId }: { gameId?: string; steamAppId?: string }): Promise<Found<Comparison>> {
      const { offer: best, others, rating: _, ...deal } = DEALS.find((one) => one.gameId === gameId || one.steamAppId === steamAppId) ?? DEALS[5]!
      const was = best.was!
      const more = SHOPS.filter(({ id }) => id !== best.shop.id).slice(0, Math.max(2, others)).map(({ id }, index) => offer(id, index < 3 ? Math.min(was, best.cents + 180 * (index + 1)) : was, was, `other${index}`))
      return answer({ ...deal, offers: [best, ...more], lowest: { cents: Math.round(best.cents * 0.8), on: '2026-06-26T17:00:00.000Z' } })
    }
  }
}
