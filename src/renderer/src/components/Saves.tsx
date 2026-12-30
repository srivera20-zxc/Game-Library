import { useEffect, useMemo, useRef, useState } from 'react'
import { LIMITS, type Backup, type SavesChange, type SavesLink, type SavesState } from '../../../shared/saves'
import type { Game, LibrarySnapshot } from '../../../shared/types'
import { formatSize } from '../format'
import { ALL_BACKUPS, backupCount, BACKUP_SORTS, byDay, dayOf, figuresOf, formatBytes, formatWhen, groupBy, isEmpty, kindsOf, patternsOf, ROW_SORTS, rowsOf, showBackups, showRows, SHOWS, showsIn, usableIds, type BackupFilters, type BackupSort, type GameRow, type RowSort, type SaveAsking, type SavesApi, type SaveSorts, type SavesSection, type Show } from '../saves'
import type { Run } from '../useLibrary'
import { Cover } from './Cover'
import { Icon } from './Icon'
import { KeepSetting } from './KeepSetting'
import { Menu, type MenuItem } from './Popup'
import { BackupRow, Standing } from './SaveParts'
import { SavesOfGame } from './SavesOfGame'
import { State } from './States'

interface Props {
  api: SavesApi
  snapshot: LibrarySnapshot
  /** Missing: all games. */
  gameId: string | undefined
  sorts: SaveSorts
  onSorts: (sorts: SaveSorts) => void
  onGame: (id: string | undefined) => void
  onShow: (game: Game) => void
  onAsk: (asking: SaveAsking) => void
  now: number
  pending: ReadonlySet<string>
  run: Run
}

const SECTIONS: [SavesSection, string][] = [['games', 'Games'], ['backups', 'Backups'], ['settings', 'Settings']]
const SEARCHES: Partial<Record<SavesSection, string>> = { games: 'Search games', backups: 'Search games and notes' }

export function Saves(props: Props) {
  const { api, snapshot, gameId, sorts, onSorts, onGame, onAsk, now, pending, run } = props
  const state = snapshot.saves
  const [section, setSection] = useState<SavesSection>('games')
  const [search, setSearch] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [filters, setFilters] = useState(ALL_BACKUPS)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [failed, setFailed] = useState<string>()
  const [came, setCame] = useState<string>()
  const box = useRef<HTMLInputElement>(null)
  const page = useRef<HTMLElement>(null)
  const look = useRef(() => {
    api.checkSaves().then((result) => setFailed(result.ok ? undefined : result.error), () => setFailed('Something went wrong. Try again.'))
  })
  useEffect(() => { if (!gameId) look.current() }, [])
  useEffect(() => {
    if (gameId) setCame(gameId)
    else if (came) page.current?.querySelector<HTMLElement>(`[data-game="${CSS.escape(came)}"]`)?.focus({ focusVisible: false })
  }, [gameId])
  const rows = useMemo(() => (state ? rowsOf(state) : []), [state])

  const busy = pending.has('saves') || state?.work !== undefined
  const change = (wanted: SavesChange) => void run('saves', () => api.changeSaves(wanted))
  const follow = (link: SavesLink) => void run('savesLink', () => api.openSavesLink(link))
  const open = (next: SavesSection, patch?: Partial<BackupFilters>) => {
    setSection(next)
    setSearch('')
    setChosen(new Set())
    if (patch) setFilters({ ...ALL_BACKUPS, ...patch })
  }
  const blocks = state && <Blocks {...{ api, state, busy, run, change }} />
  const working = state?.work && <Working work={state.work} onStop={() => void run('stopSaves', () => api.stopSaves())} />
  if (gameId) return <>
    <SavesOfGame key={gameId} {...{ api, snapshot, rows, gameId, now, busy, run, onAsk, blocks, working }} onBack={() => onGame(undefined)} onGame={onGame} onShow={props.onShow} />
  </>

  const searchIn = SEARCHES[section]
  const more: MenuItem[] = state ? [
    { label: 'Look again', icon: 'sync', onSelect: () => look.current() },
    { label: 'Open the folder of the backups', icon: 'folder', onSelect: () => follow({ to: 'folder' }) },
    { label: 'Add a backup file', icon: 'plus', onSelect: () => void run('saves', () => api.addBackupFile()) }
  ] : []
  return (
    <main ref={page} className="settings deals mods saves">
      <div className="deals-head">
        <div className="settings-head">
          <h1>Saves</h1>
          {state && searchIn && (
            <div className="search">
              <Icon name="search" />
              <input ref={box} type="text" className="settings-search" aria-label={searchIn} placeholder={searchIn} maxLength={100} spellCheck={false} value={search} onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape' && search) { event.preventDefault(); setSearch('') } }} />
              {search && <button type="button" className="icon-button" aria-label="Clear search" title="Clear" onClick={() => { setSearch(''); box.current?.focus() }}><Icon name="close" /></button>}
            </div>
          )}
        </div>
        {state && (
          <div className="emu-bar">
            <div className="segmented words" role="group" aria-label="Part of this page">
              {SECTIONS.map(([id, label]) => (
                <button key={id} type="button" aria-pressed={section === id} onClick={() => open(id, {})}>
                  <span>{label}{id === 'backups' && state.backups.length > 0 && <span className="nav-count"> {state.backups.length.toLocaleString('en')}</span>}</span>
                </button>
              ))}
            </div>
            <span className="toolbar-gap" />
            <button type="button" className="button primary" disabled={busy || usableIds(state).length === 0} onClick={() => onAsk({ kind: 'all', ids: undefined })}><Icon name="save" />Back up all</button>
            <Menu label="More" items={more} />
          </div>
        )}
      </div>
      <div className="deals-body">
        {!state ? (failed ? <State alert title="Your saves could not be searched" text={failed}><button type="button" className="button primary" onClick={() => { setFailed(undefined); look.current() }}>Try again</button></State> : <State title="Looking for saves" />)
          : <>
            {blocks}
            {!state.seen && <FirstVisit state={state} busy={busy} onSeen={() => change({ do: 'seen' })} onFolder={() => void run('saves', () => api.pickSavesFolder())} onOff={() => change({ do: 'on', on: false })} />}
            {state.looking && (
              <div className="measuring" data-busy={state.looking.waiting ? undefined : true}>
                <Icon name={state.looking.waiting ? 'clock' : 'sync'} />
                <p role="status">{state.looking.waiting ? 'Looking for saves waits until you close your game.' : 'Looking for saves.'} <span className="muted">{state.looking.left.toLocaleString('en')} left</span></p>
              </div>
            )}
            {section === 'games' && <GameList {...{ state, rows, snapshot, now, busy, search, show, chosen }} sort={sorts.games} onSearch={setSearch} onShow={setShow} onSort={(games) => onSorts({ ...sorts, games })} onChoose={setChosen} onGame={onGame} onAsk={onAsk} />}
            {section === 'backups' && <BackupList {...{ api, state, now, busy, run, search, filters, chosen, onAsk, onGame }} sort={sorts.backups} onSort={(backups) => { onSorts({ ...sorts, backups }); setChosen(new Set()) }} onFilters={(patch) => { setFilters({ ...filters, ...patch }); setChosen(new Set()) }} onClear={() => { setFilters(ALL_BACKUPS); setSearch('') }} onChoose={setChosen} />}
            {section === 'settings' && <SavesSettings {...{ api, state, busy, run, change, onAsk }} onOpen={() => follow({ to: 'folder' })} />}
          </>}
      </div>
      {working}
    </main>
  )
}

const WORK_TEXT: Record<NonNullable<SavesState['work']>['for'], string> = { backup: 'Backing up', restore: 'Restoring', cloud: 'Waiting for the cloud', copy: 'Copying backups', check: 'Reading', note: 'Saving the note of' }

function Working({ work, onStop }: { work: NonNullable<SavesState['work']>; onStop: () => void }) {
  return (
    <div className="mod-work" role="status">
      <div className="save-work"><p title={work.title}>{WORK_TEXT[work.for]} {work.title}</p>{work.stops && <button type="button" className="link" onClick={onStop}>Stop</button>}</div>
      <progress max={Math.max(1, work.total)} value={work.total ? work.done : undefined} />
    </div>
  )
}

/** What the user has to know or decide before anything else. */
function Blocks({ api, state: { stuck, folder, old, over, on, seen, bytes, limitGb }, busy, run, change }: { api: SavesApi; state: SavesState; busy: boolean; run: Run; change: (change: SavesChange) => void }) {
  const choose = <button type="button" className="button" disabled={busy} onClick={() => void run('saves', () => api.pickSavesFolder())}>Choose folder</button>
  return (
    <>
      {stuck && (
        <div className="mod-block" role="alert">
          <Icon name="warning" />
          <div><h2>A restore of {stuck.title} was cut short</h2><p>{stuck.text}</p></div>
          <button type="button" className="button" disabled={busy} title="Keeps the files as they are now. Your saves from before the restore are in the list of backups." onClick={() => change({ do: 'giveUp' })}>Leave as it is</button>
          <button type="button" className="button primary" disabled={busy} onClick={() => change({ do: 'finish' })}>Put back</button>
        </div>
      )}
      {folder.standing === 'gone' && (
        <div className="mod-block" role="alert">
          <Icon name="warning" />
          <div><h2>The folder for backups is not there</h2><p>{folder.path} cannot be reached. Connect its drive, or choose another folder. Until then, nothing is backed up.</p></div>
          {choose}
        </div>
      )}
      {old && folder.standing !== 'gone' && (
        <div className="mod-block" role="status">
          <Icon name="folder" className="save-calm" />
          <div><h2>{backupCount(old.backups)} {old.backups === 1 ? 'is' : 'are'} still in the old folder</h2><p>They are in {old.path}. Copy them to the new folder to see them here. The old ones stay where they are.</p></div>
          <button type="button" className="button" disabled={busy} onClick={() => change({ do: 'forgetOld' })}>Leave them</button>
          <button type="button" className="button primary" disabled={busy} onClick={() => change({ do: 'copyOld' })}>Copy</button>
        </div>
      )}
      {over && (
        <div className="mod-block" role="status">
          <Icon name="drive" />
          <div><h2>Your backups take more than {limitGb} GB</h2><p>They take {formatSize(bytes)}. What is left are the last backup of each game and the ones you keep for good, and the app never deletes those by itself. Raise the limit in Settings, or delete some.</p></div>
        </div>
      )}
      {!on && seen && (
        <div className="mod-block" role="status">
          <Icon name="power" className="save-calm" />
          <div><h2>Nothing is backed up by itself</h2><p>You can still back up by hand.</p></div>
          <button type="button" className="button primary" disabled={busy} onClick={() => change({ do: 'on', on: true })}>Turn on</button>
        </div>
      )}
    </>
  )
}

function FirstVisit({ state: { folder }, busy, onSeen, onFolder, onOff }: { state: SavesState; busy: boolean; onSeen: () => void; onFolder: () => void; onOff: () => void }) {
  return (
    <section className="save-first">
      <h2>Your saves are backed up by themselves</h2>
      <p>After you close a game, the app copies its saves if they changed. It only reads them, and it waits while any game is open.</p>
      <div className="save-first-folder"><Icon name="folder" /><span className="mod-words"><span className="muted">Backups go to</span><span title={folder.path}>{folder.path}</span></span><button type="button" className="button" disabled={busy} onClick={onFolder}>Choose another</button></div>
      <p className="muted">Choose a folder in OneDrive, Google Drive or Dropbox to have them on your other PCs too. That app then uploads them.</p>
      <div className="save-buttons"><button type="button" className="button primary" disabled={busy} onClick={onSeen}>Got it</button><button type="button" className="button" disabled={busy} onClick={onOff}>Turn off</button></div>
    </section>
  )
}

interface GameListProps {
  state: SavesState
  rows: GameRow[]
  snapshot: LibrarySnapshot
  now: number
  busy: boolean
  search: string
  show: Show
  sort: RowSort
  chosen: ReadonlySet<string>
  onSearch: (search: string) => void
  onShow: (show: Show) => void
  onSort: (sort: RowSort) => void
  onChoose: (chosen: ReadonlySet<string>) => void
  onGame: (id: string) => void
  onAsk: (asking: SaveAsking) => void
}

function GameList({ state, rows, snapshot, now, busy, search, show, sort, chosen, onSearch, onShow, onSort, onChoose, onGame, onAsk }: GameListProps) {
  const [others, setOthers] = useState(false)
  const covers = useMemo(() => new Map(snapshot.games.map((game) => [game.id, game])), [snapshot.games])
  const full = rows.filter((row) => !isEmpty(row))
  const shown = showRows(full, show, sort, search)
  const empty = showRows(rows.filter(isEmpty), 'all', 'name', search)
  const figures = figuresOf(rows, state)
  const picked = shown.filter(({ game }) => chosen.has(game.id))
  const canBackUp = picked.filter(({ game }) => game.places.some(({ on, files }) => on && files > 0))
  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen)
    if (on) next.add(id)
    else next.delete(id)
    onChoose(next)
  }
  const isOpen = others || (search.trim() !== '' && shown.length === 0)
  return (
    <>
      <dl className="save-figures">
        <div><dt>Games with a backup</dt><dd>{figures.saved} <small>of {figures.games} with saves</small></dd></div>
        <div><dt>Backups</dt><dd>{state.backups.length.toLocaleString('en')} {state.bytes > 0 && <small>{formatBytes(state.bytes)}</small>}</dd></div>
        <div><dt>Last backup</dt><dd>{figures.last ? dayOf(figures.last, now) : 'None'} {figures.last && <small>{formatWhen(figures.last, now).split(', ').at(-1)}</small>}</dd></div>
        <div data-warns={figures.attention > 0 || undefined}><dt>Need attention</dt><dd>{figures.attention}</dd></div>
      </dl>
      {full.length > 0 && (
        <section>
          <div className="save-bar">
            <div className="chips" role="group" aria-label="Show">
              {(Object.entries(SHOWS) as [Show, string][]).map(([id, label]) => <button key={id} type="button" aria-pressed={show === id} onClick={() => onShow(id)}>{label} {full.filter((row) => showsIn(row, id)).length}</button>)}
            </div>
            <span className="toolbar-gap" />
            <select aria-label="Sort by" value={sort} onChange={({ target }) => onSort(target.value as RowSort)}>{Object.entries(ROW_SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          </div>
          {shown.length === 0 ? <div className="mod-empty"><p>{search ? 'No game with saves fits this search.' : show === 'attention' ? 'No game needs attention.' : show === 'waiting' ? 'Every game is up to date.' : 'No game is up to date yet.'}</p>{(search || show !== 'all') && <button type="button" className="button" onClick={() => { onSearch(''); onShow('all') }}>Show all</button>}</div> : <>
            <label className="save-all"><input type="checkbox" checked={picked.length === shown.length} onChange={({ target }) => onChoose(target.checked ? new Set(shown.map(({ game }) => game.id)) : new Set())} />{picked.length === 0 ? 'Select all' : `${picked.length} selected`}</label>
            <ul className="mod-list save-games">
              {shown.map((row) => {
                const { game, backups, bytes } = row
                return (
                  <li key={game.id} data-chosen={chosen.has(game.id) || undefined}>
                    <input type="checkbox" aria-label={`Select ${game.title}`} checked={chosen.has(game.id)} onChange={({ target }) => toggle(game.id, target.checked)} />
                    <button type="button" className="save-open" data-game={game.id} onClick={() => onGame(game.id)}>
                      {game.shared ? <span className="save-shared"><Icon name="controller" /></span> : <Cover game={covers.get(game.id) ?? game} titled={false} />}
                      <span className="mod-words"><span className="save-name"><span className="deal-title">{game.title}</span>{!game.installed && !game.shared && <span className="badge">Not installed</span>}{!game.on && <span className="badge">Off</span>}</span><Standing row={row} now={now} /></span>
                      <span className="save-count muted">{backups.length > 0 ? `${backupCount(backups.length)}, ${formatBytes(bytes)}` : 'No backups'}</span>
                      <Icon name="chevron" />
                    </button>
                  </li>
                )
              })}
            </ul>
          </>}
        </section>
      )}
      {full.length === 0 && !state.looking && <State title="No saves yet" text="The app found no saves of your installed games. Play one, or open a game below and add the folder of its saves." />}
      {empty.length > 0 && (
        <section>
          <button type="button" className="emu-fold" aria-expanded={isOpen} onClick={() => setOthers(!others)}><Icon name="chevron" className="chevron" />Games without saves here<span className="muted">{empty.length}</span></button>
          {isOpen && <>
            <p className="muted emu-hint">Open a game to add the folder of its saves yourself.</p>
            <ul className="mod-games">
              {empty.map((row) => (
                <li key={row.game.id}><button type="button" className="mod-game" data-game={row.game.id} onClick={() => onGame(row.game.id)}>
                  <Cover game={covers.get(row.game.id) ?? row.game} titled={false} />
                  <span className="mod-game-words"><span className="deal-title">{row.game.title}</span><Standing row={row} now={now} /></span>
                </button></li>
              ))}
            </ul>
          </>}
        </section>
      )}
      {picked.length > 0 && (
        <div className="leftover-bar">
          <p>{picked.length === 1 ? '1 game selected' : `${picked.length} games selected`}</p>
          <span className="toolbar-gap" />
          <button type="button" className="button" onClick={() => onChoose(new Set())}>Clear</button>
          <button type="button" className="button primary" disabled={busy || canBackUp.length === 0} onClick={() => onAsk({ kind: 'all', ids: canBackUp.map(({ game }) => game.id) })}><Icon name="save" />Back up</button>
        </div>
      )}
    </>
  )
}

interface BackupListProps {
  api: SavesApi
  state: SavesState
  now: number
  busy: boolean
  run: Run
  search: string
  filters: BackupFilters
  sort: BackupSort
  chosen: ReadonlySet<string>
  onSort: (sort: BackupSort) => void
  onFilters: (patch: Partial<BackupFilters>) => void
  onClear: () => void
  onChoose: (chosen: ReadonlySet<string>) => void
  onGame: (id: string) => void
  onAsk: (asking: SaveAsking) => void
}

const AT_ONCE = 100

function BackupList({ api, state: { backups }, now, busy, run, search, filters, sort, chosen, onSort, onFilters, onClear, onChoose, onGame, onAsk }: BackupListProps) {
  const [most, setMost] = useState(AT_ONCE)
  const games = useMemo(() => [...groupBy(backups, ({ gameId }) => gameId)].map(([id, all]) => ({ id, title: all[0]!.title, count: all.length })).sort((a, b) => a.title.localeCompare(b.title)), [backups])
  const shown = useMemo(() => showBackups(backups, filters, sort, search), [backups, filters, sort, search])
  const picked = shown.filter(({ id }) => chosen.has(id))
  const isFiltered = filters.gameId !== '' || filters.kind !== '' || search.trim() !== ''
  if (backups.length === 0) return <State title="No backups yet" text="They show here after you play, or when you select Back up all." />
  const row = (backup: Backup) => (
    <BackupRow key={backup.id} title {...{ backup, now, busy, api, run, onAsk }} chosen={chosen.has(backup.id)} onGame={() => onGame(backup.gameId)}
      onChoose={(on) => { const next = new Set(chosen); if (on) next.add(backup.id); else next.delete(backup.id); onChoose(next) }} />
  )
  const page = shown.slice(0, most)
  return (
    <>
      <div className="save-bar">
        <select aria-label="Game" value={filters.gameId} onChange={({ target }) => onFilters({ gameId: target.value })}><option value="">All games</option>{games.map(({ id, title, count }) => <option key={id} value={id}>{title} ({count})</option>)}</select>
        <select aria-label="Kind" value={filters.kind} onChange={({ target }) => onFilters({ kind: target.value as BackupFilters['kind'] })}><option value="">All kinds</option>{kindsOf(backups).map(([id, label, count]) => <option key={id} value={id}>{label} ({count})</option>)}</select>
        <select aria-label="Sort by" value={sort} onChange={({ target }) => onSort(target.value as BackupSort)}>{Object.entries(BACKUP_SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        {isFiltered && <button type="button" className="link" onClick={onClear}>Clear filters</button>}
        <span className="toolbar-gap" />
        <span className="muted">{backupCount(shown.length)}, {formatBytes(shown.reduce((sum, { bytes }) => sum + bytes, 0))}</span>
      </div>
      {shown.length === 0 ? <div className="mod-empty"><p>No backup fits.</p><button type="button" className="button" onClick={onClear}>Show all</button></div> : <>
        <label className="save-all"><input type="checkbox" checked={picked.length === shown.length} onChange={({ target }) => onChoose(target.checked ? new Set(shown.map(({ id }) => id)) : new Set())} />{picked.length === 0 ? 'Select all' : `${picked.length} selected`}</label>
        {sort === 'largest' ? <ul className="mod-list">{page.map(row)}</ul>
          : byDay(page, now).map(([day, list]) => <section key={day} className="save-day"><h2>{day}</h2><ul className="mod-list">{list.map(row)}</ul></section>)}
        {shown.length > most && <button type="button" className="button save-more" onClick={() => setMost(most + AT_ONCE)}>Show more</button>}
      </>}
      {picked.length > 0 && (
        <div className="leftover-bar">
          <p>{backupCount(picked.length)} selected <span className="muted">{formatBytes(picked.reduce((sum, { bytes }) => sum + bytes, 0))}</span></p>
          <span className="toolbar-gap" />
          <button type="button" className="button" onClick={() => onChoose(new Set())}>Clear</button>
          <button type="button" className="button danger" disabled={busy} onClick={() => onAsk({ kind: 'delete', backups: picked })}><Icon name="trash" />Delete</button>
        </div>
      )}
    </>
  )
}

function SavesSettings({ api, state, busy, run, change, onAsk, onOpen }: { api: SavesApi; state: SavesState; busy: boolean; run: Run; change: (change: SavesChange) => void; onAsk: (asking: SaveAsking) => void; onOpen: () => void }) {
  const { on, limitGb, emulated, ignore, folder, bytes } = state
  const [text, setText] = useState(() => ignore.join(', '))
  const wanted = patternsOf(text)
  const isChanged = wanted.join('\n') !== ignore.join('\n')
  return (
    <section className="save-settings">
      <div className="switch-row">
        <div><label htmlFor="saves-on">Back up by itself</label><p>After you close a game, if its saves changed. You can turn it off for a single game on its page.</p></div>
        <input type="checkbox" role="switch" id="saves-on" checked={on} disabled={busy} onChange={({ target }) => change({ do: 'on', on: target.checked })} />
      </div>
      <div className="save-setting">
        <h2>Folder for backups</h2>
        <div className="emu-place"><div><p className="save-path" title={folder.path}>{folder.path}</p><p className="muted">{[folder.standing === 'gone' ? 'Not there now' : folder.freeBytes !== undefined && `${formatSize(folder.freeBytes)} free`, folder.cloud && `${folder.cloud} uploads it`].filter(Boolean).join(', ') || 'Made with the first backup'}</p></div>
          <button type="button" className="button" disabled={folder.standing !== 'ready'} onClick={onOpen}>Open</button>
          <button type="button" className="button" disabled={busy} onClick={() => void run('saves', () => api.pickSavesFolder())}>Change</button>
          <button type="button" className="button" disabled={busy} onClick={() => onAsk({ kind: 'path' })}>Enter a path</button>
        </div>
        <p className="muted">In a folder of OneDrive, Google Drive or Dropbox, that app uploads your backups, and another PC with Game Library finds them there. {!folder.usual && <button type="button" className="link" disabled={busy} onClick={() => change({ do: 'usualFolder' })}>Use the usual folder</button>}</p>
      </div>
      <KeepSetting state={state} busy={busy} onKeep={(to) => change({ do: 'keep', to })} />
      <div className="switch-row">
        <div><label htmlFor="saves-limit">Space for all backups</label><p>They take {formatBytes(bytes)} now. Above the limit, the oldest go, but never the last one of a game.</p></div>
        <select id="saves-limit" value={limitGb} disabled={busy} onChange={({ target }) => change({ do: 'limit', to: Number(target.value) })}>{LIMITS.map((one) => <option key={one} value={one}>{one === 0 ? 'No limit' : `Up to ${one} GB`}</option>)}</select>
      </div>
      <div className="switch-row">
        <div><label htmlFor="saves-emulated">Saves of emulators</label><p>Memory cards and save files of the games in your Emulators tab.</p></div>
        <input type="checkbox" role="switch" id="saves-emulated" checked={emulated} disabled={busy} onChange={({ target }) => change({ do: 'emulated', on: target.checked })} />
      </div>
      <form className="save-setting" onSubmit={(event) => { event.preventDefault(); if (isChanged) change({ do: 'ignore', patterns: wanted }) }}>
        <h2><label htmlFor="saves-ignore">Files to leave out</label></h2>
        <textarea id="saves-ignore" rows={2} spellCheck={false} value={text} onChange={({ target }) => setText(target.value)} />
        <p className="muted">Names with commas between them. * stands for any letters, for example *.tmp. Sign-ins, browser data, programs, logs and crash reports are always left out.</p>
        {isChanged && <div className="save-buttons"><button type="submit" className="button primary" disabled={busy}>Save</button><button type="button" className="button" onClick={() => setText(ignore.join(', '))}>Cancel</button></div>}
      </form>
    </section>
  )
}
