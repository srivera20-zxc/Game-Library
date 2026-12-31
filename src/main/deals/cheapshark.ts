import { isDealId, isGameNumber, type Deal, type DealQuery, type DealSort, type FoundGame, type Offer, type PricedGame, type Shop } from '../../shared/deals'
import { asArray, asObject, asText, httpsUrl } from '../providers/system'

/** https://apidocs.cheapshark.com: free without a key, as long as links to the shops go through CheapShark. */
const API = 'https://www.cheapshark.com/api/1.0'
export const PAGE_SIZE = 60
/** The most games that one lookup takes. */
export const GAMES_AT_ONCE = 25
/** The most that a search gives. */
export const MOST_FOUND = 60
const STEAM = '1'
export const SHOPS_URL = `${API}/stores`

const SORTS: Record<DealSort, Record<string, string>> = {
  // Without the limits, unknown games with invented full prices come first.
  best: { sortBy: 'DealRating', steamRating: '70', minimumReviewCount: '500' },
  popular: { sortBy: 'ReviewCount', desc: '1' },
  discount: { sortBy: 'Savings' },
  price: { sortBy: 'Price' },
  recent: { sortBy: 'Recent' },
  title: { sortBy: 'Title' }
}

export function dealsUrl({ title, shopId, topPrice, sort }: Omit<DealQuery, 'page' | 'minDiscount'>, page: number): string {
  // Somebody who types a name wants every version of that game.
  const order = title && sort === 'best' ? { sortBy: 'DealRating' } : SORTS[sort]
  return `${API}/deals?${new URLSearchParams({ onSale: '1', pageSize: String(PAGE_SIZE), pageNumber: String(page), ...order, ...(title && { title }), ...(shopId && { storeID: shopId }), ...(topPrice > 0 && { upperPrice: String(topPrice) }) })}`
}
export const dealsOnSteamUrl = (appIds: string[]): string => `${API}/deals?${new URLSearchParams({ steamAppID: appIds.join(','), pageSize: String(PAGE_SIZE) })}`
export const searchUrl = (title: string): string => `${API}/games?${new URLSearchParams({ title, limit: String(MOST_FOUND) })}`
export const gamesUrl = (gameIds: string[]): string => `${API}/games?${new URLSearchParams({ ids: gameIds.join(',') })}`

/** CheapShark's names, in the form that people know. */
const NAMES: Record<string, string> = { GreenManGaming: 'Green Man Gaming', Uplay: 'Ubisoft Store', 'Epic Games Store': 'Epic Games' }

export const readShops = (body: unknown): Shop[] =>
  asArray(body).flatMap((raw): Shop[] => {
    const { storeID, storeName, isActive } = asObject(raw)
    const name = asText(storeName)
    return isGameNumber(storeID) && name && isActive === 1 ? [{ id: storeID, name: NAMES[name] ?? name }] : []
  })

/** Shops are named by number, so that one CheapShark adds later still shows. */
export type ShopName = (id: string) => Shop
export function shopNames(shops: Shop[]): ShopName {
  const known = new Map(shops.map((shop) => [shop.id, shop]))
  return (id) => known.get(id) ?? { id, name: 'Another store' }
}

function cents(value: unknown): number | undefined {
  const amount = typeof value === 'string' && /^\d{1,6}(\.\d{1,2})?$/.test(value) ? Number(value) : NaN
  return Number.isNaN(amount) ? undefined : Math.round(amount * 100)
}

/** Deal ids come ready for an address. */
function dealId(value: unknown): string | undefined {
  try {
    const id = decodeURIComponent(asText(value) ?? '')
    return isDealId(id) ? id : undefined
  } catch {
    return undefined
  }
}

function readOffer(shop: ShopName, storeId: unknown, id: unknown, now: unknown, full: unknown): Offer | undefined {
  const [price, was, deal] = [cents(now), cents(full), dealId(id)]
  if (!isGameNumber(storeId) || price === undefined || !deal) return undefined
  // Worked out here, because the one that comes along can be odd for shops with rounded prices.
  const discount = was !== undefined && was > price ? Math.round((1 - price / was) * 100) : 0
  return { shop: shop(storeId), dealId: deal, cents: price, discount, ...(discount > 0 && { was }) }
}

function readGame(gameId: unknown, title: unknown, steamAppId: unknown, thumb: unknown): PricedGame | undefined {
  const name = asText(title)
  const pictureUrl = httpsUrl(thumb)
  if (!isGameNumber(gameId) || !name) return undefined
  return { gameId, title: name.slice(0, 200), ...(isGameNumber(steamAppId) && { steamAppId }), ...(pictureUrl && { pictureUrl }) }
}

/** One entry for each shop. */
export function readDeals(body: unknown, shop: ShopName): Deal[] {
  return asArray(body).flatMap((raw): Deal[] => {
    const deal = asObject(raw)
    const game = readGame(deal.gameID, deal.title, deal.steamAppID, deal.thumb)
    const offer = readOffer(shop, deal.storeID, deal.dealID, deal.salePrice, deal.normalPrice)
    const rating = Number(deal.steamRatingPercent)
    return game && offer ? [{ ...game, offer, others: 0, ...(rating > 0 && rating <= 100 && { rating }) }] : []
  })
}

/** One entry for each game, with its lowest price, in the order in which they came. */
export function groupDeals(deals: Deal[]): Deal[] {
  const games = new Map<string, Deal[]>()
  for (const deal of deals) games.set(deal.gameId, [...(games.get(deal.gameId) ?? []), deal])
  return [...games.values()].map((same) => {
    // At the same price, Steam comes first, because its price in the user's region is known.
    const best = same.reduce((a, b) => (b.offer.cents < a.offer.cents || (b.offer.cents === a.offer.cents && b.offer.shop.id === STEAM) ? b : a))
    return { ...best, others: new Set(same.map(({ offer }) => offer.shop.id)).size - 1 }
  })
}

export const readSearch = (body: unknown): FoundGame[] =>
  asArray(body).flatMap((raw): FoundGame[] => {
    const found = asObject(raw)
    const game = readGame(found.gameID, found.external, found.steamAppID, found.thumb)
    const lowest = cents(found.cheapest)
    const deal = dealId(found.cheapestDealID)
    return game && lowest !== undefined ? [{ ...game, cents: lowest, ...(deal && { dealId: deal }) }] : []
  })

export interface GamePrices extends PricedGame {
  /** Cheapest first. */
  offers: Offer[]
  lowest?: { cents: number; on: string }
}

/** By game id. */
export function readGames(body: unknown, shop: ShopName): Map<string, GamePrices> {
  const games = Object.entries(asObject(body)).flatMap(([gameId, raw]): [string, GamePrices][] => {
    const { info, cheapestPriceEver, deals } = asObject(raw)
    const { title, steamAppID, thumb } = asObject(info)
    const game = readGame(gameId, title, steamAppID, thumb)
    if (!game) return []
    const offers = asArray(deals)
      .flatMap((one) => { const { storeID, dealID, price, retailPrice } = asObject(one); return readOffer(shop, storeID, dealID, price, retailPrice) ?? [] })
      .sort((a, b) => a.cents - b.cents)
    const { price, date } = asObject(cheapestPriceEver)
    const lowest = cents(price)
    const seen = typeof date === 'number' && date > 0 && date < 1e11 ? new Date(date * 1000).toISOString() : undefined
    return [[gameId, { ...game, offers, ...(lowest !== undefined && seen && { lowest: { cents: lowest, on: seen } }) }]]
  })
  return new Map(games)
}
