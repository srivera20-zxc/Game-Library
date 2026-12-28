import { useState } from 'react'
import type { AccountStore, HdrState, LibraryApi, LibrarySnapshot, SyncedStore, StoreStatus } from '../../../shared/types'
import { MARKETS } from '../../../shared/markets'
import type { Theme } from '../../../shared/themes'
import { capitalise, formatSince, STORES } from '../format'
import type { Run } from '../useLibrary'
import { Playtime } from './Playtime'
import { Appearance } from './Appearance'
import { Dialog } from './Dialog'
import { Startup } from './Startup'
import { Updates } from './Update'

const regionName = new Intl.DisplayNames('en', { type: 'region' })

const ABOUT: Record<SyncedStore, string> = {
  steam: 'Installed games show without a key. Add your own Steam Web API key to see every game you own, with playtime.',
  epic: 'Reads the list of owned games that the Epic Games Launcher keeps on this PC, so there is no sign-in here. The list is only as current as the launcher. Open the launcher to update it.',
  xbox: 'Shows the PC Game Pass catalogue and the Xbox games on this PC. The catalogue does not check whether you have an active subscription.',
  gog: 'Games start through GOG Galaxy when you have it, and on their own when you do not.',
  ubisoft: 'Games that you already own on Steam or Epic show there, and not a second time here.',
  ea: 'Shows the games of the EA app. The EA Play catalogue is not part of it.',
  battlenet: 'Shows the games of Blizzard, and of others that Battle.net starts.'
}
const isAccount = (store: SyncedStore): store is AccountStore => ['gog', 'ubisoft', 'ea', 'battlenet'].includes(store)
const TITLES: Record<SyncedStore, string> = { steam: 'Steam', epic: 'Epic Games', xbox: 'PC Game Pass', gog: 'GOG', ubisoft: 'Ubisoft', ea: 'EA', battlenet: 'Battle.net' }

const NONE: SyncedStore[] = []

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  pending: ReadonlySet<string>
  now: number
  run: Run
  /** On screen now, also when the choice is to match Windows. */
  theme: Theme
  onChangelog: () => void
  onUpdate: () => void
}

export function Settings({ api, snapshot, pending, now, run, theme, onChangelog, onUpdate }: Props) {
  return (
    <main className="settings">
      <div className="settings-inner">
        <h1>Settings</h1>
        <h2 className="section-title" id="appearance-title">Appearance</h2>
        <Appearance api={api} settings={snapshot.settings} shown={theme} run={run} />
        <h2 className="section-title" id="startup-title">Startup and tray</h2>
        <Startup {...{ api, snapshot, pending, run }} />
        <h2 className="section-title">Stores</h2>
        <p className="card-text store-intro">Turn off the stores you do not use. Their games go away, and come back when you turn them on again. Nothing is deleted.</p>
        {snapshot.statuses.map((status) => (
          <StoreCard key={status.store} {...{ api, status, pending, now, run }} hidden={snapshot.settings.hiddenStores ?? NONE}>
            {status.store === 'xbox' && <Region {...{ api, snapshot, pending, run }} />}
            {status.store === 'steam' && <SteamKey {...{ api, status, pending, run }} />}
          </StoreCard>
        ))}
        <h2 className="section-title" id="hdr-title">HDR</h2>
        <Hdr {...{ api, snapshot, pending, run }} />
        <h2 className="section-title" id="focus-title">Focus mode</h2>
        <Focus {...{ api, snapshot, pending, run }} />
        <h2 className="section-title" id="length-title">Game length</h2>
        <Clips {...{ api, snapshot, pending, run }} />
        <Lengths {...{ api, snapshot, pending, run }} />
        <h2 className="section-title" id="playtime-title">Playtime</h2>
        <Playtime {...{ api, snapshot, pending, run }} />
        {snapshot.version && (
          <>
            <h2 className="section-title">About</h2>
            <p className="card-text">Game Library, version {snapshot.version}. <button type="button" className="link" onClick={onChangelog}>What’s new</button></p>
            {snapshot.updates && <Updates {...{ api, snapshot, pending, run, onUpdate }} />}
          </>
        )}
      </div>
    </main>
  )
}

function connectionText({ store, connection, accountName }: StoreStatus): string {
  switch (connection) {
    case 'connected':
      return accountName ? `Connected as ${accountName}` : 'Connected'
    case 'expired':
      if (isAccount(store)) return accountName ? `The sign-in of ${accountName} has ended` : 'The sign-in has ended'
      return accountName ? `The key for ${accountName} no longer works` : 'The saved key no longer works'
    case 'disconnected':
      return isAccount(store) ? 'Installed games only' : 'No key added'
    case 'not-required':
      return store === 'epic' ? 'Uses the launcher on this PC' : 'No sign-in needed'
  }
}

export function StoreCard({ api, status, pending, now, run, hidden, children }: Omit<Props, 'snapshot' | 'theme' | 'onChangelog' | 'onUpdate'> & { status: StoreStatus; hidden: SyncedStore[]; children?: React.ReactNode }) {
  const [asking, setAsking] = useState(false)
  const { store, connection } = status
  const shown = !hidden.includes(store)
  const signedIn = connection === 'connected' || connection === 'expired'
  const connecting = pending.has(`connect:${store}`)
  const { name, launcher } = STORES[store]
  const syncing = status.syncing || pending.has(`sync:${store}`)
  return (
    <section className="card" aria-labelledby={`store-${store}`}>
      <div className="card-head">
        <div>
          <h3 id={`store-${store}`}>{TITLES[store]}</h3>
          <p className={`connection ${shown ? connection : ''}`}>{shown ? connectionText(status) : 'Off'}</p>
        </div>
        <div className="card-actions">
          {shown && isAccount(store) && connection !== 'connected' && <button type="button" className="button primary" disabled={connecting} onClick={() => setAsking(true)}>{connecting ? 'Waiting for sign-in' : signedIn ? 'Sign in again' : 'Connect'}</button>}
          {shown && <button type="button" className="button" disabled={syncing} onClick={() => run(`sync:${store}`, () => api.sync(store))}>{syncing ? 'Syncing' : 'Sync now'}</button>}
          {shown && signedIn && (
            <button type="button" className="button" disabled={pending.has(`disconnect:${store}`)} onClick={() => run(`disconnect:${store}`, () => (isAccount(store) ? api.disconnectStore(store) : api.disconnectSteam()), `${name} disconnected. The ${isAccount(store) ? 'saved sign-in' : 'key'} was deleted.`)}>Disconnect</button>
          )}
          <input type="checkbox" role="switch" className="store-switch" aria-label={`Show ${TITLES[store]}`} title={shown ? 'Turn this store off' : 'Turn this store on'} checked={shown} disabled={pending.has('hiddenStores')} onChange={(event) => { const on = event.target.checked; run('hiddenStores', () => api.updateSettings({ hiddenStores: on ? hidden.filter((one) => one !== store) : [...hidden, store] })) }} />
        </div>
      </div>
      {shown && <>
      {status.lastError && <p className="card-error" role="alert">{status.lastError} Games from the last sync are still shown.</p>}
      <p className="card-text">{ABOUT[store]}</p>
      <p className="card-text">
        Last sync: {formatSince(status.lastSyncAt, now)}
      </p>
      {!status.launcherInstalled && <p className="card-text">{capitalise(launcher)} was not found on this PC.</p>}
      {children}
      </>}
      {asking && isAccount(store) && <ConnectDialog name={name} onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); void run(`connect:${store}`, () => api.connectStore(store)) }} />}
    </section>
  )
}

/** Before anything opens, so that nobody signs in without knowing what it means. */
export function ConnectDialog({ name, onConfirm, onClose }: { name: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog title={`Connect ${name}?`} confirm="Open sign-in page" onConfirm={onConfirm} onClose={onClose}>
      <p>This shows every game you own at {name}, also the ones that are not installed. Your installed games show without it.</p>
      <h3>What happens</h3>
      <ul className="points">
        <li>{name}’s own sign-in page opens in a separate window. Its address is at the top of that window. This app does not read or save your password.</li>
        <li>Your sign-in is then kept on this PC, encrypted by Windows. It is sent only to {name}, to read your list of games.</li>
        <li>Disconnect deletes the saved sign-in and the list.</li>
      </ul>
      <h3>The risks</h3>
      <ul className="points">
        <li>{name} has no official way for apps like this one to read your games, so this reads them as its website does. It can stop working at any time, and {name} may not allow it in its terms.</li>
        <li>A program that runs under your Windows account could misuse a saved sign-in. Do not connect on a PC that you share.</li>
      </ul>
      <p className="muted">If the page has a box like “Remember me”, tick it, or you will soon have to sign in again. Signing in through Google can fail in that window, so use your email and password.</p>
    </Dialog>
  )
}

function Region({ api, snapshot, pending, run }: Omit<Props, 'now' | 'theme' | 'onChangelog' | 'onUpdate'>) {
  const { market, gamePassCatalogue } = snapshot.settings
  const shown = gamePassCatalogue !== false
  const markets = [...new Set([...MARKETS, market])].map((code) => ({ code, name: regionName.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name))
  return (
    <>
    <div className="switch-row">
      <div>
        <label htmlFor="gamePassCatalogue">Show the Game Pass catalogue</label>
        <p id="gamePassCatalogue-help">Turn this off if you do not have Game Pass. Xbox games on this PC still show, and your Game Pass collections come back when you turn it on again.</p>
      </div>
      <input type="checkbox" role="switch" id="gamePassCatalogue" aria-describedby="gamePassCatalogue-help" checked={shown} disabled={pending.has('gamePassCatalogue')} onChange={(event) => { const on = event.target.checked; run('gamePassCatalogue', () => api.updateSettings({ gamePassCatalogue: on })) }} />
    </div>
    {shown && <label className="field field-short">
      Catalogue region
      <select value={market} disabled={pending.has('market')} onChange={(event) => run('market', () => api.updateSettings({ market: event.target.value }))}>
        {markets.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
      </select>
    </label>}
    </>
  )
}

const HDR_TEXT: Record<HdrState['mainDisplay'], string> = {
  on: 'HDR is on for your main monitor.',
  off: 'HDR is off for your main monitor.',
  unsupported: 'Your main monitor does not support HDR.',
  unavailable: 'Windows did not let the app read or change HDR.'
}

function Hdr({ api, snapshot, pending, run }: Omit<Props, 'now' | 'theme' | 'onChangelog' | 'onUpdate'>) {
  const { games, settings, hdr, userData } = snapshot
  const chosen = (on: boolean) => games.filter(({ id }) => userData[id]?.hdr === on).map(({ title }) => title).sort((a, b) => a.localeCompare(b)).join(', ')
  const lists = [
    ['Collections', snapshot.collections.filter((collection) => collection.hdr).map(({ name }) => name).join(', ')],
    ['Games', chosen(true)],
    ['Never for', chosen(false)]
  ].filter(([, names]) => names)
  return (
    <section className="card" aria-labelledby="hdr-title">
      {lists.length === 0 ? <p>No games use HDR yet.</p> : (
        <>
          <p>Play turns on HDR for these:</p>
          <dl className="hdr-lists">{lists.map(([label, names]) => <div key={label}><dt>{label}</dt><dd>{names}</dd></div>)}</dl>
        </>
      )}
      <p className="card-text">To change this, right-click an installed game, open its details, or use the switch at the top of a collection. HDR turns on only on your main monitor. The screen can go black for a moment.</p>
      <div className="switch-row">
        <div>
          <label htmlFor="hdrOffAfter">Turn HDR off after the game closes</label>
          <p id="hdrOffAfter-help">HDR that was already on stays on.</p>
        </div>
        <input type="checkbox" role="switch" id="hdrOffAfter" aria-describedby="hdrOffAfter-help" checked={settings.hdrOffAfter} disabled={pending.has('hdrOffAfter')} onChange={(event) => run('hdrOffAfter', () => api.updateSettings({ hdrOffAfter: event.target.checked }))} />
      </div>
      {hdr && <p className="card-text">{HDR_TEXT[hdr.mainDisplay]}{hdr.turnedOn && hdr.mainDisplay === 'on' && ' This app turned it on.'}</p>}
      {hdr?.problem && <p className="card-error" role="alert">{hdr.problem}</p>}
    </section>
  )
}

function Focus({ api, snapshot, pending, run }: Omit<Props, 'now' | 'theme' | 'onChangelog' | 'onUpdate'>) {
  return (
    <section className="card" aria-labelledby="focus-title">
      <div className="switch-row">
        <div>
          <label htmlFor="focusMode">Black out my other monitors while I play</label>
          <p id="focusMode-help">Works when an installed game from your library fills a monitor. Switch to another window, with Alt + Tab for example, and the black goes away. Move the cursor onto a black monitor, and that one comes back until you leave it.</p>
        </div>
        <input type="checkbox" role="switch" id="focusMode" aria-describedby="focusMode-help" checked={snapshot.settings.focusMode === true} disabled={pending.has('focusMode')} onChange={(event) => run('focusMode', () => api.updateSettings({ focusMode: event.target.checked }))} />
      </div>
    </section>
  )
}

function Clips({ api, snapshot, pending, run }: Omit<Props, 'now' | 'theme' | 'onChangelog' | 'onUpdate'>) {
  return (
    <section className="card" aria-label="Moving pictures">
      <div className="switch-row">
        <div>
          <label htmlFor="animatedArt">Moving pictures in game details</label>
          <p id="animatedArt-help">Plays a few silent seconds of the trailer at the top when you open a game. They come from Steam, also for games from other stores that Steam has. Each one downloads 1 to 3 MB. Games without a clip keep their picture.</p>
        </div>
        <input type="checkbox" role="switch" id="animatedArt" aria-describedby="animatedArt-help" checked={snapshot.settings.animatedArt !== false} disabled={pending.has('animatedArt')} onChange={(event) => run('animatedArt', () => api.updateSettings({ animatedArt: event.target.checked }))} />
      </div>
    </section>
  )
}

function Lengths({ api, snapshot, pending, run }: Omit<Props, 'now' | 'theme' | 'onChangelog' | 'onUpdate'>) {
  return (
    <section className="card" aria-labelledby="length-title">
      <div className="switch-row">
        <div>
          <label htmlFor="gameLengths">Look up how long games take</label>
          <p id="gameLengths-help">Works it out from the playtimes in public Steam reviews of your games and of the Game Pass catalogue. Steam gets only its own number for each game, without your name or key. When this is off, the app asks for no reviews, and keeps the lengths it already has.</p>
        </div>
        <input type="checkbox" role="switch" id="gameLengths" aria-describedby="gameLengths-help" checked={snapshot.settings.gameLengths} disabled={pending.has('gameLengths')} onChange={(event) => run('gameLengths', () => api.updateSettings({ gameLengths: event.target.checked }))} />
      </div>
    </section>
  )
}

function SteamKey({ api, status, pending, run }: Pick<Props, 'api' | 'pending' | 'run'> & { status: StoreStatus }) {
  const [key, setKey] = useState('')
  const saving = pending.has('steamKey')
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const value = key.trim()
    setKey('')
    void run('steamKey', () => api.setSteamApiKey(value), 'Steam key saved.')
  }
  const form = (
    <>
      <ol className="steps card-text">
        <li>Open Steam’s key page in your browser, and sign in there if Steam asks.</li>
        <li>Enter any name as the domain, for example “localhost”, and create the key.</li>
        <li>Copy the key and paste it here.</li>
      </ol>
      <button type="button" className="button" disabled={pending.has('steamKeyPage')} onClick={() => run('steamKeyPage', () => api.openSteamKeyPage())}>Open Steam’s key page</button>
      <form className="inline-form" onSubmit={submit}>
        <input type="password" aria-label="Steam Web API key" placeholder="Steam Web API key" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} />
        <button type="submit" className="button primary" disabled={!key.trim() || saving}>{saving ? 'Checking' : 'Add key'}</button>
      </form>
      <p className="card-text">
        Adding a key reads the SteamID of the account that is signed in to Steam on this PC, so the key must belong to that account. The key is stored encrypted on this PC, is sent only to Steam, and is not shown again.
      </p>
    </>
  )
  if (status.connection !== 'connected') return form
  return (
    <details className="fallback">
      <summary>Use another key</summary>
      {form}
    </details>
  )
}
