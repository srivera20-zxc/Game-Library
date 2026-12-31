import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { isRefusal, type GameMods, type ModsState } from '../../../shared/mods'
import { isSetAside } from '../../../shared/extras'
import type { Game, LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { formatSize, gameCount, modCount, STORE_IDS, STORES } from '../format'
import { filterGames, NO_FILTERS } from '../library'
import { allMods, FIRST_GAMES, GAME_FILTERS, GAME_SORTS, listGames, loadMods, saveMods, toggle, type GameFilter, type GameSort, type GamesView, type ModsPrefs } from '../mods-view'
import type { Run } from '../useLibrary'
import { Cover } from './Cover'
import { Icon } from './Icon'
import { ModsOfGame, type GameTab } from './ModsOfGame'
import { Chips, FilterChip, SearchBox } from './ModParts'
import { NexusOffer, NexusSettings } from './NexusSettings'
import { Popover } from './Popup'
import { State } from './States'

export type ModsApi = Pick<LibraryApi, 'checkMods' | 'pickMod' | 'planMod' | 'addMod' | 'dropMod' | 'changeMods' | 'openModLink' | 'checkSaves' | 'backUpSaves' | 'answerMod' | 'findModPicture' | 'setNexusKey' | 'removeNexusKey' | 'changeNexus' | 'matchNexusGame' | 'findNexusGames' | 'findNexusMods' | 'readNexusMod' | 'downloadNexus' | 'retryNexus' | 'pickNexus' | 'checkNexusUpdates' | 'findNexusOrigins' | 'openNexusLink' | 'readOwnMod' | 'readModConflicts' | 'checkModHealth' | 'readPlugins' | 'changePlugins' | 'exportModSet' | 'importModSet' | 'findNexusCollections' | 'readNexusCollection'>

interface Props {
  api: ModsApi
  snapshot: LibrarySnapshot
  /** The game whose mods are open. Without one, the list of games shows. */
  gameId: string | undefined
  onGame: (id: string | undefined) => void
  onShow: (game: Game) => void
  now: number
  pending: ReadonlySet<string>
  run: Run
}

export function Mods({ api, snapshot, gameId, onGame, onShow, now, pending, run }: Props) {
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<'games' | 'settings'>('games')
  const [start, setStart] = useState<GameTab>('own')
  const last = useRef<string>(undefined)
  if (gameId) last.current = gameId
  const [prefs, setPrefs] = useState(loadMods)
  useEffect(() => saveMods(prefs), [prefs])
  const change = useCallback((next: (prefs: ModsPrefs) => ModsPrefs) => setPrefs(next), [])
  const open = (id: string | undefined, on: GameTab = 'own') => { setStart(on); onGame(id) }
  const offer = snapshot.nexus && <NexusOffer {...{ api, snapshot, pending, run }} onGame={(id) => open(id, 'own')} />
  if (gameId) return <ModsOfGame key={gameId} {...{ api, snapshot, gameId, onShow, pending, run, now, offer, start, prefs }} onPrefs={change} onBack={() => open(undefined)} onSettings={() => { setTab('settings'); open(undefined) }} />
  if (tab === 'settings' && snapshot.nexus) return (
    <main className="settings deals mods">
      <div className="deals-head"><div className="settings-head"><h1>Mods</h1></div><ListTabs tab={tab} onTab={setTab} /></div>
      <div className="deals-body">{offer}<NexusSettings {...{ api, pending, run }} nexus={snapshot.nexus} layout={prefs.layout} onLayout={(layout) => change((all) => ({ ...all, layout }))} /></div>
    </main>
  )
  return <GameList api={api} snapshot={snapshot} now={now} search={search} onSearch={setSearch} view={prefs.games} onView={(games) => change((all) => ({ ...all, games }))} came={last.current} onGame={open} top={offer} tabs={snapshot.nexus && <ListTabs tab={tab} onTab={setTab} />} />
}

const ListTabs = ({ tab, onTab }: { tab: 'games' | 'settings'; onTab: (tab: 'games' | 'settings') => void }) => (
  <div className="deal-tabs" role="group" aria-label="What to show">
    <button type="button" aria-pressed={tab === 'games'} onClick={() => onTab('games')}><Icon name="library" />Games</button>
    <button type="button" aria-pressed={tab === 'settings'} onClick={() => onTab('settings')}><Icon name="settings" />Settings</button>
  </div>
)

interface ListProps extends Pick<Props, 'api' | 'snapshot' | 'now'> {
  search: string
  onSearch: (text: string) => void
  view: GamesView
  onView: (view: GamesView) => void
  /** The game that the user comes back from. */
  came: string | undefined
  onGame: (id: string) => void
  top: ReactNode
  tabs: ReactNode
}

function GameList({ api, snapshot: { games, userData, mods, nexus }, now, search, onSearch, view, onView, came, onGame, top, tabs }: ListProps) {
  const [failed, setFailed] = useState<string>()
  const page = useRef<HTMLElement>(null)
  const installed = useMemo(() => games.filter((game) => game.installed && !isSetAside(game, userData[game.id])), [games, userData])
  const look = useRef(() => {
    api.checkMods().then((result) => setFailed(result.ok ? undefined : result.error), () => setFailed('Something went wrong. Try again.'))
  })
  useEffect(() => look.current(), [installed.map(({ id }) => id).join()])
  useEffect(() => page.current?.querySelector<HTMLElement>(`[data-game="${CSS.escape(came ?? '')}"]`)?.focus({ focusVisible: false }), [])

  const behind = nexus?.behind ?? NONE
  const found = useMemo(() => listGames(filterGames(installed, userData, { ...NO_FILTERS, search }, now), view, mods?.games ?? {}, behind), [installed, userData, search, now, view, mods?.games, behind])
  const has = ({ id }: Game): boolean => allMods(mods?.games[id]) > 0
  const isFiltered = view.filters.length > 0 || view.store !== 'any'
  const stores = STORE_IDS.filter((store) => installed.some((game) => game.store === store))
  const chips = [...view.filters.map((one) => ({ text: GAME_FILTERS[one], rest: { ...view, filters: view.filters.filter((other) => other !== one) } })), ...(view.store === 'any' ? [] : [{ text: STORES[view.store].name, rest: { ...view, store: 'any' as const } }])]
  const count = (one: GameFilter) => listGames(installed, { ...view, filters: [one] }, mods?.games ?? {}, behind).length
  const some = found.filter(has)
  const none = found.filter((game) => !has(game))
  const gone = isFiltered ? [] : (mods?.gone ?? []).filter(({ title }) => title.toLowerCase().includes(search.trim().toLowerCase()))
  const cards = (list: Game[]) => <ul className="mod-games">{list.map((game) => <li key={game.id}><GameCard game={game} text={summary(mods?.games[game.id])} updates={behind[game.id]} mods={mods?.games[game.id]} onOpen={() => onGame(game.id)} /></li>)}</ul>

  return (
    <main ref={page} className="settings deals mods">
      <div className="deals-head">
        <div className="settings-head">
          <h1>Mods</h1>
          <SearchBox label="Search installed games" value={search} onChange={onSearch} />
          <Popover label="Filters" className="button" content={(
            <div className="mod-filters">
              <h3>Show only</h3>
              <div className="chip-choice">{(Object.entries(GAME_FILTERS) as [GameFilter, string][]).map(([id, text]) => <FilterChip key={id} on={view.filters.includes(id)} count={count(id)} onClick={() => onView({ ...view, filters: toggle(view.filters, id) })}>{text}</FilterChip>)}</div>
              {stores.length > 1 && <><h3>Store</h3><div className="chip-choice">{stores.map((store) => <FilterChip key={store} on={view.store === store} onClick={() => onView({ ...view, store: view.store === store ? 'any' : store })}>{STORES[store].name}</FilterChip>)}</div></>}
            </div>
          )}><Icon name="filter" />Filters{chips.length > 0 && <span className="count-badge">{chips.length}</span>}</Popover>
          <select aria-label="Sort by" value={view.sort} onChange={({ target }) => onView({ ...view, sort: target.value as GameSort })}>{Object.entries(GAME_SORTS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>
        </div>
        {tabs ?? <p className="muted">Choose a game to see its mods, add one from a file, or turn mods on and off.</p>}
      </div>
      <div className="deals-body">
        {top}
        <Chips chips={chips} onChange={onView} onClear={() => onView({ ...FIRST_GAMES, sort: view.sort })} />
        {!mods ? (failed ? <State alert title="Your games could not be searched" text={failed}><button type="button" className="button primary" onClick={() => { setFailed(undefined); look.current() }}>Try again</button></State> : <State title="Looking for mods" />)
          : <>
            <Looking looking={mods.looking} />
            {installed.length === 0 && gone.length === 0 && <State title="No installed games" text="Install a game, and it shows here." />}
            {installed.length > 0 && found.length === 0 && gone.length === 0 && <State title="No games found" text={isFiltered ? 'No installed game fits this search and these filters.' : 'No installed game fits this search.'}><button type="button" className="button" onClick={() => { onSearch(''); onView({ ...FIRST_GAMES, sort: view.sort }) }}>Show all games</button></State>}
            {some.length > 0 && <section><h2>Games with mods <span className="muted">{some.length}</span></h2>{cards(some)}</section>}
            {gone.length > 0 && (
              <section>
                <h2>Not installed now <span className="muted">{gone.length}</span></h2>
                <p className="muted mod-hint">The app still has mods for these. Install the game again to use them.</p>
                <ul className="mod-games">
                  {gone.map(({ gameId, title, own, on }) => <li key={gameId}><GameCard game={games.find(({ id }) => id === gameId) ?? { id: gameId, title }} text={`${modCount(own)}${on > 0 ? `, ${on} still on` : ''}`} onOpen={() => onGame(gameId)} /></li>)}
                </ul>
              </section>
            )}
            {none.length > 0 && <section><h2>{some.length > 0 ? 'Other installed games' : 'Installed games'} <span className="muted">{none.length}</span></h2>{cards(none)}</section>}
          </>}
      </div>
    </main>
  )
}

const NONE: Record<string, number> = {}

function Looking({ looking }: { looking: ModsState['looking'] }) {
  if (!looking) return null
  return (
    <div className="measuring" data-busy={looking.waiting ? undefined : true}>
      <Icon name={looking.waiting ? 'clock' : 'sync'} />
      <p role="status">{looking.waiting ? 'Looking for mods waits until you close your game.' : 'Looking for mods in your games.'} <span className="muted">{gameCount(looking.left)} left</span></p>
    </div>
  )
}

/** One line about the mods of a game. */
function summary(mods: GameMods | undefined): string {
  if (!mods) return 'Not looked at yet'
  const parts = [
    mods.own > 0 && (mods.on === mods.own ? `${modCount(mods.own)} on` : mods.on === 0 ? `${modCount(mods.own)}, off` : `${mods.on} of ${mods.own} mods on`),
    mods.workshop > 0 && `${mods.workshop} from the Workshop`,
    mods.found > 0 && `${mods.found} in its folder`
  ].filter(Boolean)
  if (parts.length > 0) return parts.join(', ')
  switch (mods.block?.why) {
    case undefined: return 'No mods'
    case 'antiCheat': return 'Has an anti-cheat'
    case 'online': return 'Online game'
    case 'protected': return 'Protected by Windows'
    case 'gone':
    case 'unplugged': return 'Not there now'
    case 'elsewhere': return 'Its mods are under another name'
    default: return 'Cannot have mods here'
  }
}

function GameCard({ game, text, mods, updates, onOpen }: { game: Pick<Game, 'id' | 'title' | 'coverUrl'>; text: string; mods?: GameMods | undefined; updates?: number | undefined; onOpen: () => void }) {
  return (
    <button type="button" className="mod-game" data-game={game.id} title={`Mods of ${game.title}`} onClick={onOpen}>
      <Cover game={game} titled={false} />
      <span className="mod-game-words"><span className="deal-title">{game.title}</span><span className="muted" title={text}>{text}</span></span>
      {updates !== undefined && updates > 0 && <span className="count-badge" title={updates === 1 ? '1 update' : `${updates} updates`}>{updates}</span>}
      {mods?.problems ? <span className="mod-problem-count" title={mods.problems === 1 ? '1 mod has a problem' : `${mods.problems} mods have a problem`}><Icon name="warning" />{mods.problems}</span> : mods?.stuck ? <Icon name="warning" className="mod-warn" /> : isRefusal(mods?.block) && <Icon name="shield" />}
    </button>
  )
}

export const sizeLine = (files: number, bytes: number): string => `${files === 1 ? '1 file' : `${files.toLocaleString('en')} files`}, ${formatSize(bytes)}`
