import { useState } from 'react'
import { NEXUS_EVERY, type NexusEvery, type NexusLink, type NexusState } from '../../../shared/nexus'
import type { LibrarySnapshot } from '../../../shared/types'
import type { Run } from '../useLibrary'
import type { ModLayout } from '../mods-view'
import { Icon } from './Icon'
import { Choice } from './ModParts'
import type { ModsApi } from './Mods'

interface Props {
  api: ModsApi
  nexus: NexusState
  pending: ReadonlySet<string>
  run: Run
}

const time = (iso: string): string => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** What concerns only this tab. */
export function NexusSettings({ api, nexus, pending, run, layout, onLayout }: Props & { layout: ModLayout; onLayout: (layout: ModLayout) => void }) {
  const { account, adult, links, limits } = nexus
  const isIn = account === 'free' || account === 'premium'
  const used = [limits?.hour, limits?.day].find((one) => one?.left === 0)
  const open = (to: 'keys' | 'account' | 'home' | 'defaults') => void run('nexusLink', () => api.openNexusLink({ to } as NexusLink))
  const link = (to: Parameters<typeof open>[0], label: string) => <button type="button" className="link" onClick={() => open(to)}>{label}</button>
  return (
    <section className="save-settings deal-settings">
      <KeySetting {...{ api, nexus, pending, run, link }} />
      {isIn && limits && (
        <div className="save-setting">
          <h2>Requests to Nexus Mods</h2>
          {used && <p className="card-error" role="alert">They are used up for now.{used.resetAt && ` You get new ones at ${time(used.resetAt)}.`}</p>}
          <p>{[limits.day && `${limits.day.left.toLocaleString('en')} left today`, limits.hour && `${limits.hour.left.toLocaleString('en')} left in this hour`].filter(Boolean).join(', ')}</p>
          <p className="muted">Nexus Mods lets every account ask only so often. Only things that need your key count. All apps with your account share the same number.</p>
        </div>
      )}
      <div className="switch-row">
        <div>
          <label htmlFor="nexus-links">Take links from Nexus Mods</label>
          <p id="nexus-links-help">
            {!links ? 'This works only in the installed app.' : <>
              The button “Mod Manager Download” on the site then sends the file to this app. {links.on
                ? links.owner ? `When you turn this off or uninstall the app, ${links.owner} gets the links back.` : 'When you turn this off or uninstall the app, no program has the links any more.'
                : links.owner ? `Now, ${links.owner} gets these links. It would not get them any more, also for games that you use it with, until you turn this off again.` : 'Now, no program gets these links.'}
              {!isIn && ' It needs your key.'}
            </>}
          </p>
          {links?.on && links.fixed && <p className="card-error">In Windows, another program is chosen for these links, so they do not arrive here. Look for NXM in the {link('defaults', 'settings for default apps')}.</p>}
        </div>
        <input type="checkbox" role="switch" id="nexus-links" aria-describedby="nexus-links-help" checked={links?.on === true} disabled={!links || pending.has('nexusLinks')} onChange={({ target }) => void run('nexusLinks', () => api.changeNexus({ do: 'links', on: target.checked }))} />
      </div>
      <div className="switch-row">
        <div><label htmlFor="nexus-adult">Show adult mods</label><p id="nexus-adult-help">These can have sexual content or strong violence. They stay hidden until you turn this on.</p></div>
        <input type="checkbox" role="switch" id="nexus-adult" aria-describedby="nexus-adult-help" checked={adult} disabled={pending.has('nexusAdult')} onChange={({ target }) => void run('nexusAdult', () => api.changeNexus({ do: 'adult', on: target.checked }))} />
      </div>
      <div className="switch-row">
        <div><label htmlFor="nexus-every">Look for newer versions of your mods</label><p id="nexus-every-help">The app looks when you open the mods of a game. It never adds a newer version without asking.</p></div>
        <select id="nexus-every" aria-describedby="nexus-every-help" value={nexus.every} disabled={pending.has('nexusEvery')} onChange={({ target }) => void run('nexusEvery', () => api.changeNexus({ do: 'every', every: target.value as NexusEvery }))}>{Object.entries(NEXUS_EVERY).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>
      </div>
      <div className="switch-row">
        <div><strong>Mods on Nexus Mods show as</strong><p>You can also change this above the list.</p></div>
        <Choice label="Layout" all={[['grid', 'Grid'], ['list', 'List']]} value={layout} onChange={onLayout} />
      </div>
    </section>
  )
}

function KeySetting({ api, nexus: { account }, pending, run, link }: Props & { link: (to: 'keys' | 'account' | 'home', label: string) => React.ReactNode }) {
  const [key, setKey] = useState('')
  const saving = pending.has('nexusKey')
  const isIn = account === 'free' || account === 'premium'
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const value = key.trim()
    setKey('')
    void run('nexusKey', () => api.setNexusKey(value), 'Your key for Nexus Mods was saved.')
  }
  return (
    <div className="save-setting">
      <h2>Nexus Mods</h2>
      {isIn ? (
        <>
          <p>Your key is saved. <span className="badge">{account === 'premium' ? 'Premium' : 'Free account'}</span> <button type="button" className="link" disabled={pending.has('removeNexusKey')} onClick={() => void run('removeNexusKey', () => api.removeNexusKey(), 'The key was deleted from this PC.')}>Delete the key</button></p>
          <p>{account === 'premium' ? 'With Premium, the app downloads files directly.' : <>For each download, Nexus Mods asks free members to click a button on its site. The app opens the right page for you. Members with {link('account', 'Premium')} do not have to do that.</>}</p>
        </>
      ) : (
        <>
          {account === 'expired' && <p className="card-error" role="alert">Nexus Mods does not accept your key any more, or it cannot be read on this PC. Add it again.</p>}
          <p>You can look for mods without a key. With your own key, the app can also show what is trending, take files from the site, and with Premium download them directly. The key is free with an account on {link('home', 'Nexus Mods')}. You find it at the bottom of the page for keys, as Personal API Key. {link('keys', 'Open the page for keys')}</p>
          <form className="inline-form" onSubmit={submit}>
            <input type="password" aria-label="Key for Nexus Mods" placeholder="Personal API Key" autoComplete="off" maxLength={1000} value={key} onChange={({ target }) => setKey(target.value)} />
            <button type="submit" className="button primary" disabled={!key.trim() || saving}>{saving ? 'Checking' : 'Add key'}</button>
          </form>
        </>
      )}
      <p className="muted">The key is stored encrypted on this PC, is sent only to Nexus Mods, and is not shown again. Of your account, the app keeps only if it has Premium. Nexus Mods learns which games and mods you look at. It neither made nor checked this app.{isIn && ' To make the key useless everywhere, revoke it on the page for keys.'}</p>
    </div>
  )
}

/** A link from the browser that did not start here. Any website can send one, so the app asks first. */
export function NexusOffer({ api, snapshot, pending, run, onGame }: { api: ModsApi; snapshot: LibrarySnapshot; pending: ReadonlySet<string>; run: Run; onGame: (id: string) => void }) {
  const { offer, note } = snapshot.nexus ?? {}
  const [chosen, setChosen] = useState<string>()
  if (!offer) return note ? <p className="old nexus-note" role="status">{note}</p> : null
  const gameId = offer.gameIds.find((id) => id === chosen) ?? offer.gameIds[0]!
  const busy = pending.has('nexusOffer')
  const answer = (id?: string) => void run('nexusOffer', () => api.changeNexus({ do: 'offer', id: offer.id, ...(id && { gameId: id }) })).then((ok) => { if (ok && id) onGame(id) })
  return (
    <div className="mod-block nexus-offer" role="alert">
      <Icon name="installed" />
      <div>
        <h2>Download {offer.mod}?</h2>
        <p>Your browser sent the file “{offer.file}” for {offer.game}. Go on only if you clicked a download on Nexus Mods yourself.</p>
        {offer.gameIds.length > 1 && <select aria-label="Game" value={gameId} onChange={({ target }) => setChosen(target.value)}>{offer.gameIds.map((id) => { const game = snapshot.games.find((one) => one.id === id); return <option key={id} value={id}>{game?.title ?? id} ({game?.store})</option> })}</select>}
      </div>
      <button type="button" className="button" disabled={busy} onClick={() => answer()}>No</button>
      <button type="button" className="button primary" disabled={busy} onClick={() => answer(gameId)}>Download</button>
    </div>
  )
}
