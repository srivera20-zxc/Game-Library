import { normalise } from '../../shared/collections'
import { dealMarket, FIRST_QUERY, findWish, isGameNumber, MOST_WISHES, wishId, type Candidate, type Comparison, type DealLink, type DealPage, type DealQuery, type DealsState, type Found, type FoundGame, type FoundGames, type FreeGame, type GameNumbers, type PricedGame, type Shop, type SteamPrice, type Wish, type WishChange, type Wishlist, type WishPrice } from '../../shared/deals'
import { correct, GOOD_FIT, rankTitles, spellOut, tellingWord } from '../../shared/find'
import { KNOWN_TITLES } from '../../shared/known-titles'
import type { PriceHistory } from '../../shared/price-history'
import { plainTitle, titleKey } from '../../shared/titles'
import type { Result, Settings } from '../../shared/types'
import { detailsOf, mapSteamStoreItems, readTagNames, TAG_LIST, type SteamStoreItem } from '../providers/steam'
import { asArray, asObject, chunk } from '../providers/system'
import { dealsOnSteamUrl, dealsUrl, GAMES_AT_ONCE, gamesUrl, groupDeals, PAGE_SIZE, readDeals, readGames, readSearch, readShops, searchUrl, shopNames, SHOPS_URL, type GamePrices, type ShopName } from './cheapshark'
import { GIVEAWAYS_URL, readGiveaways } from './free-games'
import { noPrices, see, seenId, type Look, type SeenPrices } from './history'
import type { PriceSource } from './itad'
import { linkAddress } from './links'
import { RATES_URL, readRates } from './rates'
import { ServiceError, type Answer, type Services } from './service'
import { changePassed, changeWishes, isPassChange } from './wishes'
import type { SavedWishlist } from './wishlist'

const HOUR_MS = 60 * 60 * 1000
/** CheapShark limits how much one PC asks, and wants no copy of its whole list. */
const PAUSE_MS = 700
/** Fewer than this, and the next page comes along. Popular games fill a page with one line for each shop. */
const ENOUGH_GAMES = 24
const MOST_PAGES_AT_ONCE = 3
const LAST_PAGE = 49
const PRICE_HOURS = 1
/** More rows than this help nobody. */
const MOST_ROWS = 30
const STEAM_AT_ONCE = 50
/** Each can have a line for every shop, and an answer has 60. */
const UNKNOWN_AT_ONCE = 10
/** The lists to recommend from, which are the ones of the Deals page. */
const CANDIDATE_LISTS = ['best', 'popular'] as const
const CANDIDATE_PAGES = 3
const CANDIDATE_HOURS = 6
const FIRST_LOOK_MS = 90_000
const LOOK_EVERY_MS = 12 * HOUR_MS

export interface DealsOptions {
  services: Pick<Services, 'get' | 'ask'>
  file: { load(): Promise<SavedWishlist>; save(list: SavedWishlist): Promise<void> }
  /** Where the prices are kept that the app comes across. */
  seenFile?: { load(): Promise<SeenPrices>; save(seen: SeenPrices): Promise<void> }
  source?: Pick<PriceSource, 'open' | 'state' | 'setKey' | 'removeKey' | 'history'>
  settings(): Pick<Settings, 'market' | 'deals'>
  /** Titles from public lists, to put typing errors right. Never the user's own games, because a title from here can go to CheapShark. */
  publicTitles?(): string[]
  /** The account that is signed in to Steam on this PC now. */
  steamId(): Promise<string | undefined>
  /** Opens a page in the user's browser. */
  open(address: string): Promise<void>
  onChange(): void
  now?(): number
}

/** A number can stand for a pack instead of the game, so the name has to fit as well. */
function fits(title: string, item: SteamStoreItem | undefined): 'same' | 'edition' | undefined {
  if (!item?.title) return undefined
  const [ours, theirs] = [titleKey(title), titleKey(item.title)]
  return ours === theirs ? 'same' : ours.startsWith(`${theirs} `) ? 'edition' : undefined
}

/** Finds deals and free games, compares prices, and keeps the wishlist. */
export class Deals {
  private refreshing = 0
  private problem?: string
  /** What to look for in place of a name that found no deals, for the pages that follow. */
  private readonly instead = new Map<string, string>()
  private queue: Promise<unknown> = Promise.resolve()
  private timer?: NodeJS.Timeout
  private rates: Pick<DealsState, 'rates' | 'ratesProblem'> = {}
  /** What the services said lately, so that a game on the page opens at once. By CheapShark's number and by Steam's. */
  private readonly lately = { prices: new Map<string, { at: number; prices: GamePrices }>(), items: new Map<string, { at: number; market: string; item: SteamStoreItem }>() }

  private constructor(
    private readonly options: DealsOptions,
    private list: SavedWishlist,
    private seen: SeenPrices
  ) {}

  static async open(options: DealsOptions): Promise<Deals> {
    const [list, seen] = await Promise.all([options.file.load(), options.seenFile?.load() ?? noPrices(), options.source?.open()])
    return new Deals(options, list, seen)
  }

  /** Looks at the prices of the wishlist twice a day, so that the sidebar can say when one is good. */
  start(): void {
    const look = (): void => {
      void this.refresh(LOOK_EVERY_MS / HOUR_MS)
      this.wait(look, LOOK_EVERY_MS)
    }
    this.wait(look, FIRST_LOOK_MS)
  }

  close(): void {
    clearTimeout(this.timer)
  }

  get wishlist(): Wishlist {
    return { ...this.list, ...(this.refreshing > 0 && { refreshing: true }), ...(this.problem && { problem: this.problem }) }
  }

  get state(): DealsState {
    return { ...this.rates, ...(this.options.source && { priceKey: this.options.source.state }), seenGames: Object.keys(this.seen.games).length }
  }

  /** After another region, all prices on Steam are old. */
  settingsChanged(): void {
    void this.loadRates()
    void this.refresh(LOOK_EVERY_MS / HOUR_MS)
  }

  /** Asks for exchange rates only when the user wants another currency. */
  private async loadRates(): Promise<void> {
    if (!this.options.settings().deals?.currency) return
    const before = this.rates
    this.rates = await this.options.services.get('The European Central Bank', RATES_URL, { hours: 12, as: 'text' }).then(({ body }) => {
      const rates = readRates(body)
      return rates ? { rates } : { ...before, ratesProblem: 'The European Central Bank gave no rates.' }
    }, (error: unknown) => ({ ...before, ratesProblem: messageOf(error) }))
    if (JSON.stringify(before) !== JSON.stringify(this.rates)) this.options.onChange()
  }

  /** With a name that finds nothing, once more with its typing errors put right. */
  findDeals(query: DealQuery): Promise<Found<DealPage>> {
    return this.found(async (noted) => {
      const typed = query.title
      const known = this.instead.get(typed)
      const page = await this.dealPage({ ...query, title: known ?? spellOut(typed) }, noted)
      if (known) return { ...page, instead: known }
      if (!typed || query.page > 0 || page.deals.length > 0 || page.next) return page
      const instead = this.corrected(typed)
      if (!instead) return page
      const second = await this.dealPage({ ...query, title: instead }, noted).catch(() => page)
      if (second.deals.length === 0) return page
      this.instead.set(typed, instead)
      return { ...second, instead }
    })
  }

  private corrected(typed: string): string | undefined {
    const seen = [...this.lately.prices.values()].map(({ prices }) => prices.title)
    return correct(typed, [...KNOWN_TITLES, ...this.list.wishes.map(({ title }) => title), ...(this.options.publicTitles?.() ?? []), ...seen])
  }

  private async dealPage(query: DealQuery, noted: (answer: Answer) => Answer): Promise<DealPage> {
    const shops = await this.shops()
    const deals: ReturnType<typeof readDeals> = []
    let page = query.page
    let more = true
    for (let asked = 0; more && asked < MOST_PAGES_AT_ONCE && groupDeals(deals).length < ENOUGH_GAMES; asked++) {
      const answer = await this.cheapShark(dealsUrl(query, page)).catch((error: unknown) => {
        if (deals.length === 0) throw error
      })
      if (!answer) break
      const { body } = noted(answer)
      const all = readDeals(body, shopNames(shops))
      deals.push(...all.filter(({ offer }) => offer.discount >= query.minDiscount))
      // The biggest discounts come first, so what follows is smaller still.
      const isPast = query.sort === 'discount' && (all.at(-1)?.offer.discount ?? 0) < query.minDiscount
      more = asArray(body).length === PAGE_SIZE && page < LAST_PAGE && !isPast
      page++
    }
    const games = groupDeals(deals)
    const items = await this.onSteam(games, noted)
    void this.lookAhead(games, shopNames(shops))
    return { deals: games.map((deal) => this.dressed(deal, items)), shops, ...(more && { next: page }) }
  }

  /** Good and popular games on sale, with their genres. Nothing about the user is in the questions. */
  findCandidates(): Promise<Found<Candidate[]>> {
    return this.found(async (noted) => {
      const shop = shopNames(await this.shops())
      const deals: ReturnType<typeof readDeals> = []
      let failure: unknown
      for (const sort of CANDIDATE_LISTS) {
        for (let page = 0; page < CANDIDATE_PAGES; page++) {
          const answer = await this.cheapShark(dealsUrl({ ...FIRST_QUERY, sort }, page), CANDIDATE_HOURS).catch((error: unknown) => void (failure = error))
          if (!answer) break
          deals.push(...readDeals(noted(answer).body, shop))
          if (asArray(answer.body).length < PAGE_SIZE) break
        }
      }
      if (deals.length === 0 && failure) throw failure
      // The two lists have the same games in them.
      const games = groupDeals([...new Map(deals.map((deal) => [deal.offer.dealId, deal])).values()]).filter(({ steamAppId }) => steamAppId)
      const [items, tags] = await Promise.all([
        this.steamItems(games.map(({ steamAppId }) => steamAppId!), noted, { include_basic_info: true, include_release: true, include_tag_count: 20 }),
        this.options.services.get('Steam', TAG_LIST, { hours: 5 * 24 }).then(({ body }) => readTagNames(body), () => new Map<number, string>())
      ])
      return games.flatMap((game): Candidate[] => {
        const item = items.get(game.steamAppId!)
        const deal = this.dressed(game, items)
        // Programs and extra content are on sale too.
        return item?.type === 0 && deal.steamAppId ? [{ ...deal, ...detailsOf(item, tags) }] : []
      })
    })
  }

  findFreeGames(): Promise<Found<FreeGame[]>> {
    return this.found(async (noted) => readGiveaways(noted(await this.options.services.get('GamerPower', GIVEAWAYS_URL, { hours: 1 })).body, this.now()))
  }

  /** Up to three questions, each only when the one before found nothing good: as typed, with typing errors put right, and with one word. */
  private async search(typed: string, noted: (answer: Answer) => Answer): Promise<FoundGames> {
    const games = new Map<string, FoundGame>()
    const ask = async (text: string, wanted = typed): Promise<{ list: FoundGame[]; best: number; exact: boolean }> => {
      for (const game of readSearch(noted(await this.cheapShark(searchUrl(text))).body)) games.set(game.gameId, game)
      const ranked = rankTitles(wanted, [...games.values()])
      return { list: ranked.map(({ item }) => item), best: ranked[0]?.fit.score ?? 0, exact: ranked[0]?.fit.exact ?? false }
    }
    const text = plainTitle(spellOut(typed))
    let found = await ask(text)
    const isGood = (): boolean => found.best >= GOOD_FIT && found.exact
    let instead: string | undefined
    const [corrected, word] = [this.corrected(typed), tellingWord(typed)]
    // What is there already is better than an error.
    if (!isGood() && corrected) {
      const better = await ask(corrected, corrected).catch(() => undefined)
      if (better && better.best >= GOOD_FIT && better.exact) [found, instead] = [better, corrected]
    }
    if (!isGood() && word && word !== normalise(text)) found = await ask(word).catch(() => found)
    return { games: found.list.slice(0, MOST_ROWS), ...(instead && { instead }) }
  }

  /** Games with this name or one close to it, the best fit first. */
  findGames(title: string): Promise<Found<FoundGames>> {
    return this.found(async (noted) => {
      const { games, ...rest } = await this.search(title, noted)
      const items = await this.onSteam(games, noted)
      void this.shops().then((shops) => this.lookAhead(games, shopNames(shops)))
      return { ...rest, games: games.map((game) => { const { steam: _, heroUrl: __, ...found } = this.dressed(game, items); return found }) }
    })
  }

  /** Every shop that has the game. */
  compare({ gameId, steamAppId }: GameNumbers): Promise<Found<Comparison>> {
    return this.found(async (heard) => {
      let at = this.now()
      const noted = (answer: Answer): Answer => { at = Math.min(at, answer.at); return heard(answer) }
      const shop = shopNames(await this.shops())
      const id = gameId ?? (steamAppId && (await this.gamesFor([{ steamAppId, title: '' }], shop)).get(steamAppId))
      if (!id) throw new ServiceError('CheapShark has no prices for this game.')
      // Steam is asked at the same time when its number is known.
      const early = steamAppId ? this.itemsOf([steamAppId], noted) : undefined
      const prices = await this.pricesOf(id, shop, noted)
      const known = await early
      const items = prices.steamAppId && !known?.has(prices.steamAppId) ? await this.itemsOf([prices.steamAppId], noted) : (known ?? new Map())
      const game = this.dressed(prices, items)
      this.note([{ game, at, offers: prices.offers, ...(game.steam && { steam: game.steam }) }])
      return game
    })
  }

  /** What the app saw itself is always there. Without a key, nobody is asked. */
  findHistory(game: GameNumbers & { title: string }): Promise<Found<PriceHistory>> {
    return this.found(async () => {
      const seen = this.seen.games[seenId(game)]?.lines ?? (game.steamAppId ? this.seen.games[seenId({ steamAppId: game.steamAppId })]?.lines : undefined) ?? []
      try {
        const { chart, old } = (await this.options.source?.history(game, this.market())) ?? {}
        return { seen, ...(chart && { itad: chart }), ...(old && { problem: old }) }
      } catch (error) {
        return { seen, problem: messageOf(error) }
      }
    })
  }

  async setPriceKey(key: string): Promise<Result> {
    return this.options.source?.setKey(key) ?? { ok: false, error: 'This is not available here.' }
  }

  async removePriceKey(): Promise<Result> {
    return this.options.source?.removeKey() ?? { ok: true }
  }

  async clearSeenPrices(): Promise<Result> {
    return this.saveSeen(noPrices())
  }

  private async saveSeen(seen: SeenPrices): Promise<Result> {
    this.seen = seen
    this.options.onChange()
    return (this.options.seenFile?.save(seen) ?? Promise.resolve()).then((): Result => ({ ok: true }), () => ({ ok: false, error: 'The prices could not be saved.' }))
  }

  /** Keeps what was asked for anyway. */
  private note(looks: (Look & { game: GameNumbers; at: number })[]): void {
    if (this.options.settings().deals?.keepPrices === false || looks.length === 0) return
    const keep = new Set(this.list.wishes.map(seenId))
    void this.saveSeen(looks.reduce((seen, { game, at, ...look }) => see(seen, game, look, at, keep), this.seen))
  }

  private async pricesOf(gameId: string, shop: ShopName, noted: (answer: Answer) => Answer): Promise<GamePrices> {
    const known = this.lately.prices.get(gameId)
    if (known && this.isNew(known.at)) {
      noted({ body: undefined, at: known.at })
      return known.prices
    }
    const prices = readGames(noted(await this.cheapShark(gamesUrl([gameId]))).body, shop).get(gameId)
    if (!prices) throw new ServiceError('CheapShark has no prices for this game.')
    return prices
  }

  private async itemsOf(appIds: string[], noted: (answer: Answer) => Answer): Promise<Map<string, SteamStoreItem>> {
    const known = appIds.flatMap((appId) => { const one = this.lately.items.get(appId); return one && one.market === this.market() && this.isNew(one.at) ? [{ appId, ...one }] : [] })
    if (known.length < appIds.length) return this.steamItems(appIds, noted).catch(() => new Map())
    noted({ body: undefined, at: Math.min(...known.map(({ at }) => at)) })
    return new Map(known.map(({ appId, item }) => [appId, item]))
  }

  /** Gets the prices of every store for the games on the page, many with one request, after everything that the user waits for. */
  private async lookAhead(games: PricedGame[], shop: ShopName): Promise<void> {
    const ids = [...new Set(games.map(({ gameId }) => gameId))].filter((id) => !this.isNew(this.lately.prices.get(id)?.at))
    for (const part of chunk(ids, GAMES_AT_ONCE)) {
      try {
        this.remember(readGames(await this.options.services.ask('CheapShark', gamesUrl(part), PAUSE_MS, true), shop))
      } catch {
        // Then the game is asked for when the user opens it.
        return
      }
    }
  }

  private remember(games: Map<string, GamePrices>): void {
    const { prices, items } = this.lately
    for (const [id, { at }] of prices) if (!this.isNew(at)) prices.delete(id)
    for (const [id, { at }] of items) if (!this.isNew(at)) items.delete(id)
    for (const [id, one] of games) prices.set(id, { at: this.now(), prices: one })
  }

  private isNew(at: number | undefined): boolean {
    const age = at === undefined ? Infinity : this.now() - at
    return age >= 0 && age < PRICE_HOURS * HOUR_MS
  }

  async openLink(link: DealLink): Promise<Result> {
    const address = linkAddress(link)
    if (!address) return { ok: false, error: 'That page cannot be opened.' }
    return this.options.open(address).then((): Result => ({ ok: true }), () => ({ ok: false, error: 'Your browser could not be opened.' }))
  }

  async changeWishlist(change: WishChange): Promise<Result> {
    if (isPassChange(change)) {
      this.list = { ...this.list, passed: changePassed(this.list.passed ?? [], change) }
      return this.keep()
    }
    const changed = changeWishes(this.list.wishes, change, new Date(this.now()))
    if (!changed.ok) return changed
    const isNew = changed.wishes.length > this.list.wishes.length
    const saved = this.keep(changed.wishes)
    if (isNew) void this.refresh(PRICE_HOURS)
    return saved
  }

  /** Asks for prices older than this. Resolves when done, but nothing needs to wait for it. */
  refresh(hours: number): Promise<void> {
    void this.loadRates()
    const run = this.queue.then(() => this.refreshNow(hours * HOUR_MS))
    this.queue = run
    return run
  }

  /** Adds the games on the user's Steam wishlist. Sends the number of the Steam account, and only to Steam. */
  async importFromSteam(): Promise<Result> {
    const steamId = await this.options.steamId()
    if (!steamId) return { ok: false, error: 'Open Steam and sign in, then try again.' }
    try {
      // Not kept on disk, because the address has the account in it.
      const answer = await this.options.services.ask('Steam', `https://api.steampowered.com/IWishlistService/GetWishlist/v1/?${new URLSearchParams({ steamid: steamId })}`)
      const items = asArray(asObject(asObject(answer).response).items).flatMap((raw): { appId: string; place: number; at: number }[] => {
        const { appid, priority, date_added: added } = asObject(raw)
        const appId = String(appid)
        return isGameNumber(appId) ? [{ appId, place: typeof priority === 'number' && priority > 0 ? priority : Infinity, at: typeof added === 'number' && added > 0 && added < 1e11 ? added * 1000 : this.now() }] : []
      })
      if (items.length === 0) return { ok: false, error: 'Steam gave no wishlist. It is empty, or your Steam privacy settings hide it.' }
      const missing = items.filter(({ appId }) => !findWish(this.list.wishes, { steamAppId: appId })).sort((a, b) => a.place - b.place || b.at - a.at)
      if (missing.length === 0) return { ok: true, note: 'Every game on your Steam wishlist is here already.' }
      const room = missing.slice(0, Math.max(0, MOST_WISHES - this.list.wishes.length))
      const details = await this.steamItems(room.map(({ appId }) => appId))
      const wishes = room.flatMap(({ appId, at }): Wish[] => {
        const { title, wideUrl } = details.get(appId) ?? {}
        return title ? [{ id: wishId({ steamAppId: appId }), title, steamAppId: appId, addedAt: new Date(at).toISOString(), ...(wideUrl && { pictureUrl: wideUrl }) }] : []
      })
      if (wishes.length === 0) return { ok: false, error: room.length === 0 ? `Your wishlist is full. It holds ${MOST_WISHES} games.` : 'Steam did not say which games are on your wishlist. Try again later.' }
      const saved = await this.keep([...this.list.wishes, ...wishes])
      void this.refresh(PRICE_HOURS)
      return saved.ok ? { ok: true, note: `${wishes.length === 1 ? '1 game was' : `${wishes.length} games were`} added from your Steam wishlist.` } : saved
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  private async refreshNow(maxAge: number): Promise<void> {
    const isDue = ({ id }: Wish): boolean => {
      const { at, steam } = this.list.prices[id] ?? {}
      const age = at === undefined ? Infinity : this.now() - at
      return !(age >= 0 && age < maxAge) || (steam !== undefined && steam.market !== this.market())
    }
    const due = this.list.wishes.filter(isDue)
    if (due.length === 0) return
    this.refreshing++
    this.problem = undefined
    this.options.onChange()
    // Steam and CheapShark each do their part, so that one can fail alone.
    const looks = new Map<string, Look>(due.map(({ id }) => [id, {}]))
    await Promise.all([this.refreshSteam(due, looks), this.refreshShops(due, looks)].map((part) => part.catch((error: unknown) => void (this.problem = messageOf(error)))))
    this.refreshing--
    this.note(this.list.wishes.flatMap((wish) => { const look = looks.get(wish.id); return look && (look.offers || look.steam) ? [{ ...look, game: wish, at: this.now() }] : [] }))
    await this.keep()
  }

  private async refreshSteam(due: Wish[], looks: Map<string, Look>): Promise<void> {
    const items = await this.steamItems(due.flatMap(({ steamAppId }) => steamAppId ?? []))
    for (const { id, steamAppId } of due) {
      const steam = steamAppId && this.steamPrice(items.get(steamAppId))
      if (steam) this.price(id, { steam })
      if (steam) looks.set(id, { ...looks.get(id), steam })
    }
    this.options.onChange()
  }

  private async refreshShops(due: Wish[], looks: Map<string, Look>): Promise<void> {
    const shop = shopNames(await this.shops())
    const unknown = due.flatMap(({ gameId, steamAppId, title }) => (gameId === undefined && steamAppId ? [{ steamAppId, title }] : []))
    const found = await this.gamesFor(unknown, shop)
    const gameIds = new Map(due.flatMap(({ id, gameId, steamAppId }): [string, string][] => { const known = gameId ?? found.get(steamAppId ?? ''); return known ? [[id, known]] : [] }))
    this.list = { ...this.list, wishes: this.list.wishes.map((wish) => ({ ...wish, ...(wish.gameId === undefined && gameIds.has(wish.id) && { gameId: gameIds.get(wish.id) }) })) }
    for (const part of chunk([...gameIds], GAMES_AT_ONCE)) {
      const games = readGames(await this.options.services.ask('CheapShark', gamesUrl(part.map(([, gameId]) => gameId)), PAUSE_MS, true), shop)
      this.remember(games)
      for (const [id, gameId] of part) {
        const { offers, lowest } = games.get(gameId) ?? {}
        const [best] = offers ?? []
        if (offers) looks.set(id, { ...looks.get(id), offers })
        this.price(id, { at: this.now(), best, lowest: lowest?.cents })
      }
      this.options.onChange()
    }
    // CheapShark does not know these, so there is nothing to ask again soon.
    for (const { id } of due) if (!gameIds.has(id)) this.price(id, { at: this.now() })
  }

  /** CheapShark's numbers for games on Steam. */
  private async gamesFor(games: { steamAppId: string; title: string }[], shop: ShopName): Promise<Map<string, string>> {
    const found = new Map<string, string>()
    for (const part of chunk(games, UNKNOWN_AT_ONCE)) {
      const { body } = await this.cheapShark(dealsOnSteamUrl(part.map(({ steamAppId }) => steamAppId)), 24)
      const deals = readDeals(body, shop)
      for (const { steamAppId, title } of part) {
        const own = deals.filter((deal) => deal.steamAppId === steamAppId)
        // Editions can share the number. The plain game has the shortest name.
        const exact = own.find((deal) => titleKey(deal.title) === titleKey(title)) ?? own.sort((a, b) => a.title.length - b.title.length)[0]
        if (exact) found.set(steamAppId, exact.gameId)
      }
    }
    return found
  }

  private price(id: string, news: Partial<WishPrice>): void {
    if (this.list.wishes.some((wish) => wish.id === id)) this.list = { ...this.list, prices: { ...this.list.prices, [id]: { at: 0, ...this.list.prices[id], ...news } } }
  }

  private async keep(wishes = this.list.wishes): Promise<Result> {
    const ids = new Set(wishes.map(({ id }) => id))
    this.list = { ...this.list, wishes, prices: Object.fromEntries(Object.entries(this.list.prices).filter(([id]) => ids.has(id))) }
    this.options.onChange()
    return this.options.file.save(this.list).then((): Result => ({ ok: true }), () => ({ ok: false, error: 'Your wishlist could not be saved.' }))
  }

  private async shops(): Promise<Shop[]> {
    // Names only, so the prices still show without them.
    return this.options.services.get('CheapShark', SHOPS_URL, { hours: 5 * 24 }).then(({ body }) => readShops(body), () => [])
  }

  private cheapShark(url: string, hours = PRICE_HOURS): Promise<Answer> {
    return this.options.services.get('CheapShark', url, { hours, pauseMs: PAUSE_MS })
  }

  /** `noted`: the answers may come from before, and are kept. The wishlist keeps its prices itself. */
  private async steamItems(appIds: string[], noted?: (answer: Answer) => Answer, more: Record<string, unknown> = {}): Promise<Map<string, SteamStoreItem>> {
    const items = new Map<string, SteamStoreItem>()
    const market = this.market()
    for (const part of chunk([...new Set(appIds)], STEAM_AT_ONCE)) {
      const input = { ids: part.map((id) => ({ appid: Number(id) })), context: { language: 'english', country_code: market }, data_request: { include_assets: true, ...more } }
      const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?${new URLSearchParams({ input_json: JSON.stringify(input) })}`
      const { body, at } = noted ? noted(await this.options.services.get('Steam', url, { hours: PRICE_HOURS })) : { body: await this.options.services.ask('Steam', url), at: this.now() }
      for (const [appId, item] of mapSteamStoreItems(body)) {
        items.set(appId, item)
        this.lately.items.set(appId, { at, market, item })
      }
    }
    return items
  }

  /** Art and the price in the user's region. Without Steam, the shops' own pictures are there. */
  private onSteam(games: PricedGame[], noted: (answer: Answer) => Answer): Promise<Map<string, SteamStoreItem>> {
    return this.steamItems(games.flatMap(({ steamAppId }) => steamAppId ?? []), noted).catch(() => new Map())
  }

  private steamPrice(item: SteamStoreItem | undefined): SteamPrice | undefined {
    return item?.price && { market: this.market(), ...item.price }
  }

  private dressed<G extends PricedGame>(game: G, items: Map<string, SteamStoreItem>): G & { steam?: SteamPrice; heroUrl?: string } {
    const item = game.steamAppId ? items.get(game.steamAppId) : undefined
    const fit = fits(game.title, item)
    if (item && !fit) return { ...game, steamAppId: undefined }
    // The price of the plain game says nothing about a bigger edition.
    const steam = fit === 'same' ? this.steamPrice(item) : undefined
    return { ...game, ...(item?.wideUrl && { pictureUrl: item.wideUrl }), ...(item?.heroUrl && { heroUrl: item.heroUrl }), ...(steam && { steam }) }
  }

  /** `noted` keeps track of how old the oldest answer is. */
  private async found<T>(work: (noted: (answer: Answer) => Answer) => Promise<T>): Promise<Found<T>> {
    void this.loadRates()
    let at = this.now()
    let old: string | undefined
    try {
      const data = await work((answer) => {
        at = Math.min(at, answer.at)
        old ??= answer.old
        return answer
      })
      return { ok: true, data, at, ...(old && { old }) }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  private market(): string {
    return dealMarket(this.options.settings())
  }

  private wait(next: () => void, ms: number): void {
    this.timer = setTimeout(next, ms)
    this.timer.unref?.()
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }
}

const messageOf = (error: unknown): string => (error instanceof ServiceError ? error.message : 'Something went wrong. Try again.')
