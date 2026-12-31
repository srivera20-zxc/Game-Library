import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { StorageState } from '../../../shared/storage'
import type { Game, LibraryApi, LibrarySnapshot, StoreId, SyncedStore } from '../../../shared/types'
import { formatLastPlayed, formatSize, gameCount, STORE_IDS, storeLabel, STORES } from '../format'
import { driveUses, findRows, firstSort, formatPart, formatSpace, moveHelp, NO_SIZE, sortRows, storedRows, storeShares, type DriveUse, type Row, type RowSort, type SortBy } from '../storage'
import type { Run } from '../useLibrary'
import { Cover } from './Cover'
import { Dialog } from './Dialog'
import { Icon, type IconName } from './Icon'
import { Leftovers } from './Leftovers'
import { MakeRoom } from './MakeRoom'
import { State } from './States'

type Tab = 'drives' | 'room' | 'leftovers'
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'drives', label: 'Drives and games', icon: 'drive' },
  { id: 'room', label: 'Make room', icon: 'gauge' },
  { id: 'leftovers', label: 'Leftovers', icon: 'trash' }
]

export interface GameActions {
  isOpen: (game: Game) => boolean
  onShow: (game: Game) => void
  onUninstall: (game: Game) => void
  onMove: (game: Game) => void
}

interface Props extends Omit<GameActions, 'onMove'> {
  api: Pick<LibraryApi, 'checkStorage' | 'measureStorage' | 'findLeftovers' | 'openLeftover' | 'removeLeftovers' | 'openMover'>
  snapshot: LibrarySnapshot
  now: number
  pending: ReadonlySet<string>
  run: Run
}

export function Storage({ api, snapshot, now, pending, run, ...own }: Props) {
  const { games, userData, storage } = snapshot
  const [tab, setTab] = useState<Tab>('drives')
  const [search, setSearch] = useState('')
  const [picked, setLetter] = useState<string>()
  const [moving, setMoving] = useState<Game>()
  const [failed, setFailed] = useState<string>()
  const box = useRef<HTMLInputElement>(null)
  const page = useRef<HTMLElement>(null)
  // The user can uninstall in a store and come back.
  const installed = useMemo(() => games.filter((game) => game.installed).map(({ id }) => id).join(), [games])
  const look = useRef(() => {
    api.checkStorage().then((result) => setFailed(result.ok ? undefined : result.error), () => setFailed('Something went wrong. Try again.'))
  })
  useEffect(() => {
    look.current()
    window.addEventListener('focus', look.current)
    return () => window.removeEventListener('focus', look.current)
  }, [installed])
  const rows = useMemo(() => (storage ? storedRows(storage, games) : []), [storage, games])
  const uses = useMemo(() => (storage ? driveUses(storage, rows) : []), [storage, rows])
  /** The drive that the user is in. Missing: all of them. */
  const letter = uses.some(({ drive }) => drive.letter === picked) ? picked : undefined
  const actions: GameActions = { ...own, onMove: setMoving }
  const show = (next: Tab) => {
    setTab(next)
    page.current?.scrollTo(0, 0)
  }

  // One step back: to the drive, then to all drives, and only then out of the page.
  const stepBack = letter && tab === 'room' ? () => show('drives') : letter && tab === 'drives' ? () => setLetter(undefined) : undefined
  const latestBack = useRef(stepBack)
  latestBack.current = stepBack
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !latestBack.current || document.querySelector('dialog[open], [role="menu"]')) return
      event.preventDefault()
      latestBack.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    <main ref={page} className="settings deals storage">
      <div className="deals-head">
        <div className="settings-head">
          <h1>Storage</h1>
          {tab === 'drives' && (
            <div className="search">
              <Icon name="search" />
              <input ref={box} type="text" className="settings-search" aria-label="Search installed games" placeholder="Search installed games" maxLength={100} spellCheck={false} value={search} onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape' && search) { event.preventDefault(); setSearch('') } }} />
              {search && <button type="button" className="icon-button" aria-label="Clear search" title="Clear" onClick={() => { setSearch(''); box.current?.focus() }}><Icon name="close" /></button>}
            </div>
          )}
        </div>
        <div className="deal-tabs" role="group" aria-label="What to show">
          {TABS.map(({ id, label, icon }) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => id !== tab && show(id)}><Icon name={icon} />{label}</button>)}
        </div>
      </div>
      <div className="deals-body">
        {!storage ? (failed ? <State alert title="The drives could not be read" text={failed}><button type="button" className="button primary" onClick={() => { setFailed(undefined); look.current() }}>Try again</button></State> : <State title="Looking at your drives" />)
          : <>
            <Measuring storage={storage} onMeasure={(on) => void run('measure', () => api.measureStorage(on))} />
            {tab === 'drives' && <DrivesAndGames rows={rows} uses={uses} userData={userData} now={now} search={search} letter={letter} onLetter={setLetter} onRoom={(next) => { setLetter(next); show('room') }} onClear={() => { setSearch(''); setLetter(undefined) }} actions={actions} />}
            {tab === 'room' && <MakeRoom rows={rows} uses={uses} userData={userData} running={snapshot.running} now={now} letter={letter} onLetter={setLetter} actions={actions} />}
            {tab === 'leftovers' && <Leftovers leftovers={storage.leftovers} waiting={storage.measuring?.waiting === true} stopped={storage.stopped !== undefined} api={api} pending={pending} run={run} />}
          </>}
      </div>
      {moving && <MoveDialog game={moving} onOpen={(store) => void run('openMover', () => api.openMover(store))} onClose={() => setMoving(undefined)} />}
    </main>
  )
}

function Measuring({ storage: { measuring, stopped }, onMeasure }: { storage: StorageState; onMeasure: (on: boolean) => void }) {
  if (!measuring && !stopped) return null
  const left = (n: number) => `${n} ${n === 1 ? 'folder' : 'folders'} left`
  return (
    <div className="measuring" data-busy={measuring && !measuring.waiting ? true : undefined}>
      <Icon name={measuring && !measuring.waiting ? 'sync' : 'clock'} />
      <p role="status">{measuring
        ? measuring.waiting ? <>Measuring waits until you close your game. <span className="muted">{left(measuring.left)}</span></> : <>Measuring <strong>{measuring.name}</strong> <span className="muted">{left(measuring.left)}</span></>
        : <>Measuring stopped. <span className="muted">{left(stopped!)}</span></>}</p>
      <button type="button" className="button" onClick={() => onMeasure(!measuring)}>{measuring ? 'Stop' : 'Go on'}</button>
    </div>
  )
}

/** The parts of a drive, and what each one is. */
export function DriveBar({ use: { drive: { total }, stores, rest = 0 }, soon = 0 }: { use: DriveUse; soon?: number }) {
  if (!total) return null
  const part = (key: string, bytes: number, name: string) => bytes > 0 && <span key={key} data-store={key} style={{ width: `${(bytes / total) * 100}%` }} title={`${name}: ${formatSpace(bytes)}`} />
  return (
    <div className="drive-bar" aria-hidden="true">
      {stores.map(({ store, bytes }) => part(store, bytes, STORES[store].name))}
      {part('rest', rest, 'Other files')}
      {part('soon', soon, 'Free after this')}
    </div>
  )
}

function DriveCard({ use, chosen, onChoose, onRoom }: { use: DriveUse; chosen: boolean; onChoose: () => void; onRoom: () => void }) {
  const { drive: { letter, total, free }, games, stores, rest, unknown, full } = use
  const pick = chosen ? 'Show all drives' : games > 0 ? `Show ${gameCount(games)}` : 'Show this drive'
  return (
    <section className="drive" data-chosen={chosen || undefined} aria-label={`Drive ${letter}`} title={chosen ? 'Back to all drives' : `Show only drive ${letter}`}>
      <header>
        <Icon name="drive" />
        <h2>{letter}:</h2>
        {total === undefined ? <p className="muted">Not connected</p> : <p><strong>{formatSpace(free!)}</strong> <span className="muted">free of {formatSpace(total)}</span></p>}
      </header>
      {total === undefined
        ? <p className="muted">This drive is not there now. Connect it to see how full it is.</p>
        : <DriveBar use={use} />}
      {full && <p className="drive-full"><Icon name="warning" />Nearly full. Games may fail to update.</p>}
      <ul className="legend">
        {stores.filter(({ bytes }) => bytes > 0).map(({ store, bytes }) => <li key={store}><i data-store={store} />{STORES[store].name}<span>{formatSpace(bytes)}</span></li>)}
        {rest !== undefined && <li><i data-store="rest" />Other files<span>{formatSpace(rest)}</span></li>}
      </ul>
      {unknown > 0 && total !== undefined && <p className="muted drive-note">{gameCount(unknown)} without a size {unknown === 1 ? 'is' : 'are'} in Other files.</p>}
      <footer>
        {/* Covers the whole card. */}
        <button type="button" className="button drive-pick" aria-label={`Drive ${letter}: ${pick}`} aria-current={chosen || undefined} onClick={onChoose}>{pick}</button>
        {games > 0 && total !== undefined && <button type="button" className={`button ${full ? 'primary' : ''}`} title={`Find games to uninstall on ${letter}:`} onClick={onRoom}>Make room</button>}
      </footer>
    </section>
  )
}

interface DrivesProps {
  rows: Row[]
  uses: DriveUse[]
  userData: LibrarySnapshot['userData']
  now: number
  search: string
  letter: string | undefined
  onLetter: (letter: string | undefined) => void
  onRoom: (letter: string) => void
  onClear: () => void
  actions: GameActions
}

function DrivesAndGames({ rows, uses, userData, now, search, letter, onLetter, onRoom, onClear, actions }: DrivesProps) {
  const [wanted, setStore] = useState<StoreId>()
  const [sort, setSort] = useState<RowSort>(firstSort('size'))
  const [showHidden, setShowHidden] = useState(false)
  const here = useMemo(() => storeShares(rows, letter), [rows, letter])
  const stores = STORE_IDS.filter((id) => rows.some(({ game, stored }) => game.store === id && (!letter || stored.letter === letter)))
  // Another drive may have nothing from this store.
  const store = wanted && stores.includes(wanted) ? wanted : undefined
  const found = useMemo(() => sortRows(findRows(rows, { search, ...(letter && { letter }), ...(store && { store }) }), sort), [rows, search, letter, store, sort])
  // The user put these out of sight, so only their number shows.
  const hidden = found.filter(({ game }) => userData[game.id]?.hidden).length
  const shown = showHidden ? found : found.filter(({ game }) => !userData[game.id]?.hidden)
  const largest = Math.max(1, ...rows.map(({ stored }) => stored.bytes ?? 0))
  const total = shown.reduce((sum, { stored }) => sum + (stored.shared ? 0 : (stored.bytes ?? 0)), 0)
  const head = (by: SortBy, label: string) => (
    <th scope="col" className={`col-${by}`} aria-sort={sort.by === by ? (sort.down ? 'descending' : 'ascending') : undefined}>
      <button type="button" onClick={() => setSort(sort.by === by ? { by, down: !sort.down } : firstSort(by))}>{label}{sort.by === by && <Icon name="arrow" className={sort.down ? '' : 'up'} />}</button>
    </th>
  )
  if (rows.length === 0 && uses.length === 0) return <State title="No installed games" text="Install a game, and it shows here with the space it takes." />
  return (
    <>
      <div className="drives" data-picked={letter !== undefined || undefined}>{uses.map((use) => <DriveCard key={use.drive.letter} use={use} chosen={letter === use.drive.letter} onChoose={() => onLetter(letter === use.drive.letter ? undefined : use.drive.letter)} onRoom={() => onRoom(use.drive.letter)} />)}</div>
      <div className="deal-bar">
        {letter && <button type="button" className="button" onClick={() => onLetter(undefined)}><Icon name="chevron" className="left" />All drives</button>}
        <h2>{letter ? `Drive ${letter}:` : 'All drives'}</h2>
        <p role="status"><strong>{gameCount(shown.length)}</strong> <span className="muted">{formatSpace(total)}</span></p>
        <span className="toolbar-gap" />
        <select aria-label="Drive" data-chosen={letter !== undefined} value={letter ?? ''} onChange={({ target }) => onLetter(target.value || undefined)}>
          <option value="">Every drive</option>
          {uses.map(({ drive }) => <option key={drive.letter} value={drive.letter}>{drive.letter}:</option>)}
        </select>
        <select aria-label="Store" data-chosen={store !== undefined} value={store ?? ''} onChange={({ target }) => setStore((target.value || undefined) as StoreId | undefined)}>
          <option value="">Every store</option>
          {stores.map((id) => <option key={id} value={id}>{STORES[id].name}</option>)}
        </select>
      </div>
      {here.length > 0 && (
        <ul className="legend shares" aria-label={letter ? `Space for games on drive ${letter}, by store` : 'Space for games, by store'}>
          {here.map(({ store, bytes, part }) => <li key={store}><i data-store={store} />{STORES[store].name}<strong>{formatPart(part)}</strong><span>{formatSpace(bytes)}</span></li>)}
        </ul>
      )}
      {shown.length === 0
        ? <State title={letter && !search && !store && hidden === 0 ? `No games on ${letter}:` : 'No games found'} text={hidden > 0 ? 'Only games that you hid fit this.' : 'No installed game fits this.'}><button type="button" className="button" onClick={() => { setStore(undefined); onClear() }}>Show all games</button></State>
        : (
          <table className="space">
            <thead><tr>{head('title', 'Game')}{head('store', 'Store')}{head('drive', 'Drive')}{head('played', 'Last played')}{head('size', 'Size')}<th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {shown.map(({ game, stored }) => (
                <tr key={game.id}>
                  <td className="col-title"><GameName game={game} onShow={actions.onShow} /></td>
                  <td>{storeLabel(game)}</td>
                  <td>{stored.letter ? `${stored.letter}:` : <span className="muted">Not known</span>}</td>
                  <td className="muted">{formatLastPlayed(game, now)}</td>
                  <td className="col-size">
                    {stored.bytes === undefined ? <span className="muted" title={NO_SIZE[stored.why ?? 'waiting'][1]}>{NO_SIZE[stored.why ?? 'waiting'][0]}</span>
                      : <><span>{formatSize(stored.bytes)}{stored.shared && <small className="muted" title="Its files are in the folder of another game, which already counts them"> shared</small>}</span><i aria-hidden="true"><b data-store={game.store} style={{ width: `${(stored.bytes / largest) * 100}%` }} /></i></>}
                  </td>
                  <td className="col-do"><RowActions game={game} actions={actions} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      {hidden > 0 && <p className="muted storage-end">{gameCount(hidden)} that you hid {hidden === 1 ? 'is' : 'are'} not in the list. <button type="button" className="link" onClick={() => setShowHidden(true)}>Show {hidden === 1 ? 'it' : 'them'}</button></p>}
    </>
  )
}

export const GameName = ({ game, onShow, children }: { game: Game; onShow: (game: Game) => void; children?: ReactNode }) => (
  <button type="button" className="game-name" title={`Show ${game.title}`} onClick={() => onShow(game)}>
    <Cover game={game} titled={false} />
    <span><span className="deal-title">{game.title}</span>{children}</span>
  </button>
)

export function RowActions({ game, actions }: { game: Game; actions: GameActions }) {
  if (actions.isOpen(game)) return <span className="muted">Open now</span>
  return (
    <span className="row-actions">
      <button type="button" className="button" aria-label={`Move ${game.title} to another drive`} onClick={() => actions.onMove(game)}>Move</button>
      {/* No store can uninstall what the user added. */}
      {game.store !== 'other' && game.store !== 'emulator' && <button type="button" className="button" aria-label={`Uninstall ${game.title}`} onClick={() => actions.onUninstall(game)}>Uninstall</button>}
    </span>
  )
}

function MoveDialog({ game, onOpen, onClose }: { game: Game; onOpen: (store: SyncedStore) => void; onClose: () => void }) {
  const { how, opens } = moveHelp(game)
  const { store } = game
  return (
    <Dialog title={`Move ${game.title}`} confirm={opens ? `Open ${opens}` : 'Close'} readOnly={!opens} plain={!opens} onClose={onClose} onConfirm={() => { if (opens && store !== 'other' && store !== 'emulator') onOpen(store); onClose() }}>
      <div className="paragraphs">{how.map((text) => <p key={text}>{text}</p>)}</div>
    </Dialog>
  )
}
