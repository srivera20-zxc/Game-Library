import { useEffect, useMemo, useRef, useState } from 'react'
import { EMULATOR_KINDS, knownOf, systemName, type EmulatedGame, type Emulator, type EmulatorChange, type EmulatorLink, type EmulatorsState, type GameFolder, type Picked, type SystemId } from '../../../shared/emulators'
import type { Game, LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { ALL_GAMES, countPlayed, findProblems, folderName, GAME_SORTS, gameChoices, gameLine, playerOf, showGames, STANDING_TEXT, standingOf, systemsInUse, systemsText, type Fix, type GameFilters, type Problem, type Section } from '../emulators'
import { formatPlaytime, formatSince, formatSize, gameCount } from '../format'
import { compareNames } from '../library'
import type { Run } from '../useLibrary'
import { Cover } from './Cover'
import { AddEmulator, AddFolder, EditEmulator, EditFolder, errorOf, OwnSystems, RemoveEmulator, type GamePart } from './EmulatorDialogs'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Menu, type MenuItem } from './Popup'
import { State } from './States'

export type EmulatorsApi = Pick<LibraryApi, 'checkEmulators' | 'pickForEmulators' | 'addForEmulators' | 'changeEmulators' | 'openEmulatorLink' | 'updateSettings'>

interface Props {
  api: EmulatorsApi
  snapshot: LibrarySnapshot
  now: number
  pending: ReadonlySet<string>
  run: Run
  onPlay: (game: Game) => void
  onShow: (game: Game) => void
  onFavourite: (game: Game) => void
  onEdit: (id: string, part: GamePart) => void
}

type Asking =
  | { kind: 'add'; picked: Picked }
  | { kind: 'emulator'; id: string }
  | { kind: 'folder'; id: string }
  | { kind: 'removeEmulator'; id: string }
  | { kind: 'removeFolder'; id: string }
  | { kind: 'systems' }

const SECTIONS: [Section, string][] = [['emulators', 'Emulators'], ['folders', 'Folders'], ['games', 'Games'], ['check', 'Check']]
const SEARCHES: Partial<Record<Section, string>> = { emulators: 'Search emulators', games: 'Search these games' }

export function Emulators({ api, snapshot, now, pending, run, onPlay, onShow, onFavourite, onEdit }: Props) {
  const state = snapshot.emulators
  const [section, setSection] = useState<Section>('emulators')
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(ALL_GAMES)
  const [asking, setAsking] = useState<Asking>()
  const [failed, setFailed] = useState<string>()
  const box = useRef<HTMLInputElement>(null)
  const look = useRef((again: boolean) => {
    api.checkEmulators(again).then((result) => setFailed(errorOf(result)), () => setFailed('Something went wrong. Try again.'))
  })
  useEffect(() => look.current(false), [])
  const problems = useMemo(() => (state ? findProblems(state) : []), [state])
  const close = () => setAsking(undefined)

  const change = (wanted: EmulatorChange) => void run(`emulators:${wanted.kind}`, () => api.changeEmulators(wanted))
  const save = async (wanted: EmulatorChange) => {
    const problem = errorOf(await api.changeEmulators(wanted))
    if (problem === undefined && wanted.kind !== 'addSystem') close()
    return problem
  }
  const follow = (link: EmulatorLink) => void run(`emulators:link`, () => api.openEmulatorLink(link))
  const pick = (what: 'emulator' | 'folder' | 'file', token?: string) => void run('emulators:pick', async () => {
    const answer = await api.pickForEmulators(what, token)
    if (answer.ok && answer.picked) setAsking({ kind: 'add', picked: answer.picked })
    return answer
  })
  const open = (next: Section, patch?: Partial<GameFilters>) => {
    setSection(next)
    setSearch('')
    if (patch) setFilters({ ...ALL_GAMES, ...patch })
  }
  const fix = (wanted: Fix) => {
    if ('change' in wanted) change(wanted.change)
    else if ('edit' in wanted) setAsking({ kind: 'emulator', id: wanted.edit })
    else if ('folder' in wanted) setAsking({ kind: 'folder', id: wanted.folder })
    else if ('section' in wanted) open(wanted.section, { system: wanted.system ?? '' })
    else if ('look' in wanted) look.current(true)
    else pick('emulator')
  }
  const picking = pending.has('emulators:pick')
  const isFirst = state !== undefined && state.emulators.length === 0 && state.folders.length === 0
  const emulator = asking && 'id' in asking ? state?.emulators.find(({ id }) => id === asking.id) : undefined
  const folder = asking && 'id' in asking ? state?.folders.find(({ id }) => id === asking.id) : undefined
  const more: MenuItem[] = state ? [
    { label: 'Your own systems', icon: 'controller', onSelect: () => setAsking({ kind: 'systems' }) },
    { label: 'Export setup', icon: 'open', onSelect: () => change({ kind: 'export' }) },
    { label: 'Import setup', icon: 'installed', onSelect: () => change({ kind: 'import' }) },
    ...(state.unpacked ? [{ label: `Clear unpacked games (${formatSize(state.unpacked)})`, icon: 'trash' as const, onSelect: () => change({ kind: 'clearUnpacked' }) }] : [])
  ] : []
  const searchIn = SEARCHES[section]

  return (
    <main className="settings deals mods emulators">
      <div className="deals-head">
        <div className="settings-head">
          <h1>Emulators</h1>
          {state && !isFirst && searchIn && (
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
                <button key={id} type="button" aria-pressed={section === id} onClick={() => open(id)}>
                  <span>{label}{id === 'games' && state.games.length > 0 && <span className="nav-count"> {state.games.length.toLocaleString('en')}</span>}{id === 'check' && problems.length > 0 && <span className="count-badge">{problems.length}</span>}</span>
                </button>
              ))}
            </div>
            <span className="toolbar-gap" />
            {(section === 'emulators' || section === 'folders') && !isFirst && <button type="button" className="button" disabled={state.looking !== undefined} onClick={() => look.current(true)}><Icon name="sync" />Look again</button>}
            {section === 'folders' && !isFirst && <button type="button" className="button" disabled={picking} onClick={() => pick('file')}>Add one file</button>}
            {section === 'folders' && <button type="button" className="button primary" disabled={picking} onClick={() => pick('folder')}><Icon name="plus" />Add folder</button>}
            {section === 'emulators' && !isFirst && <button type="button" className="button primary" disabled={picking} onClick={() => pick('emulator')}><Icon name="plus" />Add emulator</button>}
            <Menu label="More" items={more} />
          </div>
        )}
      </div>
      <div className="deals-body">
        {!state ? (failed ? <State alert title="This did not work" text={failed}><button type="button" className="button primary" onClick={() => { setFailed(undefined); look.current(true) }}>Try again</button></State> : <State title="Looking for emulators" />)
          : <>
            <Looking state={state} onStop={() => change({ kind: 'stop' })} />
            {snapshot.settings.emulators === false && (
              <div className="mod-block" role="status">
                <Icon name="hidden" />
                <div><h2>These games are not in your library</h2><p>You turned them off in Settings, under Stores. Your folders and choices are still here.</p></div>
                <button type="button" className="button primary" onClick={() => void run('emulatorsOn', () => api.updateSettings({ emulators: true }))}>Turn on</button>
              </div>
            )}
            {section === 'emulators' && (isFirst
              ? <FirstVisit looking={state.looking !== undefined} picking={picking} onPick={pick} />
              : <EmulatorList state={state} search={search} run={change} onFollow={follow} onAsk={setAsking} onGames={(system) => open('games', { system })} />)}
            {section === 'folders' && <Folders state={state} now={now} picking={picking} onPick={pick} run={change} onFollow={follow} onAsk={setAsking} onGames={() => open('games')} />}
            {section === 'games' && (state.games.length === 0
              ? <State title="No games yet" text={state.folders.length > 0 ? 'Nothing in your folders looks like a game for a system that the app knows.' : 'Add a folder with your own games, and they show here and in your library.'}><button type="button" className="button primary" onClick={() => open('folders')}>Go to folders</button></State>
              : <GameList {...{ state, snapshot, filters, search, now, onPlay, onShow, onFavourite, onEdit }} onFilters={(patch) => setFilters({ ...filters, ...patch })} onClear={() => { setFilters(ALL_GAMES); setSearch('') }} onChange={change} onFollow={follow} />)}
            {section === 'check' && <Check state={state} problems={problems} onFix={fix} onChange={change} />}
          </>}
      </div>
      {state && asking?.kind === 'add' && asking.picked.what === 'emulator' && <AddEmulator state={state} picked={asking.picked} onClose={close} onSave={async (choice) => {
        const problem = errorOf(await api.addForEmulators(asking.picked.token, choice))
        if (problem === undefined) { close(); open('emulators') }
        return problem
      }} />}
      {state && asking?.kind === 'add' && asking.picked.what !== 'emulator' && <AddFolder state={state} picked={asking.picked} onClose={close} onSave={async (choice) => {
        const problem = errorOf(await api.addForEmulators(asking.picked.token, choice))
        if (problem === undefined) { close(); open('folders') }
        return problem
      }} />}
      {state && asking?.kind === 'emulator' && emulator && <EditEmulator key={emulator.file} state={state} emulator={emulator} onSave={save} onChange={change} onLink={follow} onClose={close} />}
      {state && asking?.kind === 'folder' && folder && <EditFolder state={state} folder={folder} onSave={save} onClose={close} />}
      {state && asking?.kind === 'systems' && <OwnSystems key={state.systems.length} state={state} onSave={save} onRemove={(id) => change({ kind: 'removeSystem', id })} onClose={close} />}
      {state && asking?.kind === 'removeEmulator' && emulator && <RemoveEmulator state={state} emulator={emulator} games={countPlayed(state).get(emulator.id) ?? 0} onConfirm={() => { close(); change({ kind: 'removeEmulator', id: emulator.id }) }} onClose={close} />}
      {state && asking?.kind === 'removeFolder' && folder && (
        <Dialog danger title={`Remove ${folderName(folder)}?`} confirm="Remove" onClose={close} onConfirm={() => { close(); change({ kind: 'removeFolder', id: folder.id }) }}>
          <p>{gameCount(state.games.filter((game) => game.folder === folder.id).length)} will leave your library. The files stay where they are. If you add the folder again, their hours, collections and choices come back.</p>
        </Dialog>
      )}
    </main>
  )
}

function Looking({ state: { looking, unpacking, games }, onStop }: { state: EmulatorsState; onStop: () => void }) {
  if (unpacking) return <div className="measuring" data-busy><Icon name="sync" /><p role="status">Unpacking {games.find(({ id }) => id === unpacking)?.title ?? 'a game'}. It starts right after.</p></div>
  if (!looking) return null
  const { for: what, done, total, waiting } = looking
  return (
    <div className="measuring" data-busy={waiting ? undefined : true}>
      <Icon name={waiting ? 'clock' : 'sync'} />
      <p role="status">{waiting ? 'Looking waits until you close your game.' : { emulators: 'Looking for emulators.', games: 'Looking in your folders.', copies: 'Comparing files.' }[what]}{total !== undefined && total > 1 && <span className="muted">{(done ?? 0).toLocaleString('en')} of {total.toLocaleString('en')}</span>}</p>
      <button type="button" className="button" onClick={onStop}>Stop</button>
    </div>
  )
}

function FirstVisit({ looking, picking, onPick }: { looking: boolean; picking: boolean; onPick: (what: 'emulator' | 'folder') => void }) {
  return (
    <div className="emu-first">
      <span className="emu-first-icon"><Icon name="controller" /></span>
      <h2>Play your console games from your library</h2>
      <p>{looking ? 'Looking for emulators on this PC.' : 'No emulator was found on this PC. If you have one in another folder, choose its program.'}</p>
      <ol>
        <li><strong>Add an emulator</strong><span>The app finds the well-known ones by itself. You can add any other.</span></li>
        <li><strong>Add a folder with your games</strong><span>Use your own copies. The app only reads the folder.</span></li>
        <li><strong>Play</strong><span>They show in your library with playtime, collections, HDR and the rest.</span></li>
      </ol>
      <div className="state-actions">
        <button type="button" className="button primary" disabled={picking} onClick={() => onPick('emulator')}><Icon name="plus" />Add emulator</button>
        <button type="button" className="button" disabled={picking} onClick={() => onPick('folder')}><Icon name="folder" />Add folder</button>
      </div>
    </div>
  )
}

interface ListProps {
  state: EmulatorsState
  run: (change: EmulatorChange) => void
  onFollow: (link: EmulatorLink) => void
  onAsk: (asking: Asking) => void
}

const EMULATOR_SORTS = { name: 'Name', ready: 'Ready first', games: 'Most games' } as const

function EmulatorList({ state, search, run, onFollow, onAsk, onGames }: ListProps & { search: string; onGames: (system: SystemId) => void }) {
  const [show, setShow] = useState<'all' | 'ready' | 'not'>('all')
  const [sort, setSort] = useState<keyof typeof EMULATOR_SORTS>('name')
  const [others, setOthers] = useState(false)
  const played = countPlayed(state)
  const wanted = search.trim().toLowerCase()
  const fits = (name: string, systems: readonly SystemId[]): boolean => !wanted || [name, ...systems.map((id) => systemName(id, state.systems))].some((text) => text.toLowerCase().includes(wanted))
  const shown = state.emulators
    .filter((one) => fits(one.name, one.systems) && (show === 'all' || (standingOf(one) === 'ready') === (show === 'ready')))
    .sort((a, b) => (sort === 'games' ? (played.get(b.id) ?? 0) - (played.get(a.id) ?? 0) : sort === 'ready' ? Number(standingOf(a) !== 'ready') - Number(standingOf(b) !== 'ready') : 0) || compareNames(a.name, b.name))
  const missing = EMULATOR_KINDS.filter((kind) => !state.emulators.some((one) => one.kind === kind) && fits(knownOf(kind)!.name, knownOf(kind)!.systems)).sort((a, b) => compareNames(knownOf(a)!.name, knownOf(b)!.name))
  const systems = systemsInUse(state)
  return (
    <>
      <section>
        <div className="mod-head">
          <h2>On this PC <span className="muted">{state.emulators.length}</span></h2>
          {state.emulators.length > 1 && <>
            <select aria-label="Show" value={show} onChange={(event) => setShow(event.target.value as typeof show)}><option value="all">All</option><option value="ready">Ready</option><option value="not">Not ready</option></select>
            <select aria-label="Sort by" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>{Object.entries(EMULATOR_SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          </>}
        </div>
        {state.emulators.length === 0 ? <div className="mod-empty"><p>No emulator yet. Add one, and your games can start.</p></div>
          : shown.length === 0 ? <div className="mod-empty"><p>No emulator here fits.</p></div>
          : <ul className="emu-cards">{shown.map((one) => <EmulatorCard key={one.id} state={state} emulator={one} games={played.get(one.id) ?? 0} onOpen={() => onAsk({ kind: 'emulator', id: one.id })} onRemove={() => onAsk({ kind: 'removeEmulator', id: one.id })} run={run} onFollow={onFollow} />)}</ul>}
      </section>
      {systems.length > 0 && !wanted && (
        <section>
          <h2>Which emulator plays what</h2>
          <p className="muted mod-hint">You can also choose another one for a single game, in its details.</p>
          <ul className="emu-plays">
            {systems.map((system) => {
              const able = state.emulators.filter((one) => one.systems.includes(system))
              const usual = playerOf(state, { system })
              const name = systemName(system, state.systems)
              const count = state.games.filter((game) => game.system === system && !game.leftOut).length
              return (
                <li key={system}>
                  <span className="mod-words"><span className="deal-title">{name}</span>{count > 0 ? <button type="button" className="link" onClick={() => onGames(system)}>{gameCount(count)}</button> : <span className="muted">No games</span>}</span>
                  {able.length === 0 ? <span className="emu-none"><Icon name="warning" />No emulator</span>
                    : able.length === 1 ? <span className="muted">{able[0]!.name}</span>
                    : <select aria-label={`Emulator for ${name}`} value={usual?.id} onChange={(event) => run({ kind: 'play', system, emulator: event.target.value })}>{able.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {missing.length > 0 && (
        <section>
          <button type="button" className="emu-fold" aria-expanded={others || wanted !== ''} onClick={() => setOthers(!others)}><Icon name="chevron" className="chevron" />Others that the app knows<span className="muted">{missing.length}</span></button>
          {(others || wanted !== '') && <>
            <p className="muted emu-hint">These were not found on this PC. If you have one, select Add emulator. The app does not download any.</p>
            <ul className="mod-found emu-known">
              {missing.map((kind) => {
                const { name, systems: plays, site } = knownOf(kind)!
                return <li key={kind}><span className="mod-words"><span className="deal-title">{name}</span><span className="muted" title={systemsText(state, plays, 99)}>{systemsText(state, plays, 3)}</span></span>{site && <button type="button" className="icon-button" aria-label={`Website of ${name}`} title="Open its website" onClick={() => onFollow({ to: 'site', kind })}><Icon name="open" /></button>}</li>
              })}
            </ul>
          </>}
        </section>
      )}
    </>
  )
}

function EmulatorCard({ state, emulator, games, onOpen, onRemove, run, onFollow }: { state: EmulatorsState; emulator: Emulator; games: number; onOpen: () => void; onRemove: () => void; run: ListProps['run']; onFollow: ListProps['onFollow'] }) {
  const { id, kind, name, version, systems, files, saves, bytes, folder } = emulator
  const standing = standingOf(emulator)
  const items: MenuItem[] = [
    { label: 'Settings for this emulator', icon: 'settings', onSelect: onOpen },
    ...(standing === 'gone' ? [{ label: 'Choose the program', icon: 'search' as const, onSelect: () => run({ kind: 'locateEmulator', id }) }] : [
      { label: 'Start without a game', icon: 'play' as const, onSelect: () => onFollow({ to: 'start', id }) },
      { label: 'Open its folder', icon: 'folder' as const, onSelect: () => onFollow({ to: 'emulator', id }) }
    ]),
    ...(files ? [{ label: 'Open folder for system files', icon: 'folder' as const, onSelect: () => onFollow({ to: 'files', id }) }] : []),
    ...(saves ? [{ label: 'Open folder for saves', icon: 'folder' as const, onSelect: () => onFollow({ to: 'saves', id }) }] : []),
    ...(knownOf(kind)?.site ? [{ label: 'Open its website', icon: 'open' as const, onSelect: () => onFollow({ to: 'site', kind: kind! }) }] : []),
    ...(standing === 'gone' ? [] : [{ label: 'Measure its folder', icon: 'drive' as const, onSelect: () => run({ kind: 'measure', id }) }]),
    { label: 'Remove from the list', icon: 'trash', onSelect: onRemove }
  ]
  return (
    <li className="emu-card" data-standing={standing}>
      <button type="button" className="emu-open" title={`Settings for ${name}, in ${folder}`} onClick={onOpen}>
        <span className="emu-name"><span className="deal-title">{name}</span>{version && <span className="muted">{version}</span>}</span>
        <span className="muted emu-line" title={systemsText(state, systems, 99)}>{systems.length > 0 ? systemsText(state, systems, 3) : 'No systems'}</span>
        <span className="emu-line"><span className="emu-standing"><Icon name={standing === 'ready' ? 'check' : 'warning'} />{STANDING_TEXT[standing]}</span><span className="muted">{[games > 0 && gameCount(games), bytes !== undefined && formatSize(bytes)].filter(Boolean).join(' · ')}</span></span>
      </button>
      <Menu label={`More for ${name}`} items={items} />
    </li>
  )
}

function Folders({ state, now, picking, onPick, run, onFollow, onAsk, onGames }: ListProps & { now: number; picking: boolean; onPick: (what: 'folder', token?: string) => void; onGames: () => void }) {
  const counts = new Map<string, number>()
  for (const { folder } of state.games) counts.set(folder, (counts.get(folder) ?? 0) + 1)
  return (
    <>
      {state.folders.length === 0 && (
        <div className="mod-empty">
          <p>Choose a folder with your own games. The app finds what is in it, tidies the names and puts the discs of one game together. It only reads, and never changes a file.</p>
          <button type="button" className="button" disabled={picking} onClick={() => onPick('folder')}><Icon name="folder" />Choose a folder</button>
        </div>
      )}
      {state.folders.length > 0 && (
        <section>
          <h2>Your folders <span className="muted">{state.folders.length}</span></h2>
          <ul className="mod-list">
            {state.folders.map((folder) => <FolderRow key={folder.id} state={state} folder={folder} games={counts.get(folder.id) ?? 0} now={now} run={run} onFollow={onFollow} onAsk={onAsk} onGames={onGames} />)}
          </ul>
        </section>
      )}
      {state.suggested.length > 0 && (
        <section>
          <h2>Maybe also these</h2>
          <p className="muted mod-hint">These folders are on this PC, and their names sound like games.</p>
          <ul className="mod-list">
            {state.suggested.map(({ token, path }) => <li key={token}><Icon name="folder" className="emu-row-icon" /><span className="mod-words"><span title={path}>{path}</span></span><button type="button" className="button" disabled={picking} onClick={() => onPick('folder', token)}>Look inside</button></li>)}
          </ul>
        </section>
      )}
    </>
  )
}

function FolderRow({ state, folder, games, now, run, onFollow, onAsk, onGames }: ListProps & { folder: GameFolder; games: number; now: number; onGames: () => void }) {
  const { id, path, single, system, watch, lookedAt, problem, changed } = folder
  const name = folderName(folder)
  const facts = [systemName(system, state.systems), lookedAt === undefined ? 'Not looked at yet' : gameCount(games), !single && !watch && 'Does not add by itself', lookedAt !== undefined && `Looked at ${formatSince(new Date(lookedAt).toISOString(), now).toLowerCase()}`].filter(Boolean)
  return (
    <li>
      <Icon name={single ? 'controller' : 'folder'} className="emu-row-icon" />
      <div className="mod-words">
        <span className="deal-title">{name}</span>
        <span className="muted" title={path}>{path}</span>
        {problem ? <span className="emu-warn"><Icon name="warning" />{problem === 'gone' ? 'Not there now' : 'Windows does not let the app look in it'}</span> : <span className="muted">{facts.join(' · ')}</span>}
        {changed && !problem && <span className="mod-share"><Icon name="info" />Something in it changed</span>}
      </div>
      {problem === 'gone' ? <button type="button" className="button" onClick={() => run({ kind: 'locateFolder', id })}>Choose where it is</button>
        : changed ? <button type="button" className="button" onClick={() => run({ kind: 'look', id })}>Look again</button> : null}
      <Menu label={`More for ${name}`} items={[
        { label: 'Change', icon: 'settings', onSelect: () => onAsk({ kind: 'folder', id }) },
        { label: 'Look again', icon: 'sync', onSelect: () => run({ kind: 'look', id }) },
        ...(games > 0 ? [{ label: 'Show games', icon: 'list' as const, onSelect: onGames }] : []),
        { label: 'Open in Explorer', icon: 'open', onSelect: () => onFollow({ to: 'folder', id }) },
        { label: 'Choose where it is', icon: 'search', onSelect: () => run({ kind: 'locateFolder', id }) },
        { label: 'Remove', icon: 'trash', onSelect: () => onAsk({ kind: 'removeFolder', id }) }
      ]} />
    </li>
  )
}

const PAGE = 200

interface GameListProps extends Pick<Props, 'snapshot' | 'now' | 'onPlay' | 'onShow' | 'onFavourite' | 'onEdit'> {
  state: EmulatorsState
  search: string
  filters: GameFilters
  onFilters: (patch: Partial<GameFilters>) => void
  onClear: () => void
  onChange: (change: EmulatorChange) => void
  onFollow: (link: EmulatorLink) => void
}

function GameList({ state, snapshot, search, filters, onFilters, onClear, onPlay, onShow, onFavourite, onEdit, onChange, onFollow }: GameListProps) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [most, setMost] = useState(PAGE)
  const library = useMemo(() => new Map(snapshot.games.filter(({ store }) => store === 'emulator').map((game) => [game.id, game])), [snapshot.games])
  const shown = useMemo(() => showGames(state, { ...filters, search }, library, snapshot.userData), [state, filters, search, library, snapshot.userData])
  const ids = shown.filter(({ id }) => chosen.has(id)).map(({ id }) => id)
  const choice = (key: 'system' | 'region' | 'language', label: string, text = (value: string) => value) => {
    const choices = gameChoices(state.games, key)
    if (choices.length < 2 && !filters[key]) return null
    return <select aria-label={label} value={filters[key]} onChange={(event) => onFilters({ [key]: event.target.value })}><option value="">{label}</option>{choices.map(([value, count]) => <option key={value} value={value}>{text(value)} ({count})</option>)}</select>
  }
  const chosenGames = state.games.filter(({ id }) => ids.includes(id))
  /** Emulators that play all of the chosen ones. */
  const able = state.emulators.filter(({ systems }) => chosenGames.every(({ system }) => systems.includes(system)))
  const allOut = chosenGames.every(({ leftOut }) => leftOut)
  const act = (change: EmulatorChange) => { onChange(change); setChosen(new Set()) }
  const toggle = (id: string, on: boolean) => { const next = new Set(chosen); if (on) next.add(id); else next.delete(id); setChosen(next) }

  return (
    <>
      <div className="emu-filters">
        <input type="checkbox" aria-label="Select all games shown" checked={ids.length > 0 && ids.length === shown.length} disabled={shown.length === 0} onChange={(event) => setChosen(new Set(event.target.checked ? shown.map(({ id }) => id) : []))} />
        <span className="muted">{gameCount(shown.length)}</span>
        <span className="toolbar-gap" />
        {choice('system', 'All systems', (id) => systemName(id, state.systems))}
        {choice('region', 'All regions')}
        {choice('language', 'All languages')}
        <select aria-label="Show" value={filters.show} onChange={(event) => onFilters({ show: event.target.value as GameFilters['show'] })}>
          <option value="in">In the library</option><option value="favourites">Favourites</option><option value="lost">Without an emulator</option><option value="out">Left out</option><option value="all">All</option>
        </select>
        <select aria-label="Sort by" value={filters.sort} onChange={(event) => { const sort = event.target.value as GameFilters['sort']; onFilters({ sort, descending: sort !== 'name' && sort !== 'system' }) }}>{Object.entries(GAME_SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        <button type="button" className="button square" aria-label={filters.descending ? 'Turn the order: now from high to low' : 'Turn the order: now from low to high'} title="Turn the order" onClick={() => onFilters({ descending: !filters.descending })}><Icon name="arrow" className={filters.descending ? '' : 'up'} /></button>
      </div>
      {shown.length === 0 ? <State title="No games match" text="No game fits this search and these filters."><button type="button" className="button" onClick={onClear}>Show all games</button></State> : (
        <ul className="mod-list emu-games">
          {shown.slice(0, most).map((game) => <GameRow key={game.id} state={state} game={game} entry={library.get(game.id)} favourite={snapshot.userData[game.id]?.favourite === true} running={snapshot.running?.includes(game.id) === true} chosen={chosen.has(game.id)} onChoose={(on) => toggle(game.id, on)} {...{ onPlay, onShow, onFavourite, onEdit, onChange, onFollow }} />)}
        </ul>
      )}
      {shown.length > most && <button type="button" className="button mod-more" onClick={() => setMost(most + PAGE)}>Show more</button>}
      {ids.length > 0 && (
        <div className="leftover-bar emu-chosen" role="region" aria-label="Selected games">
          <strong>{gameCount(ids.length)} selected</strong>
          <span className="toolbar-gap" />
          {able.length > 0 && (
            <select aria-label="Emulator for the selected games" value="" onChange={(event) => act({ kind: 'games', ids, emulator: event.target.value === 'usual' ? null : event.target.value })}>
              <option value="" disabled>Play with…</option>
              <option value="usual">The usual emulator</option>
              {able.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}
          <button type="button" className="button" title="From the same games in your library" onClick={() => act({ kind: 'fill', ids })}>Fill in details</button>
          <button type="button" className="button" onClick={() => act({ kind: 'games', ids, leftOut: !allOut })}>{allOut ? 'Put back' : 'Leave out'}</button>
          <button type="button" className="icon-button" aria-label="Clear selection" title="Clear selection" onClick={() => setChosen(new Set())}><Icon name="close" /></button>
        </div>
      )}
    </>
  )
}

interface GameRowProps extends Pick<GameListProps, 'state' | 'onPlay' | 'onShow' | 'onFavourite' | 'onEdit' | 'onChange' | 'onFollow'> {
  game: EmulatedGame
  /** Missing when it is left out. */
  entry: Game | undefined
  favourite: boolean
  running: boolean
  chosen: boolean
  onChoose: (on: boolean) => void
}

function GameRow({ state, game, entry, favourite, running, chosen, onChoose, onPlay, onShow, onFavourite, onEdit, onChange, onFollow }: GameRowProps) {
  const { id, title, leftOut } = game
  const player = playerOf(state, game)
  const canPlay = entry?.installed === true && player !== undefined && !running
  return (
    <li data-off={leftOut} data-chosen={chosen || undefined}>
      <input type="checkbox" aria-label={`Select ${title}`} checked={chosen} onChange={(event) => onChoose(event.target.checked)} />
      <button type="button" className="game-name" title={game.path} onClick={() => onEdit(id, 'play')}>
        <Cover game={{ id, title, coverUrl: entry?.coverUrl ?? game.details?.coverUrl }} titled={false} />
        <span>
          <span className="deal-title">{title}{favourite && <Icon name="star" className="emu-star" />}</span>
          <span className="muted">{gameLine(state, game)}{entry?.playtimeMinutes ? ` · ${formatPlaytime(entry.playtimeMinutes)}` : ''}</span>
        </span>
      </button>
      {leftOut ? <span className="muted emu-player">Left out</span> : player ? <span className="muted emu-player" title={game.emulator ? 'Chosen for this game' : undefined}>{player.name}</span> : <span className="emu-none emu-player"><Icon name="warning" />No emulator</span>}
      {leftOut ? <button type="button" className="button" onClick={() => onChange({ kind: 'games', ids: [id], leftOut: false })}>Put back</button>
        : <button type="button" className="button" aria-label={`Play ${title}`} disabled={!canPlay} onClick={() => entry && onPlay(entry)}><Icon name="play" />{running ? 'Open' : 'Play'}</button>}
      <Menu label={`More for ${title}`} items={[
        ...(entry ? [{ label: 'Show in library', icon: 'library' as const, onSelect: () => onShow(entry) }, { label: favourite ? 'Remove from favourites' : 'Add to favourites', icon: 'star' as const, onSelect: () => onFavourite(entry) }] : []),
        { label: 'How it plays', icon: 'controller', onSelect: () => onEdit(id, 'play') },
        { label: 'Name and details', icon: 'list', onSelect: () => onEdit(id, 'details') },
        { label: 'Files and saves', icon: 'drive', onSelect: () => onEdit(id, 'files') },
        { label: 'Show its file', icon: 'folder', onSelect: () => onFollow({ to: 'game', id }) },
        { label: leftOut ? 'Put back in the library' : 'Leave out of the library', icon: 'hidden', onSelect: () => onChange({ kind: 'games', ids: [id], leftOut: !leftOut }) }
      ]} />
    </li>
  )
}

function Check({ state, problems, onFix, onChange }: { state: EmulatorsState; problems: Problem[]; onFix: (fix: Fix) => void; onChange: (change: EmulatorChange) => void }) {
  const { copies, games, looking } = state
  const byId = new Map(games.map((game) => [game.id, game]))
  const extra = (copies ?? []).map((group) => ({ ...group, games: group.games.flatMap((id) => byId.get(id) ?? []) })).filter((group) => group.games.length > 1)
  const twice = extra.reduce((sum, { bytes, games: all }) => sum + bytes * (all.length - 1), 0)
  const rest = extra.flatMap(({ games: all }) => all.filter(({ leftOut }) => !leftOut).slice(1).map(({ id }) => id))
  const total = games.reduce((sum, { bytes }) => sum + bytes, 0)
  return (
    <>
      <section>
        <h2>Problems {problems.length > 0 && <span className="muted">{problems.length}</span>}</h2>
        {problems.length === 0 ? <div className="emu-fine"><Icon name="check" /><p><strong>Everything is in order.</strong> <span className="muted">{games.length > 0 ? `${gameCount(games.length)}, ${formatSize(total)} in all.` : 'There are no games yet.'}</span></p></div> : (
          <ul className="emu-problems">
            {problems.map(({ key, title, text, mild, fixes }) => (
              <li key={key} className="mod-block" data-mild={mild}>
                <Icon name={mild ? 'info' : 'warning'} />
                <div><h3>{title}</h3><p>{text}</p></div>
                {fixes.map(({ label, fix }) => <button key={label} type="button" className="button" onClick={() => onFix(fix)}>{label}</button>)}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <div className="mod-head">
          <h2>Games that are there twice</h2>
          {rest.length > 0 && <button type="button" className="button" title="The files stay. You can put them back under Games." onClick={() => onChange({ kind: 'games', ids: rest, leftOut: true })}>Keep one of each</button>}
          <button type="button" className="button" disabled={looking !== undefined || games.length === 0} onClick={() => onChange({ kind: 'findCopies' })}><Icon name="search" />{copies ? 'Compare again' : 'Compare files'}</button>
        </div>
        <p className="muted mod-hint">Compares what is in the files, not their names. It only leaves games out of your library. To get the space back, delete the files yourself in Explorer.</p>
        {copies && extra.length === 0 && <div className="emu-fine"><Icon name="check" /><p>No game is there twice.</p></div>}
        {extra.length > 0 && <>
          <p className="emu-twice">The extra copies take {formatSize(twice)}.</p>
          <ul className="emu-copies">
            {extra.map(({ bytes, games: all }) => (
              <li key={all[0]!.id}>
                <p className="muted">{all.length} copies, {formatSize(bytes)} each</p>
                <ul>{all.map((game) => <li key={game.id} data-off={game.leftOut}><span className="mod-words"><span className="deal-title">{game.title}</span><span className="muted" title={game.path}>{game.path}</span></span><button type="button" className="button" onClick={() => onChange({ kind: 'games', ids: [game.id], leftOut: !game.leftOut })}>{game.leftOut ? 'Put back' : 'Leave out'}</button></li>)}</ul>
              </li>
            ))}
          </ul>
        </>}
      </section>
    </>
  )
}
