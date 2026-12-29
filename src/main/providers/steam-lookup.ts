import { normalise } from '../../shared/collections'
import type { Game, PlayMode, VrSupport } from '../../shared/types'
import { indieShare, judgeIndie } from './indie'
import { tidyModes } from './modes'
import { isAccountStore } from '../ids'
import { steamGenres } from './genres'
import { fetchSteamTagNames, mapSteamStoreItems, type SteamStoreItem } from './steam'
import { asCount, asObject, fetchJson, HttpStatusError, mapLimit, realSystem, type System } from './system'

const DAY_MS = 24 * 60 * 60 * 1000
const MATCH_DAYS = 60
/** Sooner, because the game may reach Steam later. */
const NO_MATCH_DAYS = 14
const DECLARED_DAYS = 180
const TITLES_AT_ONCE = 30
const DETAILS_AT_ONCE = 20
/** The store allows about 200 detail requests in 5 minutes. */
const DETAILS_PAUSE_MS = 1_700
const LIMITED_PAUSE_MS = 5 * 60 * 1000
const MOST_PAUSES = 3
const REQUEST = { attempts: 2, timeoutMs: 10_000 }
const GAME = 0

/** What Steam knows about a game from another store. Kept as evidence, so that a better rule needs no new download. */
interface SteamMatch {
  appId: string
  modes?: PlayMode[]
  /** Missing in answers saved before 0.4.0, which are asked for again. `unknown`: Steam does not say. */
  vr?: VrSupport | 'unknown'
  /** Missing in answers saved before 0.10.1, which are asked for again. */
  released?: string | 'unknown'
  /** See IndieEvidence. */
  share: number
  companies: string[]
  /** What the game's own store does not give. Only kept for stores like that. */
  details?: Pick<Game, 'coverUrl' | 'heroUrl' | 'description' | 'genres'>
}

/** A missing value means that Steam was asked and does not say. */
export interface SavedLookups {
  /** By game id. */
  matches: Record<string, { at: number; title: string; match?: SteamMatch }>
  /** Whether the developer lists the game as Indie, by Steam app id. */
  declared: Record<string, { at: number; indie?: boolean }>
}

export interface LookupCache {
  load(): Promise<SavedLookups>
  save(lookups: SavedLookups): Promise<void>
}

export function parseSavedLookups(raw: unknown): SavedLookups | undefined {
  const { matches, declared } = asObject(raw)
  if (matches !== asObject(matches) || declared !== asObject(declared)) return undefined
  const matchesOk = Object.values(asObject(matches)).every((value) => {
    const { at, title, match } = asObject(value)
    if (asCount(at) === undefined || typeof title !== 'string') return false
    if (match === undefined) return true
    const { appId, modes, vr, released, share, companies, details } = asObject(match)
    const { genres, ...texts } = asObject(details)
    if (!Object.values(texts).every((text) => typeof text === 'string') || (genres !== undefined && !Array.isArray(genres))) return false
    return typeof appId === 'string' && asCount(share) !== undefined && Array.isArray(companies) && (modes === undefined || Array.isArray(modes)) && (vr === undefined || typeof vr === 'string') && (released === undefined || typeof released === 'string')
  })
  const declaredOk = Object.values(asObject(declared)).every((value) => {
    const { at, indie } = asObject(value)
    return asCount(at) !== undefined && (indie === undefined || typeof indie === 'boolean')
  })
  return matchesOk && declaredOk ? (raw as SavedLookups) : undefined
}

/** What Microsoft adds to a title to name the version for Windows. It says nothing about which game it is. */
const VERSION =
  /[\s:–-]*(?:\((?:pc|windows(?: 10)?|game preview)\)|\b(?:for windows(?: 10)?|windows(?: 10)?(?: edition)?|pc(?: edition)?|(?:digital )?standard edition))\s*$/i

export function plainTitle(title: string): string {
  let plain = title.replace(/[™®©]/g, '').trim()
  while (VERSION.test(plain)) plain = plain.replace(VERSION, '')
  return plain || title
}

const COMPANY_FORMS =
  /\b(?:the|inc|ltd|llc|corp|co|gmbh|ab|kft|pte|limited|company|group|international|team|studios?|games?|gaming|interactive|entertainment|publishing|distribution|software)\b/g

/** Stores spell companies differently, for example "Red Candle Games" and "RedCandleGames". */
function sameCompany(a: string, b: string): boolean {
  const [left, right] = [a, b].map((name) => {
    const plain = normalise(name)
    return (plain.replace(COMPANY_FORMS, '') || plain).replace(/ /g, '')
  }) as [string, string]
  return Math.min(left.length, right.length) >= 3 && (left.startsWith(right) || right.startsWith(left))
}

/** The one Steam game with exactly this title and a company in common. undefined when none or several fit. */
export function matchTitle(game: Pick<Game, 'title' | 'companies'>, found: ReadonlyMap<string, SteamStoreItem>): SteamMatch | undefined {
  const title = normalise(plainTitle(game.title))
  const companies = (game.companies ?? []).flatMap((names) => [names, ...names.split(/[/|,]/)])
  const fits = [...found].filter(
    ([, item]) =>
      item.type === GAME &&
      item.title !== undefined &&
      normalise(item.title) === title &&
      (companies.length === 0 || item.companies?.some((theirs) => companies.some((ours) => sameCompany(ours, theirs))))
  )
  if (!title || fits.length !== 1) return undefined
  const [appId, { modes, vr = 'unknown', released = 'unknown', tags = [], companies: theirs = [] }] = fits[0]!
  return { appId, modes, vr, released, share: indieShare(tags), companies: theirs }
}

/**
 * The Game Pass catalogue is public, and the user agreed to look up their Epic games.
 * GOG, Ubisoft, EA and Battle.net give no cover or genre for a game on this PC, so their titles are looked up too.
 * Titles of Xbox games outside the catalogue never leave this PC.
 */
const mayLookUp = (game: Game): boolean => game.store === 'epic' || isAccountStore(game.store) || (game.store === 'xbox' && game.access === 'gamepass')

export interface SteamLookupOptions {
  system?: System
  /** Keeps answers across restarts. */
  cache?: LookupCache
  /** Called when new answers are ready. */
  onChange?(): void
  now?(): number
}

/**
 * Fills gaps in what the stores say about player modes and indie games from Steam's public store.
 * It works in the background, and answers it already has are kept until it gets newer ones.
 */
export class SteamLookup {
  private games: Game[] = []
  private running?: Promise<void>
  private closed = false
  private tagNames?: Promise<ReadonlyMap<number, string>>

  private constructor(
    private readonly options: SteamLookupOptions,
    private readonly saved: SavedLookups
  ) {}

  static async open(options: SteamLookupOptions = {}): Promise<SteamLookup> {
    const saved = await options.cache?.load().catch(() => undefined)
    return new SteamLookup(options, saved ?? { matches: {}, declared: {} })
  }

  /** Adds what is known now. */
  fill(games: Game[]): Game[] {
    return games.map((game) => {
      if (game.store === 'steam') return game.indie === undefined ? { ...game, indie: judgeIndie({ declared: this.saved.declared[game.storeGameId]?.indie }) } : game
      const match = mayLookUp(game) ? this.saved.matches[game.id]?.match : undefined
      if (!match) return game
      const { appId, modes = [], vr, released, share, companies, details } = match
      return {
        ...game,
        ...(details && { coverUrl: game.coverUrl ?? details.coverUrl, heroUrl: game.heroUrl ?? details.heroUrl, description: game.description ?? details.description, genres: game.genres ?? details.genres }),
        // Only Steam's games are matched, so answers saved by earlier versions say this too.
        kind: game.kind ?? 'game',
        modes: tidyModes([...(game.modes ?? []), ...modes]),
        // The version from another store may lack an optional VR mode.
        vr: game.vr ?? (vr === 'none' || vr === 'only' ? vr : undefined),
        released: released === 'unknown' ? undefined : released,
        indie: judgeIndie({ share, companies: [...companies, ...(game.companies ?? [])], declared: this.saved.declared[appId]?.indie }) ?? game.indie
      }
    })
  }

  /** The game's number on Steam, when it is known. */
  appIdOf(game: Game): string | undefined {
    if (game.store === 'steam') return game.storeGameId
    // The user chose this one.
    if (game.store === 'other') return game.launch?.steamAppId
    return mayLookUp(game) ? this.saved.matches[game.id]?.match?.appId : undefined
  }

  /** Asks Steam about games without an answer. Resolves when done, but nothing needs to wait for it. */
  lookUp(games: Game[]): Promise<void> {
    this.games = games
    this.running ??= this.run().finally(() => (this.running = undefined))
    return this.running
  }

  /** Requests that are under way finish, but no more follow. */
  close(): void {
    this.closed = true
  }

  private async run(): Promise<void> {
    /** Failures count as tried, so a request that always fails cannot repeat until the next sync. */
    const tried = new Set<string>()
    let pauses = 0
    while (!this.closed) {
      // The user's own games come before the catalogue.
      const titles = this.games
        .filter((game) => mayLookUp(game) && !tried.has(game.id) && this.needsMatch(game))
        .sort((a, b) => Number(b.store !== 'xbox') - Number(a.store !== 'xbox'))
        .slice(0, TITLES_AT_ONCE)
      const appIds = titles.length > 0 ? [] : this.undeclared().filter((appId) => !tried.has(appId)).slice(0, DETAILS_AT_ONCE)
      if (titles.length === 0 && appIds.length === 0) return

      let answers = 0
      let limited = false
      const ask = async (key: string, request: () => Promise<void>): Promise<void> => {
        if (limited || this.closed) return
        try {
          await request()
          answers++
          tried.add(key)
        } catch (error) {
          limited = error instanceof HttpStatusError && (error.status === 429 || error.status === 403)
          if (!limited) tried.add(key)
        }
      }
      await mapLimit(titles, 3, (game) => ask(game.id, () => this.findMatch(game)))
      for (const appId of appIds) {
        await ask(appId, () => this.readDeclared(appId))
        if (!this.closed && !limited) await this.system.sleep(DETAILS_PAUSE_MS)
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

  private needsMatch(game: Game): boolean {
    const known = this.saved.matches[game.id]
    if (known?.match && (known.match.vr === undefined || known.match.released === undefined)) return true
    return !known || known.title !== game.title || !this.isFresh(known.at, known.match ? MATCH_DAYS : NO_MATCH_DAYS)
  }

  /** The user's own Steam games come first. */
  private undeclared(): string[] {
    const needs = (appId: string): boolean => {
      const known = this.saved.declared[appId]
      return !known || !this.isFresh(known.at, DECLARED_DAYS)
    }
    const owned = this.games.flatMap((game) => (game.store === 'steam' && game.indie === undefined ? [game.storeGameId] : []))
    const matched = this.games.flatMap((game) => {
      const match = mayLookUp(game) ? this.saved.matches[game.id]?.match : undefined
      return match && game.indie === undefined && judgeIndie({ share: match.share, companies: [...match.companies, ...(game.companies ?? [])] }) === undefined ? [match.appId] : []
    })
    return [...new Set([...owned, ...matched])].filter(needs)
  }

  private async findMatch(game: Game): Promise<void> {
    const poor = isAccountStore(game.store)
    const input = {
      search_term: plainTitle(game.title),
      max_results: 10,
      filters: { type_filters: { include_games: true } },
      context: { language: 'english', country_code: 'US' },
      data_request: { include_basic_info: true, include_release: true, include_tag_count: 20, ...(poor && { include_assets: true }) }
    }
    const url = `https://api.steampowered.com/IStoreQueryService/SearchSuggestions/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`
    const found = mapSteamStoreItems(await fetchJson(this.system, url, REQUEST))
    const match = matchTitle(game, found)
    if (match && poor) match.details = await this.detailsOf(found.get(match.appId)!)
    const known = this.saved.matches[game.id]
    // A game that left Steam is still the same game.
    const kept = known?.title === game.title ? known.match : undefined
    this.saved.matches[game.id] = { at: this.now(), title: game.title, match: match ?? (kept && { ...kept, vr: kept.vr ?? 'unknown', released: kept.released ?? 'unknown' }) }
  }

  private async detailsOf({ coverUrl, heroUrl, description, tags = [] }: SteamStoreItem): Promise<SteamMatch['details']> {
    const names = await (this.tagNames ??= fetchSteamTagNames(this.system))
    if (names.size === 0) this.tagNames = undefined
    const genres = steamGenres(tags, names)
    return { ...(coverUrl && { coverUrl }), ...(heroUrl && { heroUrl }), ...(description && { description }), ...(genres && { genres }) }
  }

  private async readDeclared(appId: string): Promise<void> {
    const url = `https://store.steampowered.com/api/appdetails?filters=genres&cc=US&l=english&appids=${appId}`
    const { success, data } = asObject(asObject(await fetchJson(this.system, url, { ...REQUEST, attempts: 1 }))[appId])
    this.saved.declared[appId] = { at: this.now(), indie: readIndieGenre(success, data) ?? this.saved.declared[appId]?.indie }
  }

  private isFresh(at: number, days: number): boolean {
    const age = this.now() - at
    // A negative age means the clock was set back.
    return age >= 0 && age < days * DAY_MS
  }

  private get system(): System {
    return this.options.system ?? realSystem
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }
}

/** undefined when the developer gave no genres at all. */
function readIndieGenre(success: unknown, data: unknown): boolean | undefined {
  const { genres } = asObject(data)
  if (success !== true || !Array.isArray(genres) || genres.length === 0) return undefined
  // 23 is Indie in every language.
  return genres.some((genre) => String(asObject(genre).id) === '23')
}
