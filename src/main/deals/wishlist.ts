import { HIGHEST_TARGET, isDealId, isGameNumber, isWishId, wishId, type Offer, type Passed, type PricedGame, type SteamPrice, type Target, type Wish, type WishPrice } from '../../shared/deals'
import { asArray, asCount, asObject, asText, httpsUrl } from '../providers/system'

export interface SavedWishlist {
  wishes: Wish[]
  prices: Record<string, WishPrice>
  passed?: Passed[]
}

export const emptyWishlist = (): SavedWishlist => ({ wishes: [], prices: {} })

const isDate = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value))
const isAmount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

export function parseTarget(value: unknown): Target | undefined {
  const { cents, market } = asObject(value)
  if (!isAmount(cents) || cents > HIGHEST_TARGET || (market !== undefined && !(typeof market === 'string' && /^[A-Z]{2}$/.test(market)))) return undefined
  return { cents, ...(market && { market }) }
}

/** What is left are the fields that a wish keeps. */
export function parsePricedGame(value: unknown): PricedGame | undefined {
  const { gameId, title, steamAppId, pictureUrl } = asObject(value)
  const name = asText(title)
  if (!isGameNumber(gameId) || !name || name.length > 200 || /[\x00-\x1f]/.test(name) || (steamAppId !== undefined && !isGameNumber(steamAppId))) return undefined
  const picture = httpsUrl(pictureUrl)
  return { gameId, title: name, ...(steamAppId && { steamAppId }), ...(picture && { pictureUrl: picture }) }
}

function parseWish(value: unknown): Wish | undefined {
  const { title, gameId, steamAppId, addedAt, target, pictureUrl } = asObject(value)
  const ids = [gameId, steamAppId].filter((id) => id !== undefined)
  if (!asText(title) || ids.length === 0 || !ids.every(isGameNumber) || !isDate(addedAt)) return undefined
  const known = { ...(isGameNumber(gameId) && { gameId }), ...(isGameNumber(steamAppId) && { steamAppId }) }
  const [picture, wanted] = [httpsUrl(pictureUrl), parseTarget(target)]
  return { id: wishId(known), title: asText(title)!, ...known, addedAt, ...(picture && { pictureUrl: picture }), ...(wanted && { target: wanted }) }
}

function parseOffer(value: unknown): Offer | undefined {
  const { shop, dealId, cents, was, discount } = asObject(value)
  const { id, name } = asObject(shop)
  if (!isGameNumber(id) || !asText(name) || !isDealId(dealId) || !isAmount(cents) || !isAmount(discount)) return undefined
  return { shop: { id, name: asText(name)! }, dealId, cents, discount, ...(isAmount(was) && { was }) }
}

function parseSteamPrice(value: unknown): SteamPrice | undefined {
  const { market, cents, text, wasText, discount, until } = asObject(value)
  if (typeof market !== 'string' || !isAmount(cents) || !asText(text) || !isAmount(discount)) return undefined
  return { market, cents, text: asText(text)!, discount, ...(asText(wasText) && { wasText: asText(wasText) }), ...(isDate(until) && { until }) }
}

function parsePrice(value: unknown): WishPrice | undefined {
  const { at, best, lowest, steam } = asObject(value)
  const [offer, local] = [parseOffer(best), parseSteamPrice(steam)]
  return asCount(at) === undefined ? undefined : { at: at as number, ...(offer && { best: offer }), ...(isAmount(lowest) && { lowest }), ...(local && { steam: local }) }
}

/** A wish that cannot be read makes the file damaged, because the user made it. A price can be asked for again. */
export function parseWishlist(raw: unknown): SavedWishlist | undefined {
  const { wishes, prices, passed } = asObject(raw)
  if (!Array.isArray(wishes)) return undefined
  const read = asArray(wishes).map(parseWish)
  if (!read.every((wish) => wish !== undefined)) return undefined
  const known = Object.entries(asObject(prices)).flatMap(([id, value]): [string, WishPrice][] => { const price = parsePrice(value); return price ? [[id, price]] : [] })
  const aside = asArray(passed).flatMap((value): Passed[] => { const { id, title } = asObject(value); return isWishId(id) && asText(title) ? [{ id, title: asText(title)! }] : [] })
  return { wishes: read, prices: Object.fromEntries(known), ...(aside.length > 0 && { passed: aside }) }
}
