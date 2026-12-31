import { useEffect, useState } from 'react'
import type { Target, Wish, Wishlist, WishPrice } from '../../../shared/deals'
import type { LibraryApi } from '../../../shared/types'
import { amountText, bestOf, nameOfRegion, opens, parseAmount, priceOf, steamBeside, usd, wishesShown, type Money, type ShownWish } from '../deals'
import { formatSince, gameCount } from '../format'
import type { Run } from '../useLibrary'
import { Art, Discount, HaveMark, OnCheapShark, OpenButton, Price, type CardActions } from './DealCards'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import type { PriceSubject } from './Prices'
import { State } from './States'

interface Props {
  list: Wishlist
  market: string
  search: string
  now: number
  pending: ReadonlySet<string>
  api: Pick<LibraryApi, 'changeWishlist' | 'refreshWishlist' | 'importSteamWishlist'>
  run: Run
  actions: CardActions
  onPrices: (subject: PriceSubject) => void
}

export function Wishes({ list, market, search, now, pending, api, run, actions, onPrices }: Props) {
  const [editing, setEditing] = useState<Wish>()
  // What the app looked up in the background is up to some hours old.
  useEffect(() => void api.refreshWishlist().catch(() => undefined), [api])
  const shown = wishesShown(list, market, search)
  const good = shown.filter(({ onSale, reached }) => onSale || reached).length
  const oldest = Math.min(...list.wishes.map(({ id }) => list.prices[id]?.at ?? Infinity))
  const fetchSteam = (primary: boolean) => (
    <button type="button" className={`button ${primary ? 'primary' : ''}`} disabled={pending.has('importWishlist')} title="Adds the games from the wishlist of the account that is signed in to Steam on this PC" onClick={() => void run('importWishlist', () => api.importSteamWishlist())}>
      <Icon name="installed" />{pending.has('importWishlist') ? 'Getting it' : 'Get my Steam wishlist'}
    </button>
  )
  const setTarget = (wish: Wish, target: Target | null) => {
    setEditing(undefined)
    void run(`target:${wish.id}`, () => api.changeWishlist({ target, of: wish.id }))
  }

  if (list.wishes.length === 0) {
    return <State title="Your wishlist is empty" text="Select the heart on a game to keep an eye on its price. The list stays on this PC.">{fetchSteam(true)}</State>
  }
  return (
    <>
      <div className="deal-bar">
        <p>{gameCount(shown.length)}{good > 0 && <>, <strong className="good">{good} with a good price</strong></>}</p>
        <span className="toolbar-gap" />
        <p className="muted" role="status">{list.refreshing ? 'Looking for new prices' : Number.isFinite(oldest) && oldest > 0 ? `Prices from ${formatSince(new Date(oldest).toISOString(), now).toLowerCase()}` : ''}</p>
        {fetchSteam(false)}
      </div>
      {list.problem && !list.refreshing && <p className="old" role="status">{list.problem} These are the last known prices.</p>}
      {shown.length === 0 && <State title="Nothing on your wishlist has this name" />}
      <ul className="wishes">
        {shown.map((one) => (
          <WishRow key={one.wish.id} shown={one} market={market} refreshing={list.refreshing === true} actions={actions} onPrices={() => onPrices(one.wish)} onTarget={() => setEditing(one.wish)}
            onRemove={() => void run(`wish:${one.wish.id}`, () => api.changeWishlist({ remove: one.wish.id }), `${one.wish.title} was removed from your wishlist.`)} />
        ))}
      </ul>
      {editing && <TargetDialog wish={editing} price={list.prices[editing.id]} market={market} money={actions.money} onSave={(target) => setTarget(editing, target)} onClose={() => setEditing(undefined)} />}
    </>
  )
}

/** In a region, an amount has no sign, because Steam says the currency only in its own texts. */
const targetText = ({ cents, market }: Target, here: string): string => (market ? `${amountText(cents)} on Steam${market === here ? '' : ` (${market})`}` : usd(cents))

function WishRow({ shown: { wish, price, onSale, reached }, market, refreshing, actions, onPrices, onTarget, onRemove }: { shown: ShownWish; market: string; refreshing: boolean; actions: CardActions; onPrices: () => void; onTarget: () => void; onRemove: () => void }) {
  const { steam, lowest } = price ?? {}
  const best = price?.best && bestOf(price.best, steam)
  const beside = steamBeside(best, steam)
  const now = best ? priceOf(best, steam, actions.money) : steam && { now: steam.text, discount: steam.discount, ...(steam.wasText && { was: steam.wasText }) }
  const open = best ? opens(best, wish.steamAppId, actions.steamApp) : steam && wish.steamAppId ? { link: { to: 'steam', appId: wish.steamAppId } as const, where: actions.steamApp ? 'Open in Steam' : 'Open Steam in your browser' } : undefined
  return (
    <li className={`wish-row ${reached ? 'reached' : ''}`}>
      <button type="button" className="deal-game" title={`Compare prices for ${wish.title}`} onClick={onPrices}>
        <Art game={wish} whole={!wish.steamAppId} />
        <span className="deal-words">
          <span className="deal-title">{wish.title}</span>
          <span className="wish-marks">
            {reached ? <span className="mark strong">Your price reached</span> : onSale && <span className="mark">On sale</span>}
            <HaveMark have={actions.have({ gameId: '', ...wish })} />
            {lowest !== undefined && <span className="muted">Lowest ever {actions.money.text(lowest)}</span>}
          </span>
        </span>
      </button>
      <span className="deal-price">
        {now ? <><span><Discount percent={now.discount} /><Price price={now} /></span><small>{best ? best.shop.name : 'Steam'}{beside && best && ` · Steam ${beside}`}</small>{best && <OnCheapShark title={wish.title} dealId={best.dealId} onOpen={actions.onOpen} />}</>
          : <small>{price && !refreshing ? 'No price found' : 'Looking for prices'}</small>}
      </span>
      <button type="button" className="button wish-target" aria-label={`Price you would pay for ${wish.title}`} title="Marks the game once it costs this or less" onClick={onTarget}>{wish.target ? `Up to ${targetText(wish.target, market)}` : 'Set my price'}</button>
      {open && <OpenButton title={wish.title} {...open} onOpen={actions.onOpen} />}
      <button type="button" className="icon-button" aria-label={`Remove ${wish.title} from your wishlist`} title="Remove" onClick={onRemove}><Icon name="close" /></button>
    </li>
  )
}

function TargetDialog({ wish, price, market, money, onSave, onClose }: { money: Money; wish: Wish; price: WishPrice | undefined; market: string; onSave: (target: Target | null) => void; onClose: () => void }) {
  const [text, setText] = useState(wish.target ? amountText(wish.target.cents) : '')
  // Steam in the US has the same currency as all stores.
  const steam = market === 'US' ? undefined : price?.steam
  const [onSteam, setOnSteam] = useState(wish.target ? wish.target.market !== undefined && steam !== undefined : steam !== undefined && !price?.best)
  const [error, setError] = useState('')
  const typed = parseAmount(text)
  const save = () => {
    const cents = parseAmount(text)
    if (cents === undefined) setError('Enter an amount, for example 15 or 9.99.')
    else onSave({ cents, ...(onSteam && { market }) })
  }
  return (
    <Dialog title={`What would you pay for ${wish.title}?`} confirm="Save" onConfirm={save} onClose={onClose} aside={wish.target && <button type="button" className="link" onClick={() => onSave(null)}>Remove my price</button>}>
      {steam && (
        <div className="target-kinds" role="radiogroup" aria-label="Which price">
          <label className="check"><input type="radio" name="target" checked={!onSteam} onChange={() => setOnSteam(false)} />Best price of any store, in US dollars</label>
          <label className="check"><input type="radio" name="target" checked={onSteam} onChange={() => setOnSteam(true)} />Price on Steam in {nameOfRegion(market)}, now {steam.text}</label>
        </div>
      )}
      <label className="field">
        {onSteam ? 'Amount, in the currency of that price' : 'Amount in US dollars'}
        <input autoFocus inputMode="decimal" maxLength={9} value={text} onFocus={(event) => event.target.select()} aria-invalid={error !== ''} aria-describedby="target-error" onChange={(event) => { setText(event.target.value); setError('') }} />
      </label>
      {!onSteam && typed !== undefined && money.asked(typed) && <p>That is {money.text(typed)} today.</p>}
      {wish.target?.market && wish.target.market !== market && <p>Your price of {amountText(wish.target.cents)} is for Steam in another region ({wish.target.market}), so it does not count here.</p>}
      <p id="target-error" className="field-error" role="alert">{error}</p>
      <p>The game is marked here, and counted on the Deals tab, once it costs this or less.</p>
    </Dialog>
  )
}
