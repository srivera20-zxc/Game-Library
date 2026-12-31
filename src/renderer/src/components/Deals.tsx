import { useMemo, useRef, useState, type ReactNode } from 'react'
import { DEAL_SORTS, dealMarket, DISCOUNTS, findWish, TOP_PRICES, type DealLink, type DealSort, type FreeGame, type PricedGame } from '../../../shared/deals'
import { searchTitles } from '../../../shared/find'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { nameOfRegion, dealsShown, goodWishes, haveGames, moneyOf, type DealFilters, type Money } from '../deals'
import { formatReleased, formatSince, gameCount } from '../format'
import { useDeals, useFound, useSettled } from '../useFound'
import type { Run } from '../useLibrary'
import { DealSettings } from './DealSettings'
import { DealCard, FoundRow, FreeCard, type CardActions } from './DealCards'
import { Icon, type IconName } from './Icon'
import type { PriceSubject } from './Prices'
import { Recommended } from './Recommended'
import { State } from './States'
import { Wishes } from './Wishes'

type Tab = 'deals' | 'foryou' | 'free' | 'compare' | 'wishlist' | 'settings'
const TABS: { id: Tab; label: string; icon: IconName; /** Missing where there is nothing to look for. */ search?: string }[] = [
  { id: 'deals', label: 'Deals', icon: 'tag', search: 'Search deals' },
  { id: 'foryou', label: 'For you', icon: 'star' },
  { id: 'free', label: 'Free games', icon: 'gift', search: 'Search free games' },
  { id: 'compare', label: 'Compare prices', icon: 'search', search: 'Search any game' },
  { id: 'wishlist', label: 'Wishlist', icon: 'heart', search: 'Search your wishlist' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
]
/** A long list helps nobody. A search finds the rest. */
const MOST_CARDS = 240

type Api = Pick<LibraryApi, 'updateSettings' | 'findCandidates' | 'findDeals' | 'findFreeGames' | 'findPrices' | 'openDealLink' | 'changeWishlist' | 'refreshWishlist' | 'importSteamWishlist'>

/** What the cards need. Also for the prices that open from the details of a game. */
export function useCardActions(api: Pick<LibraryApi, 'openDealLink' | 'changeWishlist'>, snapshot: LibrarySnapshot, run: Run): Omit<CardActions, 'onPrices'> {
  const { games, userData, settings } = snapshot
  const have = useMemo(() => haveGames({ games, userData, settings }), [games, userData, settings])
  const wishes = snapshot.wishlist?.wishes ?? []
  const currency = settings.deals?.currency
  const rates = snapshot.deals?.rates
  const money = useMemo(() => moneyOf(currency, rates), [currency, rates?.on])
  return {
    money,
    steamApp: snapshot.statuses.find(({ store }) => store === 'steam')?.launcherInstalled === true,
    region: nameOfRegion(dealMarket(snapshot.settings)),
    have,
    wishes,
    onOpen: (link: DealLink) => void run('openDeal', () => api.openDealLink(link)),
    onWish: ({ gameId, title, steamAppId, pictureUrl }: PricedGame) => {
      const wish = findWish(wishes, { gameId, steamAppId })
      const add = { gameId, title, ...(steamAppId && { steamAppId }), ...(pictureUrl && { pictureUrl }) }
      void run(`wish:${gameId}`, () => api.changeWishlist(wish ? { remove: wish.id } : { add }), `${title} was ${wish ? 'removed from' : 'added to'} your wishlist.`)
    }
  }
}

interface Props {
  api: Api
  snapshot: LibrarySnapshot
  now: number
  pending: ReadonlySet<string>
  run: Run
  actions: Omit<CardActions, 'onPrices'>
  filters: DealFilters
  onFilters: (filters: DealFilters) => void
  onPrices: (subject: PriceSubject) => void
}

export function Deals({ api, snapshot, now, pending, run, filters, onFilters, onPrices, ...props }: Props) {
  const [tab, setTab] = useState<Tab>('deals')
  const [text, setText] = useState('')
  const box = useRef<HTMLInputElement>(null)
  const page = useRef<HTMLElement>(null)
  const settled = useSettled(text.trim())
  const search = text.trim() === '' ? '' : settled
  const list = snapshot.wishlist ?? { wishes: [], prices: {} }
  const market = dealMarket(snapshot.settings)
  const good = goodWishes(list, market)
  const actions: CardActions = { ...props.actions, onPrices }
  /** Only a search that makes sense in both places goes along. */
  const show = (next: Tab, keep = false) => {
    setTab(next)
    page.current?.scrollTo(0, 0)
    if (!keep) setText('')
    if (next === 'compare' && !keep) requestAnimationFrame(() => box.current?.focus())
  }
  const searchIn = TABS.find(({ id }) => id === tab)!.search
  const ratesProblem = snapshot.settings.deals?.currency && !snapshot.deals?.rates && snapshot.deals?.ratesProblem
  const link = (to: 'cheapshark' | 'gamerpower', label: string) => <button type="button" className="link" onClick={() => actions.onOpen({ to })}>{label}</button>

  return (
    <main ref={page} className="settings deals">
      <div className="deals-head">
        <div className="settings-head">
          <h1>Deals and prices</h1>
          {searchIn && <div className="search">
            <Icon name="search" />
            <input ref={box} type="text" className="settings-search" aria-label={searchIn} placeholder={searchIn} maxLength={100} spellCheck={false} value={text} onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Escape' && text) { event.preventDefault(); setText('') } }} />
            {text && <button type="button" className="icon-button" aria-label="Clear search" title="Clear" onClick={() => { setText(''); box.current?.focus() }}><Icon name="close" /></button>}
          </div>}
        </div>
        <div className="deal-tabs" role="group" aria-label="What to show">
          {TABS.map(({ id, label, icon }) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => id !== tab && show(id)}>
              <Icon name={icon} />{label}
              {id === 'wishlist' && good > 0 && <span className="count-badge" aria-label={`${good} with a good price`}>{good}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="deals-body">
        {ratesProblem && <p className="old" role="status">{ratesProblem} Prices stay in US dollars until then.</p>}
        {tab === 'deals' && <DealList api={api} search={search} now={now} filters={filters} onFilters={onFilters} actions={actions} onCompare={() => show('compare', true)} source={link('cheapshark', 'Prices from CheapShark')} />}
        {tab === 'foryou' && (
          <Recommended {...{ api, snapshot, now, run, actions }} waiting={<Waiting label="Looking for games that you might like" />} failed={(why, retry) => <Failed title="There are no recommendations right now" why={why} onRetry={retry} />}
            head={({ at, old }) => <><p className="currency"><Currency money={actions.money} /> Prices on Steam are for {actions.region}.</p>{old && <Old why={old} at={at} now={now} />}</>} source={link('cheapshark', 'Prices from CheapShark')} />
        )}
        {tab === 'free' && <FreeList api={api} search={text} now={now} actions={actions} source={link('gamerpower', 'Free games from GamerPower.com')} />}
        {tab === 'compare' && <SearchList api={api} search={search} actions={actions} source={link('cheapshark', 'Prices from CheapShark')} />}
        {tab === 'wishlist' && <Wishes list={list} market={market} search={text} now={now} pending={pending} api={api} run={run} actions={actions} onPrices={onPrices} />}
        {tab === 'settings' && <DealSettings {...{ api, snapshot, pending, run, actions }} />}
      </div>
    </main>
  )
}

const Instead = ({ typed, instead }: { typed: string; instead: string }) => <p role="status">Nothing is called “{typed}”. These are the results for <strong>{instead}</strong>.</p>

/** Says what the amounts are. */
const Currency = ({ money }: { money: Money }) => <>{money.on ? `Prices with ≈ are worked out from US dollars with the rate of ${formatReleased(money.on)}. The store asks its own price.` : 'Prices are in US dollars.'}</>

const Waiting = ({ label, rows = false }: { label: string; rows?: boolean }) => (
  <ul className={rows ? 'deal-rows' : 'deal-grid'} role="status" aria-label={label}>
    {Array.from({ length: rows ? 6 : 12 }, (_, i) => <li key={i} className={rows ? 'deal-row' : 'deal'}><span className="art waiting" /><span className="line waiting" /><span className="line short waiting" /></li>)}
  </ul>
)

const Old = ({ why, at, now }: { why: string; at: number; now: number }) => <p className="old" role="status">{why} This is from {formatSince(new Date(at).toISOString(), now).toLowerCase()}.</p>

const Failed = ({ title, why, onRetry }: { title: string; why: string; onRetry: () => void }) => (
  <State alert title={title} text={why}><button type="button" className="button primary" onClick={onRetry}>Try again</button></State>
)

function DealList({ api, search, now, filters, onFilters, actions, onCompare, source }: { api: Api; search: string; now: number; filters: DealFilters; onFilters: (filters: DealFilters) => void; actions: CardActions; onCompare: () => void; source: ReactNode }) {
  const { showOwned, ...choice } = filters
  const { deals, shops, at, old, error, loading, instead, more, retry } = useDeals(api, { title: search, ...choice })
  const shown = dealsShown(deals, actions.have, showOwned).slice(0, MOST_CARDS)
  const hidden = dealsShown(deals, actions.have, true).length - shown.length
  const change = (patch: Partial<DealFilters>) => onFilters({ ...filters, ...patch })
  const isPlain = !search && !choice.shopId && choice.minDiscount === 0 && choice.topPrice === 0
  return (
    <>
      <div className="deal-bar">
        <select aria-label="Store" data-chosen={choice.shopId !== undefined} value={choice.shopId ?? ''} onChange={({ target }) => { const { shopId: _, ...rest } = filters; onFilters({ ...rest, ...(target.value && { shopId: target.value }) }) }}>
          <option value="">Every store</option>
          {shops.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          {choice.shopId && !shops.some(({ id }) => id === choice.shopId) && <option value={choice.shopId}>Chosen store</option>}
        </select>
        <select aria-label="Lowest discount" data-chosen={choice.minDiscount > 0} value={choice.minDiscount} onChange={({ target }) => change({ minDiscount: Number(target.value) as DealFilters['minDiscount'] })}>
          {DISCOUNTS.map((one) => <option key={one} value={one}>{one === 0 ? 'Any discount' : `${one}% off or more`}</option>)}
        </select>
        <select aria-label="Highest price" data-chosen={choice.topPrice > 0} value={choice.topPrice} onChange={({ target }) => change({ topPrice: Number(target.value) as DealFilters['topPrice'] })}>
          {TOP_PRICES.map((one) => <option key={one} value={one}>{one === 0 ? 'Any price' : `Up to $${one}${actions.money.asked(one * 100) ? ` (${actions.money.text(one * 100)})` : ''}`}</option>)}
        </select>
        <select aria-label="Sort by" value={choice.sort} onChange={({ target }) => change({ sort: target.value as DealSort })}>
          {Object.entries(DEAL_SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <label className="deal-switch">Hide games I have<input type="checkbox" role="switch" checked={!showOwned} onChange={({ target }) => change({ showOwned: !target.checked })} /></label>
      </div>
      {instead && shown.length > 0 && <Instead typed={search} instead={instead} />}
      {shown.length > 0 && <p className="currency"><Currency money={actions.money} /> Prices on Steam are for {actions.region}.</p>}
      {old && at !== undefined && <Old why={old} at={at} now={now} />}
      {shown.length > 0 && <ul className="deal-grid" aria-label="Deals">{shown.map((deal, index) => <DealCard key={deal.gameId} deal={deal} first={index === 0 && isPlain && deal.heroUrl !== undefined} actions={actions} />)}</ul>}
      {loading && shown.length === 0 && <Waiting label="Loading deals" />}
      {error && (shown.length === 0 ? <Failed title="Deals could not be loaded" why={error} onRetry={retry} /> : <p className="old" role="alert">{error} <button type="button" className="link" onClick={retry}>Try again</button></p>)}
      {!loading && !error && shown.length === 0 && (
        <State title="No deals found" text={hidden > 0 ? `You have ${hidden === 1 ? 'the only game' : `all ${gameCount(hidden)}`} that would show here.` : search ? `No store has “${search}” on sale with these filters.` : 'No deals fit these filters.'}>
          {hidden > 0 && <button type="button" className="button" onClick={() => change({ showOwned: true })}>Show games I have</button>}
          {search && <button type="button" className="button" onClick={onCompare}>Compare normal prices</button>}
          {more && <button type="button" className="button" onClick={more}>Look further</button>}
        </State>
      )}
      {shown.length > 0 && (
        <div className="deal-end">
          {more && !error && shown.length < MOST_CARDS && <button type="button" className="button" disabled={loading} onClick={more}>{loading ? 'Loading' : 'Show more'}</button>}
          {hidden > 0 && shown.length < MOST_CARDS && <p>{gameCount(hidden)} hidden, because you have {hidden === 1 ? 'it' : 'them'}.</p>}
          <p>{source}</p>
        </div>
      )}
    </>
  )
}

function FreeList({ api, search, now, actions, source }: { api: Api; search: string; now: number; actions: CardActions; source: ReactNode }) {
  const { found, retry } = useFound<FreeGame[]>('free', () => api.findFreeGames())
  if (!found) return <Waiting label="Loading free games" />
  if (!found.ok) return <Failed title="Free games could not be loaded" why={found.error} onRetry={retry} />
  const wanted = search.trim()
  const games = searchTitles(wanted, found.data)
  const group = (title: string, all: FreeGame[]) => all.length > 0 && (
    <section>
      <h2>{title}</h2>
      <ul className="deal-grid">{all.map((game) => <FreeCard key={game.page} game={game} now={now} actions={actions} />)}</ul>
    </section>
  )
  return (
    <>
      {found.old && <Old why={found.old} at={found.at} now={now} />}
      {games.length === 0 && <State title={wanted ? 'No free game has this name' : 'Nothing is free right now'} text={wanted ? undefined : 'Epic has a new free game most Thursdays.'} />}
      {group('Free to keep from the big stores', games.filter(({ big }) => big))}
      {group('From smaller stores', games.filter(({ big }) => !big))}
      <div className="deal-end"><p>Get it opens the giveaway in your browser. You claim the game there, with your own account. {source}</p></div>
    </>
  )
}

function SearchList({ api, search, actions, source }: { api: Api; search: string; actions: CardActions; source: ReactNode }) {
  const { found, retry } = useFound(search || undefined, () => api.findPrices(search))
  if (!search) return <State title="What does it cost?" text="Search for any PC game to see what each store asks, and the lowest price it ever had." />
  if (!found) return <Waiting label="Searching" rows />
  if (!found.ok) return <Failed title="The search did not work" why={found.error} onRetry={retry} />
  const { games, instead } = found.data
  if (games.length === 0) return <State title="No game found" text={`No store on PC sells a game with a name like “${search}”.`} />
  return (
    <>
      {instead && <Instead typed={search} instead={instead} />}
      <ul className="deal-rows">{games.map((game) => <FoundRow key={game.gameId} game={game} actions={actions} />)}</ul>
      <div className="deal-end"><p><Currency money={actions.money} /> Select a game to see every store. {source}</p></div>
    </>
  )
}
