import { CURRENCIES } from './markets'
import type { Game } from './types'

/** Prices, free games and the wishlist. Shared by the main process and the interface. */

/** Where a deal, a giveaway or a mention leads. The main process builds the address itself. */
export type DealLink =
  /** CheapShark sends the user on to the store. Its rules ask for that. `appId`: Steam's number, for a deal on Steam. With Steam on this PC, the game opens there instead. */
  | { to: 'deal'; id: string; appId?: string }
  /** What CheapShark knows about the game of this deal. */
  | { to: 'game'; id: string }
  | { to: 'giveaway'; page: string }
  /** In the Steam app when it is on this PC. */
  | { to: 'steam'; appId: string }
  /** The page of a game on IsThereAnyDeal, or a search for its title. */
  | { to: 'history'; title: string; appId?: string }
  | { to: (typeof FIXED_PAGES)[number] }

export const FIXED_PAGES = ['cheapshark', 'gamerpower', 'gamepass', 'rates'] as const

/** What the user chose in the settings of the Deals tab. */
export interface DealSettings {
  /** Two-letter region for prices. Missing: the same as for Game Pass. */
  market?: string
  /** Prices in US dollars are also worked out in this currency. Missing: they stay as the stores give them. */
  currency?: string
}

export function parseDealSettings(value: unknown): DealSettings {
  const { market, currency } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  return {
    ...(typeof market === 'string' && /^[A-Z]{2}$/.test(market) && { market }),
    ...(typeof currency === 'string' && CURRENCIES.includes(currency) && { currency })
  }
}

export const dealMarket = ({ market, deals }: { market: string; deals?: DealSettings }): string => deals?.market ?? market

/** Exchange rates of the European Central Bank. */
export interface Rates {
  /** The day they are for, like 2026-12-30. */
  on: string
  /** How much one US dollar is in each currency. */
  perDollar: Record<string, number>
}

export interface DealsState {
  /** Missing until they are needed. */
  rates?: Rates
  /** Why there are none. */
  ratesProblem?: string
}

export interface Shop {
  id: string
  name: string
}

/** What Steam asks in the user's own region. Prices there come as text, in the way that region writes them. */
export interface SteamPrice {
  market: string
  /** Hundredths of the region's currency. */
  cents: number
  text: string
  /** Before the discount. Missing without one. */
  wasText?: string
  /** In whole percent. 0 without a discount. */
  discount: number
  /** ISO 8601. When the discount ends. */
  until?: string
}

/** A price in US cents at one shop. `was` is missing without a discount. */
export interface Offer {
  shop: Shop
  dealId: string
  cents: number
  was?: number
  discount: number
}

/** CheapShark's number and Steam's. At least one of the two is there. */
export interface GameNumbers {
  gameId?: string
  steamAppId?: string
}

/** A game as CheapShark knows it. */
export interface PricedGame {
  gameId: string
  title: string
  steamAppId?: string
  /** Wide art when Steam has the game, or else the shop's own picture in any shape. https only. */
  pictureUrl?: string
}

export interface Deal extends PricedGame {
  /** The lowest price among the deals found. */
  offer: Offer
  /** How many more shops have it on sale, as far as they were found. */
  others: number
  /** Share of good reviews on Steam, in percent. */
  rating?: number
  steam?: SteamPrice
  heroUrl?: string
}

/** A deal with what is known about the game, to work out who would like it. */
export type Candidate = Deal & Pick<Game, 'genres' | 'modes' | 'vr' | 'indie' | 'released'>

export interface FoundGame extends PricedGame {
  /** Lowest price now, in US cents. */
  cents: number
  /** The deal with that price. The search does not say at which store. */
  dealId?: string
}

export interface FoundGames {
  /** The best fit first. */
  games: FoundGame[]
  /** What was looked for instead, when nothing had the name as typed. */
  instead?: string
}

export interface Comparison extends PricedGame {
  /** Cheapest first. */
  offers: Offer[]
  /** The lowest price that CheapShark has seen. `on`: ISO 8601. */
  lowest?: { cents: number; on: string }
  steam?: SteamPrice
  heroUrl?: string
}

export interface FreeGame {
  /** Its page at GamerPower, which leads to the giveaway. */
  page: string
  title: string
  shop: string
  /** From a store that most people know. */
  big: boolean
  /** In US cents. */
  worth?: number
  /** The last day, like 2026-12-31. Missing when there is no known end. */
  until?: string
  pictureUrl?: string
}

export const DEAL_SORTS = { best: 'Best deals', popular: 'Most popular', discount: 'Biggest discount', price: 'Lowest price', recent: 'Newest', title: 'Name' } as const
export type DealSort = keyof typeof DEAL_SORTS
export const DISCOUNTS = [0, 25, 50, 75, 90] as const
/** In US dollars. 0: any price. */
export const TOP_PRICES = [0, 5, 10, 20, 30] as const

export interface DealQuery {
  title: string
  shopId?: string
  minDiscount: (typeof DISCOUNTS)[number]
  topPrice: (typeof TOP_PRICES)[number]
  sort: DealSort
  page: number
}
export const FIRST_QUERY: DealQuery = { title: '', minDiscount: 0, topPrice: 0, sort: 'best', page: 0 }

export interface DealPage {
  deals: Deal[]
  shops: Shop[]
  /** What was looked for instead, when nothing had the name as typed. */
  instead?: string
  /** The page to ask for next. Missing at the end. */
  next?: number
}

/** `at`: when the service gave this, in milliseconds since 1970. `old`: why there is nothing newer. */
export type Found<T> = { ok: true; data: T; at: number; old?: string } | { ok: false; error: string }

/** What the user wants to pay. Without `market`, in US cents and for any shop. With it, for Steam in that region. */
export interface Target {
  cents: number
  market?: string
}

export interface Wish extends GameNumbers {
  id: string
  title: string
  pictureUrl?: string
  /** ISO 8601 */
  addedAt: string
  target?: Target
}

export interface WishPrice {
  /** In milliseconds since 1970. */
  at: number
  best?: Offer
  lowest?: number
  steam?: SteamPrice
}

export interface Wishlist {
  wishes: Wish[]
  /** By the id of the wish. */
  prices: Record<string, WishPrice>
  /** Never recommended again. The latest comes last. */
  passed?: Passed[]
  refreshing?: boolean
  /** Why the prices are not up to date. */
  problem?: string
}

/** A game that the user is not interested in. `id`: made like the one of a wish. */
export interface Passed {
  id: string
  title: string
}
/** The oldest go first. */
export const MOST_PASSED = 1000

export type WishChange = { add: PricedGame } | { pass: PricedGame } | { unpass: string } | { remove: string } | { target: Target | null; of: string }

export const MOST_WISHES = 500
/** 100,000 in any currency. */
export const HIGHEST_TARGET = 10_000_000

export const wishId = ({ gameId, steamAppId }: GameNumbers): string => (steamAppId ? `steam:${steamAppId}` : `game:${gameId}`)
export const findWish = (wishes: Wish[], game: GameNumbers): Wish | undefined =>
  wishes.find((wish) => (game.steamAppId !== undefined && wish.steamAppId === game.steamAppId) || (game.gameId !== undefined && wish.gameId === game.gameId))

/** `reached`: the price that the user would pay, or less. A target for another region says nothing. */
export function wishState({ target }: Wish, price: WishPrice | undefined, market: string): { onSale: boolean; reached: boolean } {
  const steam = price?.steam?.market === market ? price.steam : undefined
  const now = target && (target.market === undefined ? price?.best?.cents : target.market === market ? steam?.cents : undefined)
  return { onSale: (price?.best?.discount ?? 0) > 0 || (steam?.discount ?? 0) > 0, reached: target !== undefined && now !== undefined && now <= target.cents }
}

/* Checks for ids, used for what the services say and for what the interface sends. */

export const isGameNumber = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value)
/** CheapShark's own form, without the percent signs of an address. */
export const isDealId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9+/]{20,120}={0,2}$/.test(value)
export const isWishId = (value: unknown): value is string => typeof value === 'string' && /^(?:steam|game):[1-9]\d{0,9}$/.test(value)
export const isPageName = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,159}$/i.test(value)
