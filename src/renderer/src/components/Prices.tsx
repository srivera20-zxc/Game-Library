import { useState } from 'react'
import { type Comparison, type Deal, type DealLink, type GameNumbers, type Offer } from '../../../shared/deals'
import { titleKey } from '../../../shared/titles'
import type { Game, LibraryApi } from '../../../shared/types'
import { byRealPrice, isSteam, nameOfRegion, opens, priceOf, usd, type ShownPrice } from '../deals'
import { formatDate, formatReleased } from '../format'
import { useFound } from '../useFound'
import { Art, Discount, FoundRow, HaveMark, Price, WishButton, type CardActions } from './DealCards'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { State } from './States'

/** Without a number, the game is looked for by its title. The rest is what the page knows already, to show until the stores answer. */
export type PriceSubject = { title: string } & GameNumbers & Partial<Pick<Deal, 'pictureUrl' | 'heroUrl' | 'offer' | 'steam'>>

/** The way to a game through Game Pass. */
export interface GamePass {
  find: (title: string) => Game | undefined
  /** The user says that they have it. */
  has: boolean
  onHave: () => void
  onGet: (game: Game) => void
}

interface Props {
  subject: PriceSubject
  api: Pick<LibraryApi, 'comparePrices' | 'findPrices'>
  actions: Omit<CardActions, 'onPrices'>
  gamePass: GamePass
  onClose: () => void
}

/** What every store asks for one game. */
export function Prices({ subject, api, actions, gamePass, onClose }: Props) {
  const [chosen, setChosen] = useState<PriceSubject | undefined>(subject.gameId || subject.steamAppId ? subject : undefined)
  const search = useFound(chosen ? undefined : subject.title, () => api.findPrices(subject.title.slice(0, 120)))
  const found = search.found?.ok ? search.found.data.games : undefined
  // Only the game itself. With another name, the user chooses.
  const game: PriceSubject | undefined = chosen ?? found?.find(({ title }) => titleKey(title) === titleKey(subject.title))
  const { gameId, steamAppId } = game ?? {}
  const { found: prices, retry } = useFound(game && `${gameId ?? steamAppId}`, () => api.comparePrices({ ...(gameId && { gameId }), ...(steamAppId && { steamAppId }) }))

  const failed = prices ?? search.found
  const early: Comparison | undefined = game && { gameId: gameId ?? '', title: game.title, offers: game.offer ? [game.offer] : [], ...(steamAppId && { steamAppId }), ...(game.pictureUrl && { pictureUrl: game.pictureUrl }), ...(game.heroUrl && { heroUrl: game.heroUrl }), ...(game.steam && { steam: game.steam }) }
  return (
    <Dialog title={game?.title ?? subject.title} confirm="Close" wide readOnly plain onConfirm={onClose} onClose={onClose}>
      <div className="prices" aria-busy={!prices && !found}>
        {failed && !failed.ok ? (
          <State alert title="No prices right now" text={failed.error}><button type="button" className="button" onClick={prices ? retry : search.retry}>Try again</button></State>
        ) : prices?.ok ? (
          <Offers game={prices.data} old={prices.old} actions={actions} gamePass={gamePass} />
        ) : !game && found ? (
          found.length === 0 ? <State title="No store found" text="CheapShark knows no store on PC that sells this game." /> : (
            <>
              <p>No store uses exactly this name. Which one do you mean?</p>
              <ul className="deal-rows">{found.slice(0, 12).map((one) => <FoundRow key={one.gameId} game={one} actions={{ ...actions, onPrices: setChosen }} />)}</ul>
            </>
          )
        ) : early ? <Offers game={early} waiting actions={actions} gamePass={gamePass} /> : <PricesLoading />}
      </div>
    </Dialog>
  )
}

const PricesLoading = () => (
  <div role="status" aria-label="Loading prices">
    <span className="art waiting" />
    <ul className="offers">{Array.from({ length: 4 }, (_, i) => <li key={i} className="waiting" />)}</ul>
  </div>
)

function Offers({ game, old, waiting = false, actions, gamePass }: { game: Comparison; old?: string; /** More stores may follow. */ waiting?: boolean; actions: Props['actions']; gamePass: GamePass }) {
  const { steam, lowest, steamAppId } = game
  const offers = byRealPrice(game.offers, steam)
  const region = steam && nameOfRegion(steam.market)
  const best = offers[0]
  const { money } = actions
  /** What was worked out never stands alone. */
  const asked = (cents: number) => money.asked(cents) && `${money.asked(cents)} · `
  const pass = gamePass.find(game.title)
  // The link that says it is gone then, and the focus goes on to Install.
  const [said, setSaid] = useState(false)
  const have = actions.have(game)
  const isLowest = best && lowest && best.cents <= lowest.cents
  const row = (key: string, name: string, price: ShownPrice, { link, where }: { link: DealLink; where: string }, note?: string) => (
    <li key={key}>
      <span className="offer-shop">{name}{note && <small>{note}</small>}</span>
      <Discount percent={price.discount} />
      <Price price={price} />
      <button type="button" className={`button ${key === best?.dealId && !(pass && gamePass.has) ? 'primary' : ''}`} aria-label={`${where}: ${game.title}`} title={where} onClick={() => actions.onOpen(link)}>Open<Icon name="open" /></button>
    </li>
  )
  const offerRow = (offer: Offer) => row(offer.dealId, offer.shop.name, priceOf(offer, steam, money), opens(offer, steamAppId, actions.steamApp), steam && isSteam(offer) ? `In ${region}${steam.market === 'US' ? '' : `. ${usd(offer.cents)} in the US`}` : money.asked(offer.cents) && `${money.asked(offer.cents)} in the US`)
  return (
    <>
      <Art game={game} big={game.heroUrl} whole={!steamAppId}>{have === 'owned' && <HaveMark have={have} />}</Art>
      <div className="prices-top">
        <dl>
          <div><dt>Best now</dt><dd>{best ? priceOf(best, steam, money).now : waiting ? <span className="muted">Looking</span> : 'Not for sale'}{best && <small>{!(steam && isSteam(best)) && asked(best.cents)}{best.shop.name}</small>}</dd></div>
          {lowest && <div><dt>Lowest ever, in the US</dt><dd>{isLowest ? <span className="good">This is it</span> : money.text(lowest.cents)}<small>{isLowest ? usd(lowest.cents) : <>{asked(lowest.cents)}{formatDate(lowest.on)}</>}</small></dd></div>}
          {steam && <div><dt>Steam, {region}</dt><dd>{steam.text}{steam.discount > 0 && <small>{steam.discount}% off</small>}</dd></div>}
        </dl>
        <WishButton game={game} wishes={actions.wishes} onWish={actions.onWish} />
      </div>
      {old && <p className="old" role="status">{old} These are the last known prices.</p>}
      {offers.length === 0 && !waiting && <p>No store has it for sale right now.</p>}
      <ul className="offers" aria-busy={waiting}>
        {pass && (
          <li className="offer-pass">
            <span className="offer-shop">Game Pass<small>{gamePass.has ? 'Included in your subscription.' : <>Included with PC Game Pass. <button type="button" className="link" onClick={() => { setSaid(true); gamePass.onHave() }}>I have Game Pass</button></>}</small></span>
            {gamePass.has && <span className="discount">Free</span>}
            <span />
            {gamePass.has || pass.installed
              ? <button key="get" type="button" autoFocus={said} className={`button ${gamePass.has ? 'primary' : ''}`} onClick={() => gamePass.onGet(pass)}><Icon name={pass.installed ? 'play' : 'installed'} />{pass.installed ? 'Play' : 'Install'}</button>
              : <button key="join" type="button" className="button" onClick={() => actions.onOpen({ to: 'gamepass' })}>Get Game Pass<Icon name="open" /></button>}
          </li>
        )}
        {offers.map(offerRow)}
        {steam && steamAppId && !offers.some(isSteam) && row('steam', 'Steam', { now: steam.text, discount: steam.discount, ...(steam.wasText && { was: steam.wasText }) }, { link: { to: 'steam', appId: steamAppId }, where: actions.steamApp ? 'Open in Steam' : 'Open Steam in your browser' }, `In ${region}`)}
        {waiting && Array.from({ length: 3 }, (_, i) => <li key={`waiting${i}`} className="waiting" aria-hidden="true" />)}
      </ul>
      <div className="prices-more">
        <button type="button" className="button" title="Opens in your browser, with the prices of every store over the years" onClick={() => actions.onOpen({ to: 'history', title: game.title, ...(steamAppId && { appId: steamAppId }) })}>Price history on IsThereAnyDeal<Icon name="open" /></button>
        {best && <button type="button" className="link quiet" title="The page of this game on CheapShark, in your browser" onClick={() => actions.onOpen({ to: 'game', id: best.dealId })}>This game on CheapShark</button>}
      </div>
      <p className="source">{money.on ? <>≈ is worked out from US dollars with the rate of {formatReleased(money.on)} from the <button type="button" className="link" onClick={() => actions.onOpen({ to: 'rates' })}>European Central Bank</button>. </> : 'In US dollars, except the price on Steam. '}Your store can ask another price in your country. <button type="button" className="link" onClick={() => actions.onOpen({ to: 'cheapshark' })}>Prices from CheapShark</button></p>
    </>
  )
}
