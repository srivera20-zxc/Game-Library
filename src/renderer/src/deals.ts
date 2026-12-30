import { normalise } from '../../shared/collections'
import { DEAL_SORTS, DISCOUNTS, FIRST_QUERY, HIGHEST_TARGET, TOP_PRICES, wishState, type Deal, type DealQuery, type Offer, type PricedGame, type SteamPrice, type Wish, type Wishlist, type WishPrice } from '../../shared/deals'
import { isExtra } from '../../shared/extras'
import { titleKey } from '../../shared/titles'
import type { Game, LibrarySnapshot } from '../../shared/types'
import { formatDate, formatReleased } from './format'

/** What the user chose on the Deals page. */
export type DealFilters = Pick<DealQuery, 'shopId' | 'minDiscount' | 'topPrice' | 'sort'> & { showOwned: boolean }
export const FIRST_FILTERS: DealFilters = { minDiscount: FIRST_QUERY.minDiscount, topPrice: FIRST_QUERY.topPrice, sort: FIRST_QUERY.sort, showOwned: false }

export function parseDealFilters(value: unknown): DealFilters {
  const saved = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  return {
    ...(typeof saved.shopId === 'string' && /^\d{1,4}$/.test(saved.shopId) && { shopId: saved.shopId }),
    minDiscount: DISCOUNTS.find((one) => one === saved.minDiscount) ?? FIRST_FILTERS.minDiscount,
    topPrice: TOP_PRICES.find((one) => one === saved.topPrice) ?? FIRST_FILTERS.topPrice,
    sort: (Object.keys(DEAL_SORTS) as (keyof typeof DEAL_SORTS)[]).find((one) => one === saved.sort) ?? FIRST_FILTERS.sort,
    showOwned: saved.showOwned === true
  }
}

export type Having = 'owned' | 'gamepass'

/** Says whether the user has a game, or could play it with Game Pass. The library stays on this PC: only this compares it. */
export function haveGames({ games, userData, settings }: Pick<LibrarySnapshot, 'games' | 'userData' | 'settings'>): (game: Pick<PricedGame, 'title' | 'steamAppId'>) => Having | undefined {
  const known = new Map<string, Having>()
  const keysOf = ({ title, store, storeGameId, launch }: Game) => [titleKey(title), store === 'steam' ? `steam:${storeGameId}` : launch?.steamAppId ? `steam:${launch.steamAppId}` : '']
  for (const game of games) {
    const have = game.access === 'gamepass' ? 'gamepass' : 'owned'
    // A test version or a soundtrack is not the game, and one for a console is not the one in a store.
    if (game.store === 'emulator' || (have === 'gamepass' && settings.gamePassCatalogue === false) || isExtra(game, userData[game.id])) continue
    for (const key of keysOf(game)) if (key && known.get(key) !== 'owned') known.set(key, have)
  }
  return ({ title, steamAppId }) => {
    const found = [steamAppId && known.get(`steam:${steamAppId}`), known.get(titleKey(title))]
    return found.includes('owned') ? 'owned' : found.includes('gamepass') ? 'gamepass' : undefined
  }
}

/** Finds a game in the Game Pass catalogue, also when the user owns it elsewhere. */
export function gamePassGames({ games, settings }: Pick<LibrarySnapshot, 'games' | 'settings'>): (title: string) => Game | undefined {
  const known = new Map(settings.gamePassCatalogue === false ? [] : games.filter(({ access }) => access === 'gamepass').map((game) => [titleKey(game.title), game]))
  return (title) => known.get(titleKey(title))
}

export const HAVING_TEXT: Record<Having, string> = { owned: 'In your library', gamepass: 'In Game Pass' }

export const usd = (cents: number): string => (cents === 0 ? 'Free' : `$${(cents / 100).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

export interface ShownPrice {
  now: string
  was?: string
  discount: number
}

const STEAM_SHOP = '1'
export const isSteam = ({ shop }: Pick<Offer, 'shop'>): boolean => shop.id === STEAM_SHOP

const steamPrice = ({ text, wasText, discount }: SteamPrice): ShownPrice => ({ now: text, discount, ...(wasText && { was: wasText }) })
/** Steam's own price for the user's region counts more than the one in US dollars. */
export function priceOf(offer: Offer, steam?: SteamPrice): ShownPrice {
  if (steam && isSteam(offer)) return steamPrice(steam)
  return { now: usd(offer.cents), discount: offer.discount, ...(offer.was !== undefined && { was: usd(offer.was) }) }
}
/** To compare with, where another store is cheaper. */
export const steamBeside = (offer: Offer | undefined, steam?: SteamPrice): string | undefined => (steam && !(offer && isSteam(offer)) ? steam.text : undefined)

export function dealsShown(deals: Deal[], have: (game: Deal) => Having | undefined, showOwned: boolean): Deal[] {
  // The same game can come again with the next page.
  const once = [...new Map(deals.toReversed().map((deal) => [deal.gameId, deal])).values()].toReversed()
  return showOwned ? once : once.filter((deal) => have(deal) !== 'owned')
}

/** `soon`: today or tomorrow. */
export function endOf(day: string | undefined, now: number): { text: string; soon: boolean } {
  if (!day) return { text: 'No end date given', soon: false }
  const today = new Date(now)
  const days = Math.round((Date.parse(day) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000)
  return days <= 0 ? { text: 'Ends today', soon: true } : days === 1 ? { text: 'Ends tomorrow', soon: true } : { text: `Free until ${formatReleased(day)}`, soon: false }
}

export const lowestText = ({ cents, on }: { cents: number; on: string }): string => `${usd(cents)} on ${formatDate(on)}`

/** Hundredths, from "12", "12.5" or "12,50". */
export function parseAmount(text: string): number | undefined {
  const found = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(text.trim())
  if (!found) return undefined
  const cents = Number(found[1]) * 100 + Number((found[2] ?? '').padEnd(2, '0'))
  return cents <= HIGHEST_TARGET ? cents : undefined
}
export const amountText = (cents: number): string => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2))

export interface ShownWish {
  wish: Wish
  price?: WishPrice
  onSale: boolean
  reached: boolean
}

/** The games to look at first: the price that the user would pay, then a sale. */
export function wishesShown({ wishes, prices }: Wishlist, market: string, search = ''): ShownWish[] {
  const wanted = normalise(search)
  const place = ({ reached, onSale }: ShownWish) => (reached ? 0 : onSale ? 1 : 2)
  return wishes
    .filter(({ title }) => normalise(title).includes(wanted))
    .map((wish) => ({ wish, price: prices[wish.id], ...wishState(wish, prices[wish.id], market) }))
    .sort((a, b) => place(a) - place(b) || a.wish.title.localeCompare(b.wish.title))
}
/** How many wishes are worth a look now. */
export const goodWishes = (list: Wishlist, market: string): number => wishesShown(list, market).filter(({ onSale, reached }) => onSale || reached).length
