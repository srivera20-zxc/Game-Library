import type { Rates } from '../../shared/deals'
import { CURRENCIES } from '../../shared/markets'

/** https://www.ecb.europa.eu: free without a key, as long as the bank is named. New on every working day. */
export const RATES_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'

/** The bank says how much one euro is in each currency. undefined when the dollar or the day is missing. */
export function readRates(body: unknown): Rates | undefined {
  if (typeof body !== 'string') return undefined
  const on = /time=['"](\d{4}-\d\d-\d\d)['"]/.exec(body)?.[1]
  const perEuro = new Map([['EUR', 1], ...[...body.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]/g)].map(([, code, rate]): [string, number] => [code!, Number(rate)])])
  const dollar = perEuro.get('USD')
  if (!on || !dollar) return undefined
  return { on, perDollar: Object.fromEntries(CURRENCIES.flatMap((code) => { const rate = perEuro.get(code); return rate ? [[code, rate / dollar]] : [] })) }
}
