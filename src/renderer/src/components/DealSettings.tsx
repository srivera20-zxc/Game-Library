import { dealMarket, type DealSettings as Choices } from '../../../shared/deals'
import { PRICE_REGIONS } from '../../../shared/markets'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { currencies, nameOfRegion, regions } from '../deals'
import { formatReleased } from '../format'
import type { Run } from '../useLibrary'
import type { CardActions } from './DealCards'

interface Props {
  api: Pick<LibraryApi, 'updateSettings' | 'changeWishlist'>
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
