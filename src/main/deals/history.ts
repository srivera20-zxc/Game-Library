import { wishId, type GameNumbers, type Offer, type SteamPrice } from '../../shared/deals'
import { addPoint, type PriceLine, type PricePoint } from '../../shared/price-history'
import { asArray, asCount, asObject, asText } from '../providers/system'

/** The prices that the app came across anyway, for games on the wishlist and games that the user opened. */
export interface SeenPrices {
  games: Record<string, SeenGame>
}
interface SeenGame {
  /** When it was last looked at. */
  at: number
  lines: PriceLine[]
}

export const MOST_SEEN = { games: 400, lines: 40, points: 250 }
export const noPrices = (): SeenPrices => ({ games: {} })

function parsePoint(value: unknown): PricePoint | undefined {
  const [t, cents, discount] = asArray(value)
  return asCount(t) !== undefined && (cents === null || asCount(cents) !== undefined) && asCount(discount) !== undefined ? [t as number, cents as number | null, discount as number] : undefined
}

export function parseLine(value: unknown): PriceLine | undefined {
  const { id, name, money, points, until } = asObject(value)
  const { code, like } = asObject(money)
  const format = typeof code === 'string' && /^[A-Z]{3}$/.test(code) ? { code } : asText(like) ? { like: asText(like)! } : undefined
  if (!asText(id) || !asText(name) || !format || asCount(until) === undefined) return undefined
  return { id: asText(id)!, name: asText(name)!, money: format, until: until as number, points: asArray(points).flatMap((one) => { const point = parsePoint(one); return point ? [point] : [] }) }
}

/** Games that cannot be read are left out. Only a file that is something else counts as damaged. */
export function parseSeen(raw: unknown): SeenPrices | undefined {
  const { games } = asObject(raw)
  if (games !== asObject(games)) return undefined
  return {
    games: Object.fromEntries(Object.entries(asObject(games)).flatMap(([id, value]): [string, SeenGame][] => {
      const { at, lines } = asObject(value)
      return asCount(at) === undefined ? [] : [[id, { at: at as number, lines: asArray(lines).flatMap((line) => parseLine(line) ?? []) }]]
    }))
  }
}

export interface Look {
  /** Every store that sells it now. Missing when the stores were not asked. */
  offers?: Offer[]
  steam?: SteamPrice
}

/** CheapShark's number comes first, because editions share the one of Steam. */
export const seenId = ({ gameId, steamAppId }: GameNumbers): string => (gameId ? `game:${gameId}` : wishId({ steamAppId }))

/** Adds what was seen now. Only changes take room. `keep`: games that go last when there are too many. */
export function see(seen: SeenPrices, game: GameNumbers, { offers, steam }: Look, now: number, keep: ReadonlySet<string> = new Set()): SeenPrices {
  if (!offers && !steam) return seen
  const id = seenId(game)
  const lines = new Map(seen.games[id]?.lines.map((line) => [line.id, line]))
  const add = (line: Pick<PriceLine, 'id' | 'name' | 'money'>, cents: number | null, discount: number): void => {
    lines.set(line.id, { ...line, points: addPoint(lines.get(line.id)?.points ?? [], [now, cents, discount], MOST_SEEN.points), until: Math.max(now, lines.get(line.id)?.until ?? 0) })
  }
  if (offers) {
    // The cheapest comes first, and a store can have the game twice.
    const once = new Map(offers.toReversed().map((offer) => [`shop:${offer.shop.id}`, offer]))
    for (const [key, { shop, cents, discount }] of once) add({ id: key, name: shop.name, money: { code: 'USD' } }, cents, discount)
    for (const line of [...lines.values()]) if (line.id.startsWith('shop:') && !once.has(line.id)) add(line, null, 0)
  }
  if (steam) add({ id: `steam:${steam.market}`, name: 'Steam', money: { like: steam.text } }, steam.cents, steam.discount)
  const kept = [...lines.values()].sort((a, b) => b.points.at(-1)![0] - a.points.at(-1)![0]).slice(0, MOST_SEEN.lines)
  const games = { ...seen.games, [id]: { at: now, lines: kept } }
  const all = Object.entries(games)
  if (all.length <= MOST_SEEN.games) return { games }
  const order = all.sort(([a, x], [b, y]) => Number(keep.has(b)) - Number(keep.has(a)) || y.at - x.at)
  return { games: Object.fromEntries(order.slice(0, MOST_SEEN.games)) }
}
