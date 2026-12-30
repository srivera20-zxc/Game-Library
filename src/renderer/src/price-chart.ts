import { bestOf, type BestPoint, type PriceHistory, type PriceLine } from '../../shared/price-history'
import { nameOfRegion } from './deals'
import { formatDate } from './format'

/** What the chart of a game can show, and what it says. Everything here is worked out from the lines that came along. */

const DAY_MS = 86_400_000
export const RANGES = [{ id: '3m', label: '3 months', days: 91 }, { id: '1y', label: '1 year', days: 365 }, { id: 'all', label: 'All', days: Infinity }] as const
export type RangeId = (typeof RANGES)[number]['id']

export interface ChartView {
  id: string
  label: string
  group: string
  source: 'itad' | 'seen'
  points: BestPoint[]
  until: number
  money: PriceLine['money']
  /** The lowest of all stores, instead of one of them. */
  best?: true
}

const alone = (line: PriceLine): Pick<ChartView, 'points' | 'until' | 'money'> => ({ points: line.points.map(([t, cents, discount]) => [t, cents, discount, line.name]), until: line.until, money: line.money })

/** The best price first, then each store, and what the app saw itself last. Amounts in different currencies never share a line. */
export function viewsOf({ itad, seen }: PriceHistory): ChartView[] {
  const views: ChartView[] = []
  const add = (lines: PriceLine[], id: string, group: string, source: ChartView['source']): void => {
    if (lines.length > 1) views.push({ id: `${id}:best`, label: 'Best price of all stores', group, source, best: true, ...bestOf(lines), money: lines[0]!.money })
    for (const line of [...lines].sort((a, b) => a.name.localeCompare(b.name))) views.push({ id: line.id, label: line.name, group, source, ...alone(line) })
  }
  const codes = new Map<string, PriceLine[]>()
  for (const line of itad?.lines ?? []) if ('code' in line.money) codes.set(line.money.code, [...(codes.get(line.money.code) ?? []), line])
  const byUse = [...codes].sort(([, a], [, b]) => b.length - a.length)
  for (const [code, lines] of byUse) add(lines, `itad:${code}`, `IsThereAnyDeal, ${nameOfRegion(itad!.market)}${byUse.length > 1 ? `, ${code}` : ''}`, 'itad')
  add(seen.filter(({ id }) => id.startsWith('shop:')), 'seen', 'Seen by this app, in the US', 'seen')
  for (const line of seen.filter(({ id }) => id.startsWith('steam:'))) views.push({ id: line.id, label: `Steam, ${nameOfRegion(line.id.slice(6))}`, group: 'Seen by this app, in your region', source: 'seen', ...alone(line) })
  return views.filter(({ points }) => points.some(([, cents]) => cents !== null))
}

/** Writes an amount like the text that Steam gave, for example "7,39€". */
export function amountIn(money: PriceLine['money']): (cents: number) => string {
  if ('code' in money) {
    const format = new Intl.NumberFormat('en', { style: 'currency', currency: money.code })
    return (cents) => (cents === 0 ? 'Free' : format.format(cents / 100))
  }
  const found = /\d[\d.,\s\u00a0']*\d|\d/.exec(money.like)
  if (!found) return (cents) => (cents / 100).toFixed(2)
  const [number] = found
  const [, mark = '', decimals = ''] = /([.,])(\d{1,2})$/.exec(number) ?? []
  // "1.299" has no decimals but a mark between thousands.
  const thousands = /\d([.,\s\u00a0'])\d{3}(?!\d)/.exec(number)?.[1] ?? (mark === ',' ? '.' : mark === '.' ? ',' : ' ')
  return (cents) => {
    if (cents === 0) return 'Free'
    const [whole = '', rest = ''] = (cents / 100).toFixed(decimals ? 2 : 0).split('.')
    const grouped = whole.replace(/\B(?=(\d{3})+$)/g, thousands)
    return money.like.replace(number, () => grouped + (rest && mark + rest))
  }
}

export interface Reading {
  t: number
  cents: number | null
  discount: number
  shop: string
}

/** The price at a moment. */
export function priceAt(points: BestPoint[], t: number): Reading | undefined {
  const found = points.findLast(([from]) => from <= t)
  return found && { t, cents: found[1], discount: found[2], shop: found[3] }
}

/** The part of a view that shows, from the price it begins with to the last one. */
export function cut({ points, until }: ChartView, range: RangeId): { points: BestPoint[]; from: number; to: number } {
  const first = points[0]?.[0] ?? until
  const from = Math.max(first, until - RANGES.find(({ id }) => id === range)!.days * DAY_MS)
  const before = points.findLast(([t]) => t <= from)
  return { from, to: until, points: [...(before ? [[from, before[1], before[2], before[3]] satisfies BestPoint] : []), ...points.filter(([t]) => t > from)] }
}

export interface Figures {
  /** Missing when no store sells it now. */
  now?: Reading
  lowest?: Reading
  /** Of the last 12 months. */
  yearLowest?: Reading
  /** By how long each price lasted, in the last 12 months. */
  average?: number
  /** How often a discount began in the last 12 months. Only for one store. */
  sales?: number
  /** When the last discount ended. Missing during one. */
  lastSale?: number
}

export function figuresOf(view: ChartView): Figures {
  const { points, until } = view
  const least = (from: BestPoint[]): Reading | undefined => {
    let low: Reading | undefined
    // The latest time that it was this low says most.
    for (const [t, cents, discount, shop] of from) if (cents !== null && (low === undefined || cents <= low.cents!)) low = { t, cents, discount, shop }
    return low
  }
  const year = cut(view, '1y')
  let [sum, length] = [0, 0]
  year.points.forEach(([t, cents], index) => {
    const lasted = (year.points[index + 1]?.[0] ?? until) - t
    if (cents !== null) { sum += cents * lasted; length += lasted }
  })
  const last = priceAt(points, until)
  const starts = points.filter(([t, , discount], index) => discount > 0 && !((points[index - 1]?.[2] ?? 0) > 0) && t > until - 365 * DAY_MS)
  const ended = points.findLast(([, , discount], index) => discount === 0 && (points[index - 1]?.[2] ?? 0) > 0)
  return {
    ...(last && last.cents !== null && { now: last }),
    lowest: least(points),
    yearLowest: least(year.points),
    ...(length > 0 && { average: Math.round(sum / length) }),
    ...(!view.best && { sales: starts.length, ...(ended && !((last?.discount ?? 0) > 0) && { lastSale: ended[0] }) })
  }
}

/** How today compares, in a sentence or two. */
export function verdict({ now, lowest, yearLowest, average }: Figures, text: (cents: number) => string, /** The history is only what the app saw. */ seen = false): string {
  if (!now || now.cents === null) return 'No store has it for sale right now.'
  if (!lowest || !yearLowest) return ''
  const cents = now.cents
  const above = (low: number): string => (low === 0 ? `${text(cents)} more than when it was free` : `${Math.max(1, Math.round((cents / low - 1) * 100))}% above`)
  const first = cents <= lowest.cents! ? `Today’s price is the lowest ${seen ? 'that this app has seen' : 'in this history'}.` : cents <= yearLowest.cents! ? `Today’s price is the lowest of the last 12 months, and ${above(lowest.cents!)}${lowest.cents === 0 ? '' : ' the lowest ever'}.` : `Today’s price is ${above(lowest.cents!)}${lowest.cents === 0 ? '' : ` the lowest${seen ? ' that this app has seen' : ''}, ${text(lowest.cents!)}`}.`
  const off = average ? Math.round((1 - cents / average) * 100) : 0
  return Math.abs(off) < 5 ? first : `${first} It is ${Math.abs(off)}% ${off > 0 ? 'below' : 'above'} the average of the last 12 months.`
}

export const readingText = ({ t, cents, discount, shop }: Reading, text: (cents: number) => string): string =>
  `${formatDate(t)}: ${cents === null ? 'not for sale' : `${text(cents)}${discount > 0 ? `, ${discount}% off` : ''}, ${shop}`}`

/** Three or four round steps from zero to a bit above the highest price. */
export function stepsOf(highest: number): number[] {
  const rough = Math.max(1, highest) / 3
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((one) => one * power).find((one) => one >= rough)!)
  return Array.from({ length: Math.ceil(highest / step) + 1 }, (_, index) => Math.round(index * step))
}

/** For a screen reader, which cannot see the line. */
export function summary(view: ChartView, range: RangeId, text: (cents: number) => string): string {
  const { points, from, to } = cut(view, range)
  const prices = points.flatMap(([, cents]) => cents ?? [])
  const changes = points.length - 1
  return `Price of ${view.best ? 'the cheapest store' : view.label} from ${formatDate(from)} to ${formatDate(to)}. ${prices.length === 0 ? 'It was not for sale.' : `Between ${text(Math.min(...prices))} and ${text(Math.max(...prices))}, with ${changes === 1 ? '1 change' : `${changes} changes`}.`}`
}
