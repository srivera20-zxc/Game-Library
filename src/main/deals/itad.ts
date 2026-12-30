import type { GameNumbers } from '../../shared/deals'
import { addPoint, type PriceHistory, type PriceLine } from '../../shared/price-history'
import { titleKey } from '../../shared/titles'
import type { Result } from '../../shared/types'
import type { SecretFile } from '../auth/secret-file'
import { asArray, asCount, asObject, asText } from '../providers/system'
import { parseLine } from './history'
import { ServiceError, type Services } from './service'

/** https://docs.isthereanydeal.com: with a key of the user's own. Its prices are shown as they come, never converted. */
const API = 'https://api.isthereanydeal.com'
const NAME = 'IsThereAnyDeal'
const HOUR_MS = 60 * 60 * 1000
const FRESH_MS = 12 * HOUR_MS
const UNKNOWN_MS = 7 * 24 * HOUR_MS
const MOST_CHARTS = 40
const MOST_POINTS = 1500
/** Its own default is the last three months. */
const SINCE = '2012-01-01T00:00:00Z'
const REJECTED = 'IsThereAnyDeal does not accept your key any more. Add a new one in the settings of Deals.'

export interface PriceKey {
  key: string
  /** The service turned it down. */
  expired?: true
}
export function parsePriceKey(raw: unknown): PriceKey | undefined {
  const { key, expired } = asObject(raw)
  return isPriceKey(key) ? { key, ...(expired === true && { expired }) } : undefined
}
/** Loose, because the service does not say what its keys look like. */
export const isPriceKey = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(value)

type Chart = NonNullable<PriceHistory['itad']>
/** `chart` is missing for a game that the service does not know. */
export type SavedCharts = Record<string, { at: number; chart?: Chart }>

export function parseCharts(raw: unknown): SavedCharts | undefined {
  if (raw !== asObject(raw)) return undefined
  return Object.fromEntries(Object.entries(asObject(raw)).flatMap(([id, value]): [string, SavedCharts[string]][] => {
    const { at, chart } = asObject(value)
    if (asCount(at) === undefined) return []
    const { lines, market, title } = asObject(chart)
    if (!asText(market) || !asText(title)) return chart === undefined ? [[id, { at: at as number }]] : []
    return [[id, { at: at as number, chart: { at: at as number, market: asText(market)!, title: asText(title)!, lines: asArray(lines).flatMap((line) => parseLine(line) ?? []) } }]]
  }))
}

/** One line for each shop. The service lists changes, the newest first. */
export function readHistory(body: unknown, now: number): PriceLine[] {
  const lines = new Map<string, PriceLine>()
  const entries = asArray(body).flatMap((raw) => {
    const { timestamp, shop, deal } = asObject(raw)
    const { id, name } = asObject(shop)
    const { price, cut } = asObject(deal)
    const { amountInt, currency } = asObject(price)
    const t = Date.parse(asText(timestamp) ?? '')
    if (Number.isNaN(t) || asCount(id) === undefined || !asText(name)) return []
    const isPrice = asCount(amountInt) !== undefined && typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)
    return [{ t, id: String(id), name: asText(name)!.slice(0, 60), currency: isPrice ? (currency as string) : undefined, cents: isPrice ? (amountInt as number) : null, cut: Math.min(100, Math.round(asCount(cut) ?? 0)) }]
  })
  for (const { t, id, name, currency, cents, cut } of entries.sort((a, b) => a.t - b.t)) {
    // A shop that changed its currency for a region is two lines, because the amounts cannot be compared.
    const code = currency ?? [...lines.values()].findLast((line) => line.id.startsWith(`itad:${id}:`))?.id.split(':')[2]
    if (!code) continue
    const key = `itad:${id}:${code}`
    const line = lines.get(key) ?? { id: key, name, money: { code }, points: [], until: now }
    lines.set(key, { ...line, points: addPoint(line.points, [t, cents, cents === null ? 0 : cut], MOST_POINTS) })
    for (const [other, before] of lines) if (other !== key && other.startsWith(`itad:${id}:`)) lines.set(other, { ...before, points: addPoint(before.points, [t, null, 0], MOST_POINTS) })
  }
  return [...lines.values()]
}

export interface PriceSourceOptions {
  services: Pick<Services, 'ask'>
  file: Pick<SecretFile<PriceKey>, 'version' | 'read' | 'save' | 'assertCanEncrypt' | 'delete'>
  cache: { load(): Promise<SavedCharts>; save(charts: SavedCharts): Promise<void> }
  now(): number
  onChange(): void
}

/** The price history of IsThereAnyDeal, with the user's own key. Error text never has the key in it. */
export class PriceSource {
  state: 'none' | 'connected' | 'expired' = 'none'
  private charts?: Promise<SavedCharts>

  constructor(private readonly options: PriceSourceOptions) {}

  async open(): Promise<void> {
    await this.learn()
  }

  private async learn(): Promise<PriceKey | undefined> {
    const saved = await this.options.file.read().catch(() => 'unreadable' as const)
    this.state = saved === undefined ? 'none' : saved === 'unreadable' || saved.expired ? 'expired' : 'connected'
    return saved === 'unreadable' ? undefined : saved
  }

  /** Asks one question with the key first, so that a wrong one is not kept. */
  async setKey(key: string): Promise<Result> {
    const { file } = this.options
    const { version } = file
    try {
      await file.assertCanEncrypt()
      await this.ask(key, '/games/lookup/v1', { appid: '220' })
    } catch (error) {
      if (isRejected(error)) return { ok: false, error: 'IsThereAnyDeal did not accept this key. Check it and try again.' }
      return { ok: false, error: error instanceof Error ? error.message : 'The key could not be checked.' }
    }
    try {
      await file.save({ key }, version)
    } catch (error) {
      await file.delete().catch(() => undefined)
      await this.learn()
      this.options.onChange()
      return { ok: false, error: error instanceof Error ? error.message : 'The key could not be saved.' }
    }
    this.state = 'connected'
    this.options.onChange()
    return { ok: true }
  }

  /** Deletes the key and what came with it. */
  async removeKey(): Promise<Result> {
    try {
      await this.options.file.delete()
    } catch {
      return { ok: false, error: 'The saved key could not be deleted. Close the app and try again.' }
    }
    this.state = 'none'
    this.charts = Promise.resolve({})
    await this.options.cache.save({}).catch(() => undefined)
    this.options.onChange()
    return { ok: true }
  }

  /** undefined without a key, and for a game that the service does not know. Rejects with a ServiceError. */
  async history(game: GameNumbers & { title: string }, market: string): Promise<{ chart?: Chart; old?: string }> {
    const saved = await this.learn()
    if (!saved) {
      if (this.state === 'expired') throw new ServiceError(REJECTED)
      return {}
    }
    if (saved.expired) throw new ServiceError(REJECTED)
    this.charts ??= this.options.cache.load().catch(() => ({}))
    const charts = await this.charts
    const id = `${game.gameId ? `game:${game.gameId}` : `steam:${game.steamAppId}`}|${market}`
    const known = charts[id]
    const age = known ? this.options.now() - known.at : Infinity
    if (known && age >= 0 && age < (known.chart ? FRESH_MS : UNKNOWN_MS)) return { chart: known.chart }
    const { version } = this.options.file
    try {
      const found = await this.find(saved.key, game)
      const chart = found && { title: found.title, market, at: this.options.now(), lines: readHistory(await this.ask(saved.key, '/games/history/v2', { id: found.id, country: market, since: SINCE }), this.options.now()) }
      // The key could be gone by now, and then its answers are too.
      if (this.options.file.version !== version) return {}
      charts[id] = { at: this.options.now(), ...(chart && { chart }) }
      for (const [old] of Object.entries(charts).sort(([, a], [, b]) => b.at - a.at).slice(MOST_CHARTS)) delete charts[old]
      void this.options.cache.save(charts).catch(() => undefined)
      return { chart }
    } catch (error) {
      if (isRejected(error)) {
        if (this.options.file.version === version) {
          this.state = 'expired'
          await this.options.file.save({ ...saved, expired: true }, version).catch(() => undefined)
          this.options.onChange()
        }
        throw new ServiceError(REJECTED)
      }
      if (known?.chart) return { chart: known.chart, old: messageOf(error) }
      throw error instanceof ServiceError ? error : new ServiceError(messageOf(error))
    }
  }

  /** The number of an edition on Steam is the one of the plain game, so the name decides when both are known. */
  private async find(key: string, { steamAppId, title }: GameNumbers & { title: string }): Promise<{ id: string; title: string } | undefined> {
    const look = async (query: Record<string, string>) => {
      const { found, game } = asObject(await this.ask(key, '/games/lookup/v1', query))
      const { id, title } = asObject(game)
      return found === true && typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) && asText(title) ? { id, title: asText(title)!.slice(0, 200) } : undefined
    }
    const byNumber = steamAppId ? await look({ appid: steamAppId }) : undefined
    if (byNumber && titleKey(byNumber.title) === titleKey(title)) return byNumber
    const byName = await look({ title })
    return byName && titleKey(byName.title) === titleKey(title) ? byName : byNumber
  }

  /** The key goes in a header, so that it is in no address, log or cache. */
  private ask(key: string, path: string, query: Record<string, string>): Promise<unknown> {
    return this.options.services.ask(NAME, `${API}${path}?${new URLSearchParams(query)}`, 300, false, { headers: { 'ITAD-API-Key': key } })
  }
}

const isRejected = (error: unknown): boolean => error instanceof ServiceError && (error.status === 401 || error.status === 403)
const messageOf = (error: unknown): string => (error instanceof ServiceError ? error.message : 'IsThereAnyDeal did not answer. Try again later.')
