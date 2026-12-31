import type { ReactNode } from 'react'
import { findWish, type Deal, type DealLink, type FreeGame, type FoundGame, type PricedGame, type Wish } from '../../../shared/deals'
import { bestOf, endOf, HAVING_TEXT, nameOfRegion, opens, priceOf, steamBeside, type Having, type Money, type ShownPrice } from '../deals'
import { hueFor } from '../format'
import { useImage } from './Cover'
import { Icon } from './Icon'

/** Wide art. A picture in another shape keeps its shape. */
export function Art({ game: { title, pictureUrl }, big, whole = false, children }: { game: Pick<PricedGame, 'title' | 'pictureUrl'>; /** Sharper, for a large place. */ big?: string; whole?: boolean; children?: ReactNode }) {
  const [url, fail] = useImage([big, pictureUrl])
  return (
    <span className={`art ${whole ? 'whole' : ''}`} style={{ '--hue': hueFor(title) } as React.CSSProperties}>
      {url ? <img key={url} src={url} alt="" loading="lazy" decoding="async" draggable={false} referrerPolicy="no-referrer" onError={fail} /> : <span className="cover-title" aria-hidden="true">{title}</span>}
      {children}
    </span>
  )
}

export const Discount = ({ percent }: { percent: number }) => (percent > 0 ? <span className="discount">-{percent}%</span> : null)

export const Price = ({ price: { now, was, asked } }: { price: ShownPrice }) => (
  <span className="price" title={asked && `The store asks ${asked}. The rest is worked out.`}>
    {was && <><span className="sr-only">Before </span><s>{was}</s><span className="sr-only">, now </span></>}
    <strong>{now}</strong>
  </span>
)

export const HaveMark = ({ have }: { have: Having | undefined }) => have && <span className={`have ${have}`}>{have === 'owned' && <Icon name="check" />}{HAVING_TEXT[have]}</span>

export interface CardActions {
  have: (game: PricedGame) => Having | undefined
  wishes: Wish[]
  onWish: (game: PricedGame) => void
  onPrices: (game: PricedGame) => void
  onOpen: (link: DealLink) => void
  money: Money
  /** Steam is on this PC, so its pages open there. */
  steamApp: boolean
  /** The name of the region for prices on Steam. */
  region: string
}

export function OpenButton({ title, link, where, onOpen }: { title: string; link: DealLink; where: string } & Pick<CardActions, 'onOpen'>) {
  return <button type="button" className="button square" aria-label={`${where}: ${title}`} title={where} onClick={() => onOpen(link)}><Icon name="open" /></button>
}

/** Less loud than the way to the store. */
export const OnCheapShark = ({ title, dealId, onOpen }: { title: string; dealId: string } & Pick<CardActions, 'onOpen'>) => (
  <button type="button" className="link quiet" aria-label={`${title} on CheapShark`} title="The page of this game on CheapShark, in your browser" onClick={() => onOpen({ to: 'game', id: dealId })}>On CheapShark</button>
)

export function WishButton({ game, wishes, onWish }: { game: PricedGame } & Pick<CardActions, 'wishes' | 'onWish'>) {
  const wished = findWish(wishes, game) !== undefined
  return (
    <button type="button" className="button square wish" aria-pressed={wished} aria-label={wished ? `Remove ${game.title} from your wishlist` : `Add ${game.title} to your wishlist`} title={wished ? 'Remove from wishlist' : 'Add to wishlist'} onClick={() => onWish(game)}>
      <Icon name="heart" />
    </button>
  )
}

export function DealCard({ deal, first, actions, why, onPass }: { deal: Deal; first: boolean; actions: CardActions; /** Why it is recommended. */ why?: string; onPass?: () => void }) {
  const { others, rating, steam } = deal
  const offer = bestOf(deal.offer, steam)
  const price = priceOf(offer, steam, actions.money)
  const beside = steamBeside(offer, steam)
  return (
    <li className={`deal ${first ? 'first' : ''}`}>
      <button type="button" className="deal-game" title={`Compare prices for ${deal.title}`} onClick={() => actions.onPrices(deal)}>
        <span className="deal-art"><Art game={deal} big={first ? deal.heroUrl : undefined} whole={!deal.steamAppId}><HaveMark have={actions.have(deal)} /></Art><Discount percent={price.discount} /></span>
        <span className="deal-title">{deal.title}</span>
        <span className="deal-meta">
          {[others > 0 ? `${offer.shop.name} and ${others} more` : offer.shop.name, rating && `${rating}% like it`].filter(Boolean).join(' · ')}
        </span>
        {why && <span className="deal-why" title={why}>{why}</span>}
      </button>
      <div className="deal-buy">
        <span className="deal-price"><Price price={price} />{beside && <small title={`On Steam, in ${nameOfRegion(steam!.market)}`}>Steam {beside}</small>}</span>
        <WishButton game={deal} wishes={actions.wishes} onWish={actions.onWish} />
        {onPass && <button type="button" className="button square not-this" aria-label={`Not interested in ${deal.title}`} title="Not interested" onClick={onPass}><Icon name="close" /></button>}
        <OpenButton title={deal.title} {...opens(offer, deal.steamAppId, actions.steamApp)} onOpen={actions.onOpen} />
      </div>
      <OnCheapShark title={deal.title} dealId={offer.dealId} onOpen={actions.onOpen} />
    </li>
  )
}

export function FreeCard({ game, now, actions }: { game: FreeGame; now: number; actions: CardActions }) {
  const end = endOf(game.until, now)
  const have = actions.have({ gameId: '', title: game.title })
  return (
    <li className="deal free">
      <Art game={game}><HaveMark have={have} /></Art>
      <span className="deal-title" title={game.title}>{game.title}</span>
      <span className="deal-meta">{game.shop} · <span className={end.soon ? 'soon' : ''}>{end.text}</span></span>
      <div className="deal-buy">
        <span className="deal-price"><Price price={{ now: 'Free', discount: 100, ...(game.worth && { was: actions.money.text(game.worth) }) }} /></span>
        <button type="button" className={`button ${have === 'owned' ? '' : 'primary'}`} aria-label={`Get ${game.title}`} onClick={() => actions.onOpen({ to: 'giveaway', page: game.page })}>Get it<Icon name="open" /></button>
      </div>
    </li>
  )
}

export const FoundRow = ({ game, actions }: { game: FoundGame; actions: CardActions }) => (
  <li className="deal-row">
    <button type="button" className="deal-game" onClick={() => actions.onPrices(game)}>
      <Art game={game} whole={!game.steamAppId} />
      <span className="deal-words"><span className="deal-title">{game.title}</span><HaveMark have={actions.have(game)} /></span>
      <span className="deal-price"><small>from</small><strong title={actions.money.asked(game.cents)}>{actions.money.text(game.cents)}</strong></span>
    </button>
    {game.dealId && <OnCheapShark title={game.title} dealId={game.dealId} onOpen={actions.onOpen} />}
    <WishButton game={game} wishes={actions.wishes} onWish={actions.onWish} />
    {game.dealId && <OpenButton title={game.title} link={{ to: 'deal', id: game.dealId }} where="Open the cheapest store in your browser" onOpen={actions.onOpen} />}
  </li>
)
