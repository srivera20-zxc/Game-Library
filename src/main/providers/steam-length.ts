import type { Game, GameLength } from '../../shared/types'
import { asArray, asCount, asObject, HttpStatusError, realSystem, type System } from './system'

const DAY_MS = 24 * 60 * 60 * 1000
const KNOWN_DAYS = 180
/** Sooner, because a new game may get more reviews. */
const TOO_FEW_DAYS = 60
const AT_ONCE = 10
const PAUSE_MS = 1_700
const LIMITED_PAUSE_MS = 5 * 60 * 1000
const MOST_PAUSES = 3
const TIMEOUT_MS = 20_000
/** The most Steam gives at once. */
const REVIEWS = 100
const FEWEST_REVIEWS = 20
/** 100 of the longest reviews that Steam accepts stay below this. */
const MAX_BYTES = 8 * 1024 * 1024
const MAX_MINUTES = 10_000_000

/** By Steam app id. Without a length, Steam was asked and has too few reviews. */
export type SavedLengths = Record<string, { at: number; length?: GameLength }>

export interface LengthCache {
  load(): Promise<SavedLengths>
  save(lengths: SavedLengths): Promise<void>
}

export function parseSavedLengths(raw: unknown): SavedLengths | undefined {
  if (raw !== asObject(raw)) return undefined
  const ok = Object.values(asObject(raw)).every((value) => {
    const { at, length } = asObject(value)
    if (asCount(at) === undefined) return false
    if (length === undefined) return true
    const [low, middle, high] = [asObject(length).low, asObject(length).middle, asObject(length).high].map(asCount)
    return low !== undefined && middle !== undefined && high !== undefined && low <= middle && middle <= high
  })
  return ok ? (raw as SavedLengths) : undefined
}

/**
 * The middle half of the players, by their playtime when they wrote the review.
 * Later playtime also counts replays and years of coming back, which made games look up to twice as long in a comparison.
 * Refunded copies are left out. Other short playtimes stay: they are rare, and some games really are that short.
 * undefined when the answer is not one that Steam gives, and `length` is missing with too few reviews.
 */
export function readLength(answer: unknown): { length?: GameLength } | undefined {
  const { response } = asObject(answer)
  if (response !== asObject(response)) return undefined
  // Steam leaves the list out for a game without reviews.
  const { reviews = [] } = asObject(response)
  if (!Array.isArray(reviews)) return undefined
  const minutes = asArray(reviews)
    .slice(0, REVIEWS)
    .flatMap((review) => {
      const { author, refunded } = asObject(review)
      const played = asCount(asObject(author).playtime_at_review)
      return played === undefined || played === 0 || played > MAX_MINUTES || refunded === true ? [] : [played]
    })
    .sort((a, b) => a - b)
  if (minutes.length < FEWEST_REVIEWS) return {}
  const at = (share: number): number => {
    const place = (minutes.length - 1) * share
    const [below, above] = [minutes[Math.floor(place)]!, minutes[Math.ceil(place)]!]
    return Math.round(below + (above - below) * (place - Math.floor(place)))
  }
  return { length: { low: at(0.25), middle: at(0.5), high: at(0.75) } }
}

/** Hours of play say nothing about the length of a game that is only for several players. */
const hasLength = (game: Game): boolean => game.modes?.includes('single') === true

const rank = (game: Game): number => (game.installed ? 0 : game.access === 'gamepass' ? 2 : 1)

export interface SteamLengthOptions {
  /** The game's number on Steam, when it is known. Nothing else about the game is sent. */
  appIdOf(game: Game): string | undefined
  /** The user's switch. No request starts while it is off. */
  isOn(): boolean
  system?: System
  /** Keeps answers across restarts. */
  cache?: LengthCache
  /** Called when new answers are ready. */
  onChange?(): void
  now?(): number
}

/**
 * Works out about how long games take from the playtimes in Steam's public reviews.
 * Only the figures leave this file: texts and authors of reviews are dropped at once, and never appear in an error.
 */
export class SteamLength {
  private games: Game[] = []
  private running?: Promise<void>
  private closed = false

  private constructor(
    private readonly options: SteamLengthOptions,
    private readonly saved: SavedLengths
  ) {}

  static async open(options: SteamLengthOptions): Promise<SteamLength> {
    return new SteamLength(options, (await options.cache?.load().catch(() => undefined)) ?? {})
  }

  /** Adds what is known now. */
  fill(games: Game[]): Game[] {
    return games.map((game) => {
      const length = hasLength(game) ? this.saved[this.options.appIdOf(game) ?? '']?.length : undefined
      return length ? { ...game, length } : game
    })
  }

  /** Asks Steam about games without an answer. Resolves when done, but nothing needs to wait for it. */
  lookUp(games: Game[]): Promise<void> {
    this.games = games
    this.running ??= this.run().finally(() => (this.running = undefined))
    return this.running
  }

  /** A request that is under way finishes, but no more follow. */
  close(): void {
    this.closed = true
  }

  private get stopped(): boolean {
    return this.closed || !this.options.isOn()
  }

  private async run(): Promise<void> {
    /** Failures count as tried, so a request that always fails cannot repeat until the next sync. */
    const tried = new Set<string>()
    let pauses = 0
    while (!this.stopped) {
      const appIds = this.unanswered().filter((appId) => !tried.has(appId)).slice(0, AT_ONCE)
      if (appIds.length === 0) return
      let answers = 0
      let limited = false
      for (const appId of appIds) {
        if (this.stopped) break
        try {
          await this.ask(appId)
          answers++
        } catch (error) {
          limited = error instanceof HttpStatusError && (error.status === 429 || error.status === 403)
        }
        if (limited) break
        tried.add(appId)
        if (!this.stopped) await this.system.sleep(PAUSE_MS)
      }
      if (answers > 0) {
        // Failing to save only means asking again after a restart.
        await this.options.cache?.save(this.saved).catch(() => undefined)
        if (!this.closed) this.options.onChange?.()
      }
      if (limited) {
        if (++pauses > MOST_PAUSES) return
        await this.system.sleep(LIMITED_PAUSE_MS)
      } else if (answers === 0) return // Offline, most likely. The next sync tries again.
    }
  }

  /** Installed games first, then the user's own, then the catalogue. */
  private unanswered(): string[] {
    const appIds = this.games
      .filter(hasLength)
      .sort((a, b) => rank(a) - rank(b))
      .flatMap((game) => this.options.appIdOf(game) ?? [])
    return [...new Set(appIds)].filter((appId) => {
      const known = this.saved[appId]
      const age = known ? this.now() - known.at : Infinity
      // A negative age means the clock was set back.
      return /^[1-9]\d{0,9}$/.test(appId) && !(age >= 0 && age < (known?.length ? KNOWN_DAYS : TOO_FEW_DAYS) * DAY_MS)
    })
  }

  private async ask(appId: string): Promise<void> {
    // The latest reviews in every language, whether or not the game was bought on Steam.
    const input = { appid: Number(appId), filter: 1, languages: ['all'], purchase_type: 1, num_per_page: REVIEWS }
    const url = `https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`
    // A redirect could lead to another company.
    const response = await this.system.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) {
      await response.body?.cancel()
      throw new HttpStatusError(response.status)
    }
    const found = readLength(await readJson(response))
    if (!found) throw new Error('Steam gave an answer of another kind.')
    this.saved[appId] = { at: this.now(), length: found.length ?? this.saved[appId]?.length }
  }

  private get system(): System {
    return this.options.system ?? realSystem
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }
}

async function readJson(response: Response): Promise<unknown> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.byteLength
    // Leaving the loop also ends the download.
    if (size > MAX_BYTES) throw new Error('The answer from Steam is too large.')
    parts.push(part)
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'))
  } catch {
    // The original message quotes the answer, which has review texts in it.
    throw new Error('The answer from Steam could not be read.')
  }
}
