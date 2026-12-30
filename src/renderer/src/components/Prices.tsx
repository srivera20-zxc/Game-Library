import { useState } from 'react'
import type { Comparison, GameNumbers, Offer } from '../../../shared/deals'
import { titleKey } from '../../../shared/titles'
import type { LibraryApi } from '../../../shared/types'
import { isSteam, lowestText, priceOf, usd, type ShownPrice } from '../deals'
import { useFound } from '../useFound'
import { Art, Discount, FoundRow, HaveMark, Price, WishButton, type CardActions } from './DealCards'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { State } from './States'

/** Without a number, the game is looked for by its title. */
export type PriceSubject = { title: string } & GameNumbers

interface Props {
  subject: PriceSubject
  api: Pick<LibraryApi, 'comparePrices' | 'findPrices'>
  actions: Omit<CardActions, 'onPrices'>
  onClose: () => void
}

/** What every store asks for one game. */
export function Prices({ subject, api, actions, onClose }: Props) {
  const [chosen, setChosen] = useState<PriceSubject | undefined>(subject.gameId || subject.steamAppId ? subject : undefined)
  const search = useFound(chosen ? undefined : subject.title, () => api.findPrices(subject.title.slice(0, 120)))
  const found = search.found?.ok ? search.found.data : undefined
  // Only the game itself. With another name, the user chooses.
  const game = chosen ?? found?.find(({ title }) => titleKey(title) === titleKey(subject.title))
  const { gameId, steamAppId } = game ?? {}
  const { found: prices, retry } = useFound(game && `${gameId ?? steamAppId}`, () => api.comparePrices({ ...(gameId ? { gameId } : { steamAppId }) }))

  const failed = prices ?? search.found
  return (
    <Dialog title={game?.title ?? subject.title} confirm="Close" wide readOnly plain onConfirm={onClose} onClose={onClose}>
      <div className="prices" aria-busy={!prices && !found}>
        {failed && !failed.ok ? (
          <State alert title="No prices right now" text={failed.error}><button type="button" className="button" onClick={prices ? retry : search.retry}>Try again</button></State>
        ) : prices?.ok ? (
          <Offers game={prices.data} old={prices.old} actions={actions} />
        ) : !game && found ? (
          found.length === 0 ? <State title="No store found" text="CheapShark knows no store on PC that sells this game." /> : (
            <>
              <p>No store uses exactly this name. Which one do you mean?</p>
              <ul className="deal-rows">{found.slice(0, 12).map((one) => <FoundRow key={one.gameId} game={one} actions={{ ...actions, onPrices: setChosen }} />)}</ul>
            </>
          )
        ) : <PricesLoading />}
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

function Offers({ game, old, actions }: { game: Comparison; old?: string; actions: Props['actions'] }) {
  const { offers, steam, lowest, steamAppId } = game
  const best = offers[0]
  const isLowest = best && lowest && best.cents <= lowest.cents
  const row = (key: string, name: string, price: ShownPrice, open: () => void, note?: string) => (
    <li key={key}>
      <span className="offer-shop">{name}{note && <small>{note}</small>}</span>
      <Discount percent={price.discount} />
      <Price price={price} />
      <button type="button" className={`button ${key === best?.dealId ? 'primary' : ''}`} aria-label={`Open ${name}`} onClick={open}>Open<Icon name="open" /></button>
    </li>
  )
  const offerRow = (offer: Offer) => row(offer.dealId, offer.shop.name, priceOf(offer, steam), () => actions.onOpen({ to: 'deal', id: offer.dealId }), steam && isSteam(offer) ? `In your region. ${usd(offer.cents)} in the US.` : undefined)
  return (
    <>
      <Art game={game} big={game.heroUrl} whole={!steamAppId}><HaveMark have={actions.have(game)} /></Art>
      <div className="prices-top">
        <dl>
          <div><dt>Best now</dt><dd>{best ? usd(best.cents) : 'Not for sale'}{best && <small>{best.shop.name}</small>}</dd></div>
          {lowest && <div><dt>Lowest ever seen</dt><dd>{isLowest ? <span className="good">This is it</span> : usd(lowest.cents)}<small>{isLowest ? usd(lowest.cents) : lowestText(lowest).replace(/^\S+ /, '')}</small></dd></div>}
          {steam && <div><dt>Steam, your region</dt><dd>{steam.text}{steam.discount > 0 && <small>{steam.discount}% off</small>}</dd></div>}
        </dl>
        <WishButton game={game} wishes={actions.wishes} onWish={actions.onWish} />
      </div>
      {old && <p className="old" role="status">{old} These are the last known prices.</p>}
      {offers.length === 0 && <p>No store has it for sale right now.</p>}
      <ul className="offers">
        {offers.map(offerRow)}
        {steam && steamAppId && !offers.some(isSteam) && row('steam', 'Steam', { now: steam.text, discount: steam.discount, ...(steam.wasText && { was: steam.wasText }) }, () => actions.onOpen({ to: 'steam', appId: steamAppId }), 'In your region')}
      </ul>
      <p className="source">In US dollars, except the price on Steam. Your store can ask another price in your country. <button type="button" className="link" onClick={() => actions.onOpen({ to: 'cheapshark' })}>Prices from CheapShark</button></p>
    </>
  )
}
