import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { isRefusal, type GameMods, type ModsState } from '../../../shared/mods'
import { isSetAside } from '../../../shared/extras'
import type { Game, LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { formatSize, gameCount, modCount } from '../format'
import { compareNames, filterGames, NO_FILTERS } from '../library'
import type { Run } from '../useLibrary'
import { Cover } from './Cover'
import { Icon } from './Icon'
import { ModsOfGame, type GameTab } from './ModsOfGame'
import { NexusOffer, NexusSettings } from './NexusSettings'
import { State } from './States'

export type ModsApi = Pick<LibraryApi, 'checkMods' | 'pickMod' | 'planMod' | 'addMod' | 'dropMod' | 'changeMods' | 'openModLink' | 'checkSaves' | 'backUpSaves' | 'answerMod' | 'findModPicture' | 'setNexusKey' | 'removeNexusKey' | 'changeNexus' | 'matchNexusGame' | 'findNexusGames' | 'findNexusMods' | 'readNexusMod' | 'downloadNexus' | 'retryNexus' | 'pickNexus' | 'checkNexusUpdates' | 'findNexusOrigins' | 'openNexusLink'>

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
  const open = (id: string | undefined, on: GameTab = 'own') => { setStart(on); onGame(id) }
  const offer = snapshot.nexus && <NexusOffer {...{ api, snapshot, pending, run }} onGame={(id) => open(id, 'own')} />
  if (gameId) return <ModsOfGame key={gameId} {...{ api, snapshot, gameId, onShow, pending, run, now, offer, start }} onBack={() => open(undefined)} onSettings={() => { setTab('settings'); open(undefined) }} />
  if (tab === 'settings' && snapshot.nexus) return (
    <main className="settings deals mods">
      <div className="deals-head"><div className="settings-head"><h1>Mods</h1></div><ListTabs tab={tab} onTab={setTab} /></div>
      <div className="deals-body">{offer}<NexusSettings {...{ api, pending, run }} nexus={snapshot.nexus} /></div>
    </main>
  )
  return <GameList api={api} snapshot={snapshot} now={now} search={search} onSearch={setSearch} came={last.current} onGame={open} top={offer} tabs={snapshot.nexus && <ListTabs tab={tab} onTab={setTab} />} />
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
  /** The game that the user comes back from. */
  came: string | undefined
  onGame: (id: string) => void
  top: ReactNode
  tabs: ReactNode
}

function GameList({ api, snapshot: { games, userData, mods }, now, search, onSearch, came, onGame, top, tabs }: ListProps) {
  const [failed, setFailed] = useState<string>()
  const box = useRef<HTMLInputElement>(null)
  const page = useRef<HTMLElement>(null)
  const installed = useMemo(() => games.filter((game) => game.installed && !isSetAside(game, userData[game.id])).sort((a, b) => compareNames(a.title, b.title)), [games, userData])
  const look = useRef(() => {
    api.checkMods().then((result) => setFailed(result.ok ? undefined : result.error), () => setFailed('Something went wrong. Try again.'))
  })
  useEffect(() => look.current(), [installed.map(({ id }) => id).join()])
  useEffect(() => page.current?.querySelector<HTMLElement>(`[data-game="${CSS.escape(came ?? '')}"]`)?.focus({ focusVisible: false }), [])

  const found = useMemo(() => filterGames(installed, userData, { ...NO_FILTERS, search }, now), [installed, userData, search, now])
  const has = ({ id }: Game): boolean => { const one = mods?.games[id]; return one !== undefined && one.own + one.workshop + one.found > 0 }
  const some = found.filter(has)
  const none = found.filter((game) => !has(game))
  const gone = (mods?.gone ?? []).filter(({ title }) => title.toLowerCase().includes(search.trim().toLowerCase()))
  const cards = (list: Game[]) => <ul className="mod-games">{list.map((game) => <li key={game.id}><GameCard game={game} text={summary(mods?.games[game.id])} mods={mods?.games[game.id]} onOpen={() => onGame(game.id)} /></li>)}</ul>

  return (
    <main ref={page} className="settings deals mods">
      <div className="deals-head">
        <div className="settings-head">
          <h1>Mods</h1>
          <div className="search">
            <Icon name="search" />
            <input ref={box} type="text" className="settings-search" aria-label="Search installed games" placeholder="Search installed games" maxLength={100} spellCheck={false} value={search} onChange={(event) => onSearch(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Escape' && search) { event.preventDefault(); onSearch('') } }} />
            {search && <button type="button" className="icon-button" aria-label="Clear search" title="Clear" onClick={() => { onSearch(''); box.current?.focus() }}><Icon name="close" /></button>}
          </div>
        </div>
        {tabs ?? <p className="muted">Choose a game to see its mods, add one from a file, or turn mods on and off.</p>}
      </div>
      <div className="deals-body">
        {top}
        {!mods ? (failed ? <State alert title="Your games could not be searched" text={failed}><button type="button" className="button primary" onClick={() => { setFailed(undefined); look.current() }}>Try again</button></State> : <State title="Looking for mods" />)
          : <>
            <Looking looking={mods.looking} />
            {installed.length === 0 && gone.length === 0 && <State title="No installed games" text="Install a game, and it shows here." />}
            {installed.length > 0 && found.length === 0 && gone.length === 0 && <State title="No games found" text="No installed game fits this search."><button type="button" className="button" onClick={() => onSearch('')}>Show all games</button></State>}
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

function GameCard({ game, text, mods, onOpen }: { game: Pick<Game, 'id' | 'title' | 'coverUrl'>; text: string; mods?: GameMods | undefined; onOpen: () => void }) {
  return (
    <button type="button" className="mod-game" data-game={game.id} title={`Mods of ${game.title}`} onClick={onOpen}>
      <Cover game={game} titled={false} />
      <span className="mod-game-words"><span className="deal-title">{game.title}</span><span className="muted" title={text}>{text}</span></span>
      {mods?.stuck ? <Icon name="warning" className="mod-warn" /> : isRefusal(mods?.block) && <Icon name="shield" />}
    </button>
  )
}

export const sizeLine = (files: number, bytes: number): string => `${files === 1 ? '1 file' : `${files.toLocaleString('en')} files`}, ${formatSize(bytes)}`
