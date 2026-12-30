import { expect, it } from 'vitest'
import type { PriceLine } from '../../shared/price-history'
import { amountIn, cut, figuresOf, readingText, stepsOf, summary, verdict, viewsOf } from './price-chart'

const NOW = Date.parse('2026-12-30T12:00:00Z')
const DAY = 86_400_000
const line = (id: string, name: string, points: [number, number | null, number][], money: PriceLine['money'] = { code: 'EUR' }): PriceLine => ({ id, name, money, until: NOW, points: points.map(([days, cents, off]) => [NOW - days * DAY, cents, off]) })
const STEAM = line('itad:61:EUR', 'Steam', [[800, 2000, 0], [500, 400, 80], [490, 2000, 0], [100, 1000, 50], [90, 2000, 0], [5, 1200, 40]])
const GOG = line('itad:35:EUR', 'GOG', [[700, 1800, 0]])

it('offers the best price, each store, and apart from those what the app saw itself', () => {
  const views = viewsOf({ itad: { lines: [STEAM, GOG, line('itad:9:USD', 'Other', [[9, 5, 0]], { code: 'USD' })], market: 'SE', title: 'x', at: NOW }, seen: [line('shop:7', 'GOG', [[3, 900, 0]], { code: 'USD' }), line('steam:SE', 'Steam', [[3, 880, 0]], { like: '8,80€' })] })
  expect(views.map(({ label, source, money }) => [label, source, Object.values(money)[0]])).toEqual([
    ['Best price of all stores', 'itad', 'EUR'], ['GOG', 'itad', 'EUR'], ['Steam', 'itad', 'EUR'], ['Other', 'itad', 'USD'], ['GOG', 'seen', 'USD'], ['Steam, Sweden', 'seen', '8,80€']
  ])
  expect(viewsOf({ seen: [line('shop:7', 'GOG', [[3, null, 0]])] })).toEqual([])
})

const [best, , steam] = viewsOf({ itad: { lines: [STEAM, GOG], market: 'SE', title: 'x', at: NOW }, seen: [] })
const euro = amountIn({ code: 'EUR' })

it('works out the lowest prices, the average and the sales', () => {
  const figures = figuresOf(steam!)
  expect(figures).toMatchObject({ now: { cents: 1200, discount: 40 }, lowest: { cents: 400 }, yearLowest: { cents: 1000 }, sales: 2 })
  expect(figures.average).toBe(Math.round((2000 * 350 + 1000 * 10 + 1200 * 5) / 365))
  expect(figures).not.toHaveProperty('lastSale')
  expect(figuresOf(best!)).not.toHaveProperty('sales')
  expect(verdict(figures, euro)).toBe('Today’s price is 200% above the lowest, €4.00. It is 39% below the average of the last 12 months.')
  expect(verdict(figuresOf(viewsOf({ seen: [line('shop:7', 'GOG', [[3, 900, 0]])] })[0]!), euro)).toBe('Today’s price is the lowest in this history.')
  expect(verdict(figuresOf({ ...steam!, points: [[NOW - DAY, null, 0, '']] }), euro)).toBe('No store has it for sale right now.')
})

it('begins a range with the price of that day', () => {
  const part = cut(steam!, '3m')
  expect(part.points.map(([t, cents]) => [Math.round((NOW - t) / DAY), cents])).toEqual([[91, 1000], [90, 2000], [5, 1200]])
  expect(cut(steam!, 'all').from).toBe(NOW - 800 * DAY)
  expect(summary(steam!, '3m', euro)).toBe('Price of Steam from 30 Sept 2026 to 30 Dec 2026. Between €10.00 and €20.00, with 2 changes.')
  expect(readingText({ t: NOW, cents: 1200, discount: 40, shop: 'Steam' }, euro)).toBe('30 Dec 2026: €12.00, 40% off, Steam')
})

it.each([
  ['7,39€', '1.234,50€'], ['$7.39', '$1,234.50'], ['59,99 kr', '1.234,50 kr'], ['R$ 1.299,00', 'R$ 1.234,50'], ['¥ 1,480', '¥ 1,235'], ['CHF 12.90', 'CHF 1,234.50']
])('writes amounts like %s', (like, text) => expect(amountIn({ like })(123450)).toBe(text))

it('has round steps that reach the highest price', () => {
  expect(stepsOf(2450)).toEqual([0, 1000, 2000, 3000])
  expect(stepsOf(5999)).toEqual([0, 2000, 4000, 6000])
  expect(stepsOf(0).every(Number.isFinite)).toBe(true)
})
