/** Prices over time. Shared by the main process and the interface. */

/** From `t` on, until the next point. `cents` is null while the store did not sell it. In milliseconds since 1970 and hundredths. */
export type PricePoint = [t: number, cents: number | null, discount: number]

export interface PriceLine {
  id: string
  /** The store. */
  name: string
  /** A code such as EUR, or an amount as Steam writes it in that region, which shows how to write the others. */
  money: { code: string } | { like: string }
  /** The oldest first. */
  points: PricePoint[]
  /** When the last price was still right. */
  until: number
}

export interface PriceHistory {
  /** From IsThereAnyDeal, for the user's region. Missing without a key, or when it does not know the game. */
  itad?: { lines: PriceLine[]; market: string; /** Its own name for the game. */ title: string; at: number }
  /** What this app saw itself: US prices of the stores, and Steam in regions that were chosen. */
  seen: PriceLine[]
  /** Why there is nothing from IsThereAnyDeal, although there is a key. */
  problem?: string
}

/** One point for each change. Points that say the same as the one before are left out. */
export function addPoint(points: PricePoint[], [t, cents, discount]: PricePoint, most: number): PricePoint[] {
  const last = points.at(-1)
  if (last && (t < last[0] || (last[1] === cents && last[2] === discount))) return points
  return [...(last?.[0] === t ? points.slice(0, -1) : points), [t, cents, discount] satisfies PricePoint].slice(-most)
}

export type BestPoint = [t: number, cents: number | null, discount: number, shop: string]

/** The lowest price among the stores at each moment. The lines have to be in one currency. */
export function bestOf(lines: PriceLine[]): { points: BestPoint[]; until: number } {
  const until = Math.max(0, ...lines.map((line) => line.until))
  const events = lines
    .flatMap((line) => [...line.points.map(([t, cents, discount]) => ({ t, cents, discount, line })), ...(line.until < until ? [{ t: line.until, cents: null, discount: 0, line }] : [])])
    .sort((a, b) => a.t - b.t)
  const now = new Map<PriceLine, { cents: number; discount: number }>()
  const points: BestPoint[] = []
  events.forEach(({ t, cents, discount, line }, index) => {
    if (cents === null) now.delete(line)
    else now.set(line, { cents, discount })
    if (events[index + 1]?.t === t) return
    const [best] = [...now].sort(([, a], [, b]) => a.cents - b.cents)
    const last = points.at(-1)
    const next: BestPoint = best ? [t, best[1].cents, best[1].discount, best[0].name] : [t, null, 0, '']
    if (last ? last[1] !== next[1] || last[3] !== next[3] : next[1] !== null) points.push(next)
  })
  return { points, until }
}
