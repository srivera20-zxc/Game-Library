import { useState } from 'react'
import { dealMarket, type DealSettings as Choices } from '../../../shared/deals'
import { PRICE_REGIONS } from '../../../shared/markets'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { currencies, nameOfRegion, regions } from '../deals'
import { formatReleased, gameCount } from '../format'
import type { Run } from '../useLibrary'
import type { CardActions } from './DealCards'

interface Props {
  api: Pick<LibraryApi, 'updateSettings' | 'changeWishlist' | 'setPriceKey' | 'removePriceKey' | 'clearSeenPrices'>
  snapshot: LibrarySnapshot
  pending: ReadonlySet<string>
  run: Run
  actions: CardActions
}

/** What concerns only this tab. */
export function DealSettings({ api, snapshot, pending, run, actions }: Props) {
  const { settings, deals } = snapshot
  const passed = snapshot.wishlist?.passed ?? []
  const choices = settings.deals ?? {}
  const busy = pending.has('dealSettings')
  const change = (patch: { [K in keyof Choices]: Choices[K] | undefined }) => void run('dealSettings', () => {
    const next = Object.fromEntries(Object.entries({ ...choices, ...patch }).filter(([, one]) => one !== undefined)) as Choices
    return api.updateSettings({ deals: next })
  })
  return (
    <section className="save-settings deal-settings">
      <div className="save-setting">
        <h2><label htmlFor="deal-region">Region for prices</label></h2>
        <select id="deal-region" value={choices.market ?? ''} disabled={busy} onChange={({ target }) => change({ market: target.value || undefined })}>
          <option value="">Same as for Game Pass ({nameOfRegion(settings.market)})</option>
          {regions(PRICE_REGIONS, dealMarket(settings)).map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
        </select>
        <p className="muted">Steam gives its real price for this region. CheapShark, where the prices of all stores come from, knows only what they ask in the US. A price that you set for Steam counts only in the region where you set it.</p>
      </div>
      <div className="save-setting">
        <h2><label htmlFor="deal-currency">Currency</label></h2>
        <select id="deal-currency" value={choices.currency ?? ''} disabled={busy} onChange={({ target }) => change({ currency: target.value || undefined })}>
          <option value="">As the stores give it (US dollars)</option>
          {currencies().map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
        </select>
        <p className="muted">
          {choices.currency
            ? <>Amounts in US dollars show in this currency with ≈, because they are worked out and not what the store asks. Steam’s own price for your region stays as it is. {deals?.rates && <>Rate of {formatReleased(deals.rates.on)} from the <button type="button" className="link" onClick={() => actions.onOpen({ to: 'rates' })}>European Central Bank</button>.</>}</>
            : 'With another currency, the app asks the European Central Bank for its rates, and shows amounts in US dollars as about that much.'}
        </p>
      </div>
      <div className="switch-row">
        <div><label htmlFor="hasGamePass">I have Game Pass</label><p id="hasGamePass-help">Games in Game Pass then show as free among the stores, with a button to install them.</p></div>
        <input type="checkbox" role="switch" id="hasGamePass" aria-describedby="hasGamePass-help" checked={settings.hasGamePass === true} disabled={pending.has('hasGamePass')} onChange={({ target }) => void run('hasGamePass', () => api.updateSettings({ hasGamePass: target.checked }))} />
      </div>
      <KeySetting state={deals?.priceKey ?? 'none'} {...{ api, pending, run, actions }} />
      <div className="switch-row">
        <div>
          <label htmlFor="keep-prices">Keep the prices that the app sees</label>
          <p id="keep-prices-help">For the games on your wishlist and the ones that you open, so that they get a price history without a key too. The app asks for nothing extra. {(deals?.seenGames ?? 0) > 0 && <>It has prices of {gameCount(deals!.seenGames!)}. <button type="button" className="link" disabled={pending.has('clearSeen')} onClick={() => void run('clearSeen', () => api.clearSeenPrices(), 'The prices that the app saw were deleted.')}>Delete them</button></>}</p>
        </div>
        <input type="checkbox" role="switch" id="keep-prices" aria-describedby="keep-prices-help" checked={choices.keepPrices !== false} disabled={busy} onChange={({ target }) => change({ keepPrices: target.checked ? undefined : false })} />
      </div>
      {passed.length > 0 && (
        <details className="fallback">
          <summary>Games that you are not interested in ({passed.length.toLocaleString('en')})</summary>
          <ul className="passed-list">
            {passed.toReversed().map(({ id, title }) => <li key={id}><span>{title}</span><button type="button" className="link" aria-label={`Recommend ${title} again`} disabled={pending.has(`unpass:${id}`)} onClick={() => void run(`unpass:${id}`, () => api.changeWishlist({ unpass: id }))}>Recommend again</button></li>)}
          </ul>
        </details>
      )}
    </section>
  )
}

function KeySetting({ state, api, pending, run, actions }: { state: NonNullable<NonNullable<LibrarySnapshot['deals']>['priceKey']> } & Pick<Props, 'api' | 'pending' | 'run' | 'actions'>) {
  const [key, setKey] = useState('')
  const saving = pending.has('priceKey')
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const value = key.trim()
    setKey('')
    void run('priceKey', () => api.setPriceKey(value), 'Key saved. The full price history shows with the prices of a game.')
  }
  const link = (to: 'itad' | 'itadKeys', label: string) => <button type="button" className="link" onClick={() => actions.onOpen({ to })}>{label}</button>
  return (
    <div className="save-setting">
      <h2>Full price history</h2>
      {state === 'connected' ? (
        <p>Your key for {link('itad', 'IsThereAnyDeal')} is saved. <button type="button" className="link" disabled={pending.has('removePriceKey')} onClick={() => void run('removePriceKey', () => api.removePriceKey(), 'The key was deleted.')}>Delete the key</button></p>
      ) : (
        <>
          {state === 'expired' && <p className="card-error" role="alert">IsThereAnyDeal does not accept your key any more, or it cannot be read on this PC. Add it again.</p>}
          <p>The app can show what a game cost in each store over the years. This comes from {link('itad', 'IsThereAnyDeal')}, which needs a free key of your own. Sign in there, register an app under any name, and copy its API key. {link('itadKeys', 'Open the page for keys')}</p>
          <form className="inline-form" onSubmit={submit}>
            <input type="password" aria-label="Key for IsThereAnyDeal" placeholder="Key for IsThereAnyDeal" autoComplete="off" maxLength={200} value={key} onChange={({ target }) => setKey(target.value)} />
            <button type="submit" className="button primary" disabled={!key.trim() || saving}>{saving ? 'Checking' : 'Add key'}</button>
          </form>
        </>
      )}
      <p className="muted">{state === 'connected' ? '' : 'At times, IsThereAnyDeal gives out no new keys. Its page says so then. '}The key is stored encrypted on this PC, is sent only to IsThereAnyDeal, and is not shown again. When you open the prices of a game, the app sends that game’s name or its number on Steam, and your region. Game Library has no connection to IsThereAnyDeal.</p>
    </div>
  )
}
