import { useContext, useState } from 'react'
import type { AccountStore, HdrState, LibraryApi, LibrarySnapshot, SyncedStore, StoreStatus } from '../../../shared/types'
import { FOCUS_SHORTCUT } from '../../../shared/overlay'
import { MARKETS } from '../../../shared/markets'
import { THEMES, type Theme } from '../../../shared/themes'
import { capitalise, formatSince, STORES } from '../format'
import { summaryOf } from '../automations'
import type { Run } from '../useLibrary'
import { FocusApps } from './FocusApps'
import { Playtime } from './Playtime'
import { Appearance } from './Appearance'
import { CoverEffects } from './CoverEffects'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Category, More, PageContext, Part, Switch } from './SettingsParts'
import { Shortcut } from './Shortcut'
import { Startup } from './Startup'
import { Updates } from './Update'

const regionName = new Intl.DisplayNames('en', { type: 'region' })

const ABOUT: Record<SyncedStore, string> = {
  steam: 'With your own key, the app sees every game you own and your playtime.',
  epic: 'Reads the list that the Epic Games Launcher keeps on this PC. It is only as current as the launcher, so open that to update it.',
  xbox: 'Xbox games on this PC, and the PC Game Pass catalogue. The app cannot see whether your subscription is active.',
  gog: 'Games start through GOG Galaxy when you have it, and on their own when you do not.',
  ubisoft: 'Games that you already own on Steam or Epic show there, and not a second time here.',
  ea: 'Shows the games of the EA app. The EA Play catalogue is not part of it.',
  battlenet: 'Shows the games of Blizzard, and of others that Battle.net starts.'
}
const isAccount = (store: SyncedStore): store is AccountStore => ['gog', 'ubisoft', 'ea', 'battlenet'].includes(store)
const TITLES: Record<SyncedStore, string> = { steam: 'Steam', epic: 'Epic Games', xbox: 'PC Game Pass', gog: 'GOG', ubisoft: 'Ubisoft', ea: 'EA', battlenet: 'Battle.net' }

/** Other words that people search for. */
const WORDS: Partial<Record<SyncedStore, string>> = { steam: 'api key', xbox: 'microsoft region catalogue', battlenet: 'blizzard', ea: 'origin', ubisoft: 'uplay' }

const NONE: SyncedStore[] = []

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  pending: ReadonlySet<string>
  now: number
  run: Run
  /** On screen now, also when the choice is to match Windows. */
  theme: Theme
  /** The parts that the user opened or closed. */
  folds?: Record<string, boolean>
  onFold?: (id: string, open: boolean) => void
  onOverlay?: () => void
  onAutomations?: () => void
  onEmulators?: () => void
  onChangelog: () => void
  onUpdate: () => void
}
type PartProps = Pick<Props, 'api' | 'snapshot' | 'pending' | 'run'>

export function Settings({ api, snapshot, pending, now, run, theme, folds = {}, onFold = () => undefined, onOverlay, onAutomations, onEmulators, onChangelog, onUpdate }: Props) {
  const [search, setSearch] = useState('')
  const query = search.trim()
  const { settings, statuses, userData } = snapshot
  const hidden = settings.hiddenStores ?? NONE
  const shown = statuses.filter(({ store }) => !hidden.includes(store))
  const troubled = shown.filter(({ lastError, connection }) => lastError || connection === 'expired').map(({ store }) => TITLES[store])
  const usesHdr = snapshot.collections.some(({ hdr }) => hdr) || Object.values(userData).some(({ hdr }) => hdr)
  const more = { api, snapshot, pending, run }
  return (
    <main className="settings">
      <div className="settings-inner">
        <div className="settings-head">
          <h1>Settings</h1>
          <div className="search">
            <Icon name="search" />
            <input type="search" className="settings-search" aria-label="Search settings" placeholder="Search settings" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape' && search) { event.preventDefault(); setSearch('') } }} />
          </div>
        </div>
        <PageContext value={{ area: 'settings', query, isOpen: (id) => folds[id] === true, onFold }}>
          <div className={`categories ${query ? 'searching' : ''}`}>
            <Category id="appearance" title="Appearance" icon="palette" summary={settings.theme === 'system' ? 'Matches Windows' : THEMES[settings.theme ?? 'graphite'].name}>
              <Appearance api={api} settings={settings} shown={theme} run={run} />
              <CoverEffects api={api} snapshot={snapshot} run={run} />
              <Switch id="animatedArt" label="Moving pictures in game details" help="Plays a few silent seconds of the trailer at the top." words="animation video clip trailer" more="They come from Steam, also for games from other stores that Steam has. Each one downloads 1 to 3 MB. Games without a clip keep their picture." checked={settings.animatedArt !== false} disabled={pending.has('animatedArt')} onChange={(animatedArt) => run('animatedArt', () => api.updateSettings({ animatedArt }))} />
            </Category>
            <Category id="stores" title="Stores" icon="store" words="library sources accounts" warn={troubled.length > 0} summary={troubled.length > 0 ? `${troubled.join(', ')} ${troubled.length > 1 ? 'need' : 'needs'} attention` : `${shown.length + (settings.emulators === false ? 0 : 1)} of ${statuses.length + 1} on`}>
              <Part words="" className="part-note"><p>Turn a store off to hide its games. Nothing is deleted.</p></Part>
              {statuses.map((status) => (
                <StoreCard key={status.store} {...{ api, status, pending, now, run, hidden }}>
                  {status.store === 'xbox' && <Region {...more} />}
                  {status.store === 'steam' && <SteamKey {...{ api, status, pending, run }} />}
                </StoreCard>
              ))}
              <Part words="emulators console roms retro nintendo playstation sega" className="store">
                <div className="store-head">
                  <span className="store-fold emu-store">
                    <Icon name="controller" />
                    <span className="store-name">Emulators</span>
                    <span className="connection">{settings.emulators === false ? 'Off' : 'Your own console games'}</span>
                  </span>
                  <button type="button" className="button compact connect" onClick={onEmulators}>Open</button>
                  <input type="checkbox" role="switch" id="emulatorGames" aria-label="Show games for emulators" title={settings.emulators === false ? 'Show these games' : 'Hide these games'} checked={settings.emulators !== false} disabled={pending.has('emulatorsOn')} onChange={(event) => { const on = event.target.checked; run('emulatorsOn', () => api.updateSettings({ emulators: on })) }} />
                </div>
              </Part>
            </Category>
            <Category id="play" title="While you play" icon="play" summary={`Focus mode ${settings.focusMode ? 'on' : 'off'} · HDR ${usesHdr ? 'in use' : 'not used'}`}>
              <Focus {...more} />
              <Hdr {...more} />
              {snapshot.automations && (
                <Part words="automations scripts programs run before after a game script launch close bat ps1 powershell">
                  <div className="switch-row">
                    <div><h3>Automations</h3><p>Your own programs and scripts, before a game starts and after it closes. {snapshot.automations.list.length > 0 && `${summaryOf(snapshot.automations)}.`}</p></div>
                    <button type="button" className="button" aria-label="Open Automations" onClick={onAutomations}>Open</button>
                  </div>
                </Part>
              )}
              <Part words="performance overlay fps frame rate latency temperature">
                <div className="switch-row">
                  <div><h3>Performance overlay</h3><p>Has its own tab at the top.</p></div>
                  <button type="button" className="button" onClick={onOverlay}>Open</button>
                </div>
              </Part>
            </Category>
            <Category id="time" title="Playtime and length" icon="clock" summary={settings.countPlaytime === false ? 'Not counting' : 'Counting'}>
              <Playtime {...more} />
              <Switch id="gameLengths" label="Look up how long games take" help="Works it out from public Steam reviews." words="hours to beat duration" more="It uses the playtimes in the reviews of your games and of the Game Pass catalogue. Steam gets only its own number for each game, without your name or key. When this is off, the app asks for no reviews, and keeps the lengths it already has." checked={settings.gameLengths} disabled={pending.has('gameLengths')} onChange={(gameLengths) => run('gameLengths', () => api.updateSettings({ gameLengths }))} />
            </Category>
            <Category id="controller" title="Controller" icon="controller" summary={settings.controller === false ? 'Off' : 'On'}>
              <Switch id="controllerSupport" label="Use the app with a game controller" help="Works with Xbox and PlayStation controllers while this window is in front." words="gamepad joystick xbox playstation dualsense dualshock steam input" more="Move with the D-pad or the left stick, and scroll with the right one. The bottom of the window says what the buttons do. If one press counts twice, Steam also turns the controller into a keyboard and mouse: you can change that in Steam’s settings, under Controller, in the desktop layout." checked={settings.controller !== false} disabled={pending.has('controller')} onChange={(controller) => run('controller', () => api.updateSettings({ controller }))} />
            </Category>
            <Category id="startup" title="Startup and tray" icon="power" summary={[snapshot.startsWithWindows && 'Starts with Windows', settings.closeToTray !== false ? 'Stays in the tray' : 'Closes fully'].filter(Boolean).join(' · ')}>
              <Startup {...more} />
            </Category>
            {snapshot.version && (
              <Category id="about" title="About and updates" icon="info" summary={`Version ${snapshot.version}`}>
                <Part words="version changelog"><p>Game Library, version {snapshot.version}. <button type="button" className="link" onClick={onChangelog}>What’s new</button></p></Part>
                {snapshot.updates && <Updates {...more} onUpdate={onUpdate} />}
              </Category>
            )}
          </div>
          <p className="no-settings muted" role="status">Nothing matches “{query}”.</p>
        </PageContext>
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

export function StoreCard({ api, status, pending, now, run, hidden, children }: Pick<Props, 'api' | 'pending' | 'now' | 'run'> & { status: StoreStatus; hidden: SyncedStore[]; children?: React.ReactNode }) {
  const [asking, setAsking] = useState(false)
  const page = useContext(PageContext)
  const { store, connection } = status
  const shown = !hidden.includes(store)
  const open = shown && page.isOpen(`store:${store}`)
  const signedIn = connection === 'connected' || connection === 'expired'
  const connecting = pending.has(`connect:${store}`)
  const { name, launcher } = STORES[store]
  const syncing = status.syncing || pending.has(`sync:${store}`)
  return (
    <Part words={`${TITLES[store]} ${name} ${ABOUT[store]} ${WORDS[store] ?? ''} sync sign in connect`} className="store">
      <div className="store-head">
        <button type="button" className="store-fold" aria-expanded={open} aria-controls={`store-${store}-body`} disabled={!shown} onClick={() => page.onFold(`store:${store}`, !open)}>
          <Icon name="chevron" className="chevron" />
          <span className="store-name" id={`store-${store}`}>{TITLES[store]}</span>
          <span className={`connection ${shown ? connection : ''}`}>{syncing && shown ? 'Syncing' : shown ? connectionText(status) : 'Off'}</span>
        </button>
        {shown && isAccount(store) && connection !== 'connected' && <button type="button" className="button compact connect" disabled={connecting} onClick={() => setAsking(true)}>{connecting ? 'Waiting for sign-in' : signedIn ? 'Sign in again' : 'Connect'}</button>}
        <input type="checkbox" role="switch" aria-label={`Show ${TITLES[store]}`} title={shown ? 'Turn this store off' : 'Turn this store on'} checked={shown} disabled={pending.has('hiddenStores')} onChange={(event) => { const on = event.target.checked; run('hiddenStores', () => api.updateSettings({ hiddenStores: on ? hidden.filter((one) => one !== store) : [...hidden, store] })) }} />
      </div>
      {shown && status.lastError && <p className="card-error" role="alert">{status.lastError} Games from the last sync are still shown.</p>}
      {shown && (
        <div className="store-body" id={`store-${store}-body`} hidden={!open}>
          <p>{ABOUT[store]}</p>
          {!status.launcherInstalled && <p>{capitalise(launcher)} was not found on this PC.</p>}
          <div className="store-actions">
            <button type="button" className="button" disabled={syncing} onClick={() => run(`sync:${store}`, () => api.sync(store))}>{syncing ? 'Syncing' : 'Sync now'}</button>
            {signedIn && (
              <button type="button" className="button" disabled={pending.has(`disconnect:${store}`)} onClick={() => run(`disconnect:${store}`, () => (isAccount(store) ? api.disconnectStore(store) : api.disconnectSteam()), `${name} disconnected. The ${isAccount(store) ? 'saved sign-in' : 'key'} was deleted.`)}>Disconnect</button>
            )}
            <span className="muted">Last sync: {formatSince(status.lastSyncAt, now)}</span>
          </div>
          {children}
        </div>
      )}
      {asking && isAccount(store) && <ConnectDialog name={name} onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); void run(`connect:${store}`, () => api.connectStore(store)) }} />}
    </Part>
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

function Region({ api, snapshot, pending, run }: PartProps) {
  const { market, gamePassCatalogue, hasGamePass } = snapshot.settings
  const shown = gamePassCatalogue !== false
  const markets = [...new Set([...MARKETS, market])].map((code) => ({ code, name: regionName.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name))
  return (
    <>
      <div className="switch-row">
        <div>
          <label htmlFor="gamePassCatalogue">Show the Game Pass catalogue</label>
          <p id="gamePassCatalogue-help">Turn this off if you do not have Game Pass. Xbox games on this PC still show, and your Game Pass collections come back with it.</p>
        </div>
        <input type="checkbox" role="switch" id="gamePassCatalogue" aria-describedby="gamePassCatalogue-help" checked={shown} disabled={pending.has('gamePassCatalogue')} onChange={(event) => { const on = event.target.checked; run('gamePassCatalogue', () => api.updateSettings({ gamePassCatalogue: on })) }} />
      </div>
      {shown && (
        <div className="switch-row">
          <div>
            <label htmlFor="hasGamePass">I have Game Pass</label>
            <p id="hasGamePass-help">Games in Game Pass then show as free in Deals, with a button to install them.</p>
          </div>
          <input type="checkbox" role="switch" id="hasGamePass" aria-describedby="hasGamePass-help" checked={hasGamePass === true} disabled={pending.has('hasGamePass')} onChange={(event) => { const on = event.target.checked; run('hasGamePass', () => api.updateSettings({ hasGamePass: on })) }} />
        </div>
      )}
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

function Hdr({ api, snapshot, pending, run }: PartProps) {
  const { games, settings, hdr, userData } = snapshot
  const chosen = (on: boolean) => games.filter(({ id }) => userData[id]?.hdr === on).map(({ title }) => title).sort((a, b) => a.localeCompare(b)).join(', ')
  const lists = [
    ['Collections', snapshot.collections.filter((collection) => collection.hdr).map(({ name }) => name).join(', ')],
    ['Games', chosen(true)],
    ['Never for', chosen(false)]
  ].filter(([, names]) => names)
  return (
    <>
      <Part words="HDR games collections monitor display never">
        <h3>HDR</h3>
        {lists.length === 0 ? <p>No games use HDR yet.</p> : (
          <>
            <p>Play turns on HDR for these:</p>
            <dl className="hdr-lists">{lists.map(([label, names]) => <div key={label}><dt>{label}</dt><dd>{names}</dd></div>)}</dl>
          </>
        )}
        {hdr && <p>{HDR_TEXT[hdr.mainDisplay]}{hdr.turnedOn && hdr.mainDisplay === 'on' && ' This app turned it on.'}</p>}
        {hdr?.problem && <p className="card-error" role="alert">{hdr.problem}</p>}
        <More>To change which games use it, right-click an installed game, open its details, or use the switch at the top of a collection. HDR turns on only on your main monitor. The screen can go black for a moment.</More>
      </Part>
      <Switch id="hdrOffAfter" label="Turn HDR off after the game closes" help="HDR that was already on stays on." under checked={settings.hdrOffAfter} disabled={pending.has('hdrOffAfter')} onChange={(hdrOffAfter) => run('hdrOffAfter', () => api.updateSettings({ hdrOffAfter }))} />
    </>
  )
}

function Focus({ api, snapshot: { games, userData, settings, focusProblem }, pending, run }: PartProps) {
  const without = games.filter(({ id, installed }) => installed && userData[id]?.noFocus).map(({ title }) => title).sort((a, b) => a.localeCompare(b))
  const change = (focusShortcut: string) => void run('focusShortcut', () => api.updateSettings({ focusShortcut }))
  return (
    <>
      <Switch id="focusMode" label="Focus mode" help="Blacks out your other monitors while a game fills one." words="black dim screens displays" more="Works for installed games in your library. Switch to another window, with Alt + Tab for example, and the black goes away. Move the cursor onto a black monitor, and that one comes back until you leave it." checked={settings.focusMode === true} disabled={pending.has('focusMode')} onChange={(focusMode) => run('focusMode', () => api.updateSettings({ focusMode }))} />
      <Part words="focus mode shortcut keybind hotkey keyboard keys" className="under">
        <div className="switch-row"><Shortcut value={settings.focusShortcut ?? FOCUS_SHORTCUT} onChange={change} onRemove={() => change('')} /></div>
        {focusProblem && <p className="card-error" role="alert">{focusProblem}</p>}
      </Part>
      <FocusApps api={api} apps={settings.focusApps ?? []} run={run} />
      <Part words="focus mode exclude games never" className="under">
        <p>{without.length > 0 ? `Not used for ${without.join(', ')}.` : 'Used for every installed game.'} To change this for a game, right-click it or open its details.</p>
      </Part>
      <Switch id="focusFade" label="Fade in and out" help="Without it, the black comes and goes at once." words="focus mode animation smooth" under checked={settings.focusFade !== false} disabled={settings.focusMode !== true || pending.has('focusFade')} onChange={(focusFade) => run('focusFade', () => api.updateSettings({ focusFade }))} />
    </>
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
      <p className="muted">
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
