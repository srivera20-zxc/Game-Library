import { useEffect, useState, type ReactNode } from 'react'
import { argumentsProblem, fillArguments, knownOf, MIXED, PLACEHOLDERS, showCommand, splitArguments, systemName, usualArguments, type EmulatedGame, type Emulator, type EmulatorChange, type EmulatorKind, type EmulatorLink, type EmulatorsState, type GameDetails, type GameFolder, type Picked, type PickedChoice, type SavesResult, type SystemId } from '../../../shared/emulators'
import type { LibraryApi, Result } from '../../../shared/types'
import { allSystems, needText, playerOf, systemsText } from '../emulators'
import { formatDate, formatSize, gameCount, listed } from '../format'
import { Cover } from './Cover'
import { Dialog } from './Dialog'
import { Icon } from './Icon'

/** Gives what went wrong. On success the dialog is closed by who opened it. */
type Save<T> = (value: T) => Promise<string | undefined>

/** The state that the forms here share: what went wrong, and that something is being saved. */
function useSaving() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (request: () => Promise<string | undefined>) => {
    if (busy) return
    setBusy(true)
    setError('')
    const problem = await request().catch(() => 'Something went wrong. Try again.')
    if (problem === undefined) return
    setBusy(false)
    setError(problem)
  }
  return { error, setError, busy, save }
}

function SystemPicker({ state, chosen, onChange }: { state: EmulatorsState; chosen: SystemId[]; onChange: (systems: SystemId[]) => void }) {
  return (
    <div className="emu-systems" role="group" aria-label="Systems that it plays">
      {allSystems(state).map((id) => {
        const on = chosen.includes(id)
        return <button key={id} type="button" className="chip" aria-pressed={on} onClick={() => onChange(on ? chosen.filter((one) => one !== id) : [...chosen, id])}>{systemName(id, state.systems)}</button>
      })}
    </div>
  )
}

interface ArgumentsProps {
  kind: EmulatorKind | undefined
  file: string
  /** Empty means the usual ones. */
  value: string
  /** What an empty box stands for. */
  usual: string
  /** A real or made-up file, for the preview. */
  sample: { file: string; folder: string }
  onChange: (value: string) => void
}

/** The arguments of a program, with a preview of the whole command. */
function Arguments({ kind, file, value, usual, sample, onChange }: ArgumentsProps) {
  const text = value.trim() || usual
  const problem = argumentsProblem(text, true)
  const parts = splitArguments(text)
  const names = Object.keys(PLACEHOLDERS).filter((name) => name !== '%CORE%' || kind === 'retroarch') as (keyof typeof PLACEHOLDERS)[]
  return (
    <div className="emu-arguments">
      <label className="field">
        Arguments
        <input value={value} placeholder={usual} maxLength={1000} spellCheck={false} aria-describedby="emu-command" onChange={(event) => onChange(event.target.value)} />
      </label>
      <div className="emu-insert">
        {names.map((name) => <button key={name} type="button" className="chip" title={`Add ${PLACEHOLDERS[name]}`} onClick={() => onChange(`${(value || (usual.includes(name) ? '' : usual)).trim()} ${name}`.trim())}>{name}</button>)}
        <span className="toolbar-gap" />
        {value && <button type="button" className="link" onClick={() => onChange('')}>Use the usual ones</button>}
      </div>
      <p id="emu-command" className={problem ? 'emu-command wrong' : 'emu-command'}>
        {problem ?? showCommand(file, fillArguments(parts!, { '%GAME%': `${sample.folder}\\${sample.file}`, '%FOLDER%': sample.folder, '%NAME%': sample.file.replace(/\.[^.]*$/, ''), '%CORE%': 'cores\\core.dll' }))}
      </p>
    </div>
  )
}
const SAMPLE = { folder: 'D:\\Games', file: 'My game.iso' }

export function AddEmulator({ state, picked, onSave, onClose }: { state: EmulatorsState; picked: Extract<Picked, { what: 'emulator' }>; onSave: Save<PickedChoice>; onClose: () => void }) {
  const known = knownOf(picked.kind)
  const [name, setName] = useState(picked.name)
  const [systems, setSystems] = useState<SystemId[]>([...(known?.systems ?? [])])
  const [args, setArgs] = useState('')
  const { error, setError, busy, save } = useSaving()
  const submit = () => {
    if (!name.trim()) return setError('Give the emulator a name.')
    if (systems.length === 0) return setError('Choose at least one system.')
    const own = args.trim()
    void save(() => onSave({ what: 'emulator', name: name.trim(), systems, ...(own && { args: own }) }))
  }
  return (
    <Dialog wide title="Add an emulator" confirm={busy ? 'Adding' : 'Add emulator'} error={error} onConfirm={submit} onClose={onClose}>
      <div className="mod-add emu-form">
        <p className="add-file"><Icon name="folder" /><span><strong>{picked.file}</strong> in {picked.folder}</span></p>
        {!known && <p className="old">The app does not know this program. Say which systems it plays. If games do not start, look up its arguments on its own page.</p>}
        <label className="field">Name<input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></label>
        <section><h3>Systems that it plays</h3><SystemPicker state={state} chosen={systems} onChange={setSystems} /></section>
        <section>
          <h3>How it starts a game</h3>
          <Arguments kind={picked.kind} file={picked.file} value={args} usual={usualArguments(picked.kind, false)} sample={SAMPLE} onChange={setArgs} />
        </section>
      </div>
    </Dialog>
  )
}

interface EditEmulatorProps {
  state: EmulatorsState
  emulator: Emulator
  onSave: Save<EmulatorChange>
  /** Without closing the dialog. */
  onChange: (change: EmulatorChange) => void
  onLink: (link: EmulatorLink) => void
  onClose: () => void
}

export function EditEmulator({ state, emulator, onSave, onChange, onLink, onClose }: EditEmulatorProps) {
  const { id, kind, file, folder, version, needs, files, saves, bytes, cores } = emulator
  const [name, setName] = useState(emulator.name)
  const [systems, setSystems] = useState(emulator.systems)
  const [args, setArgs] = useState(emulator.args ?? '')
  const [fullscreen, setFullscreen] = useState(emulator.fullscreen === true)
  const [notes, setNotes] = useState(emulator.notes ?? '')
  const { error, setError, busy, save } = useSaving()
  const known = knownOf(kind)
  const own = args.trim()
  const submit = () => {
    if (!name.trim()) return setError('Give the emulator a name.')
    void save(() => onSave({ kind: 'emulator', id, name: name.trim(), systems, fullscreen, ...(own && { args: own }), ...(notes.trim() && { notes: notes.trim() }) }))
  }
  const place = (what: 'files' | 'saves', title: string, now: Emulator['files'], none: string) => (
    <div className="emu-place">
      <div><h3>{title}</h3><p title={now?.path}>{now ? now.path : none}</p></div>
      {now && <button type="button" className="button" onClick={() => onLink({ to: what, id })}>Open</button>}
      <button type="button" className="button" onClick={() => onChange({ kind: 'place', id, what })}>Choose</button>
      {now?.own && <button type="button" className="button" title="Go back to the folder that the app found" onClick={() => onChange({ kind: 'place', id, what, usual: true })}>Reset</button>}
    </div>
  )
  return (
    <Dialog wide title={emulator.name} confirm={busy ? 'Saving' : 'Save'} error={error} onConfirm={submit} onClose={onClose}>
      <div className="mod-add emu-form">
        <div className="emu-place">
          <div><h3>{file}{version && <span className="muted"> {version}</span>}</h3><p title={folder}>{folder}{bytes !== undefined && `, ${formatSize(bytes)}`}</p></div>
          <button type="button" className="button" onClick={() => onLink({ to: 'emulator', id })}>Open</button>
          <button type="button" className="button" onClick={() => onChange({ kind: 'locateEmulator', id })}>Choose</button>
        </div>
        <label className="field">Name<input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></label>
        <section>
          <h3>Systems that it plays</h3>
          <SystemPicker state={state} chosen={systems} onChange={setSystems} />
          {cores && !own && <p className="emu-hint">RetroArch plays only the systems that it has a core for. Get more in RetroArch, under Main Menu, Load Core.</p>}
        </section>
        <section>
          <h3>How it starts a game</h3>
          {known?.fullscreen && (
            <label className="check"><input type="checkbox" checked={fullscreen} disabled={own !== ''} onChange={(event) => setFullscreen(event.target.checked)} />Start in full screen{own && <span className="muted">Your own arguments decide this</span>}</label>
          )}
          <Arguments kind={kind} file={file} value={args} usual={usualArguments(kind, fullscreen)} sample={SAMPLE} onChange={setArgs} />
        </section>
        <section>
          {place('files', 'Folder for system files', files, 'The app does not know it')}
          {needs.length > 0 && (
            <ul className="mod-facts emu-needs">
              {needs.map((need) => (
                <li key={need.system} data-warns={need.state === 'missing' || need.state === 'wrong' || undefined}>
                  <Icon name={need.state === 'ready' ? 'check' : need.state === 'missing' || need.state === 'wrong' ? 'warning' : 'info'} />
                  <span><strong>{systemName(need.system, state.systems)}</strong> {needText(need, undefined)}</span>
                </li>
              ))}
            </ul>
          )}
          {place('saves', 'Folder for saves', saves, 'The app does not know it')}
        </section>
        <label className="field">Notes<textarea value={notes} rows={3} maxLength={5000} onChange={(event) => setNotes(event.target.value)} /></label>
      </div>
    </Dialog>
  )
}

function SystemSelect({ state, value, onChange, mixed }: { state: EmulatorsState; value: SystemId | ''; onChange: (system: SystemId) => void; mixed: boolean }) {
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      {!value && <option value="" disabled>Choose a system</option>}
      {mixed && <option value={MIXED}>Several systems, by folder and file type</option>}
      {allSystems(state).map((id) => <option key={id} value={id}>{systemName(id, state.systems)}</option>)}
    </select>
  )
}

const WatchBox = ({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) => (
  <label className="check"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />Add new games by itself<span className="muted">Otherwise the app says when something changed</span></label>
)

export function AddFolder({ state, picked, onSave, onClose }: { state: EmulatorsState; picked: Extract<Picked, { what: 'folder' | 'file' }>; onSave: Save<PickedChoice>; onClose: () => void }) {
  const single = picked.what === 'file'
  const [system, setSystem] = useState<SystemId | ''>(picked.system ?? '')
  const [watch, setWatch] = useState(true)
  const { error, setError, busy, save } = useSaving()
  const kinds = Object.entries(picked.found).sort(([, a], [, b]) => b - a)
  const found = kinds.map(([id, count]) => `${count} for ${systemName(id, state.systems)}`)
  const submit = () => {
    if (!system) return setError(`Choose the system that ${single ? 'this game is' : 'these games are'} for.`)
    void save(() => onSave({ what: picked.what, system, watch: single ? false : watch }))
  }
  return (
    <Dialog title={single ? 'Add a game file' : 'Add a folder'} confirm={busy ? 'Adding' : 'Add'} error={error} onConfirm={submit} onClose={onClose}>
      <div className="emu-form">
        <p className="add-file"><Icon name={single ? 'controller' : 'folder'} /><span><strong>{picked.name}</strong><br />{picked.path}</span></p>
        {!single && (
          <p>{picked.files === 0 ? 'The app sees no games here yet. If you know they are there, choose their system.'
            : found.length === 0 ? 'Several systems use files of this type, so choose the right one.'
            : `At a first look: ${listed(found.slice(0, 4), 'and')}${found.length > 4 ? ' and others' : ''}.`}</p>
        )}
        <label className="field">System<SystemSelect state={state} value={system} mixed={!single} onChange={(next) => { setSystem(next); setError('') }} /></label>
        {!single && <WatchBox checked={watch} onChange={setWatch} />}
        <p className="emu-hint">The app only reads. It never changes, moves or deletes your files. Use your own copies.</p>
      </div>
    </Dialog>
  )
}

export function EditFolder({ state, folder, onSave, onClose }: { state: EmulatorsState; folder: GameFolder; onSave: Save<EmulatorChange>; onClose: () => void }) {
  const [system, setSystem] = useState(folder.system)
  const [watch, setWatch] = useState(folder.watch)
  const { error, busy, save } = useSaving()
  return (
    <Dialog title={folder.single ? 'Change game file' : 'Change folder'} confirm={busy ? 'Saving' : 'Save'} error={error} onConfirm={() => void save(() => onSave({ kind: 'folder', id: folder.id, system, watch }))} onClose={onClose}>
      <div className="emu-form">
        <p className="add-file"><Icon name={folder.single ? 'controller' : 'folder'} /><span>{folder.path}</span></p>
        <label className="field">System<SystemSelect state={state} value={system} mixed={!folder.single} onChange={setSystem} /></label>
        {!folder.single && <WatchBox checked={watch} onChange={setWatch} />}
      </div>
    </Dialog>
  )
}

export function OwnSystems({ state, onSave, onRemove, onClose }: { state: EmulatorsState; onSave: Save<EmulatorChange>; onRemove: (id: SystemId) => void; onClose: () => void }) {
  const [name, setName] = useState('')
  const [types, setTypes] = useState('')
  const { error, setError, busy, save } = useSaving()
  const submit = () => {
    const list = types.split(/[\s,;]+/).filter(Boolean)
    if (!name.trim()) return setError('Give the system a name.')
    if (list.length === 0) return setError('Name the types of its files, such as adf, ipf.')
    void save(() => onSave({ kind: 'addSystem', name: name.trim(), types: list }))
  }
  return (
    <Dialog title="Your own systems" confirm={busy ? 'Adding' : 'Add system'} cancel="Close" error={error} onConfirm={submit} onClose={onClose}>
      <div className="emu-form">
        <p>For a system that the app does not know. Then choose it for a folder and for an emulator.</p>
        {state.systems.length > 0 && (
          <ul className="mod-list emu-own">
            {state.systems.map(({ id, name: own, types: ofOwn }) => (
              <li key={id}><div className="mod-words"><span className="deal-title">{own}</span><span className="muted">{ofOwn.map((type) => `.${type}`).join(', ')}</span></div><button type="button" className="icon-button" aria-label={`Remove ${own}`} title="Remove" onClick={() => onRemove(id)}><Icon name="trash" /></button></li>
            ))}
          </ul>
        )}
        <label className="field">Name<input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></label>
        <label className="field">Types of its files<input value={types} maxLength={200} placeholder="adf, ipf" spellCheck={false} onChange={(event) => setTypes(event.target.value)} /></label>
      </div>
    </Dialog>
  )
}

export type GamePart = 'play' | 'details' | 'files'
const PARTS: Record<GamePart, string> = { play: 'How it plays', details: 'Name and details', files: 'Files and saves' }

interface EditGameProps {
  api: Pick<LibraryApi, 'findSaves'>
  state: EmulatorsState
  game: EmulatedGame
  start: GamePart
  onSave: Save<EmulatorChange>
  onChange: (change: EmulatorChange) => void
  onLink: (link: EmulatorLink) => void
  onDisc: (disc: number) => void
  onClose: () => void
}

/** Everything that the user can choose for one game. */
export function EditGame({ api, state, game, start, onSave, onChange, onLink, onDisc, onClose }: EditGameProps) {
  const [part, setPart] = useState(start)
  const parts = (
    <div className="segmented words" role="group" aria-label="Part">
      {(Object.keys(PARTS) as GamePart[]).map((one) => <button key={one} type="button" aria-pressed={part === one} onClick={() => setPart(one)}>{PARTS[one]}</button>)}
    </div>
  )
  // Details that were filled in while the dialog is open show at once.
  if (part === 'details') return <GameWords key={JSON.stringify(game.details)} game={game} parts={parts} onSave={onSave} onFill={() => onChange({ kind: 'fill', ids: [game.id] })} onClose={onClose} />
  if (part === 'files') return <GameFiles api={api} game={game} parts={parts} emulator={playerOf(state, game)} onLink={onLink} onDisc={onDisc} onClose={onClose} />
  return <GamePlay state={state} game={game} parts={parts} onSave={onSave} onClose={onClose} />
}

function GamePlay({ state, game, parts, onSave, onClose }: Pick<EditGameProps, 'state' | 'game' | 'onSave' | 'onClose'> & { parts: ReactNode }) {
  const [emulator, setEmulator] = useState(game.emulator ?? '')
  const [args, setArgs] = useState(game.args ?? '')
  const [fullscreen, setFullscreen] = useState(game.fullscreen === undefined ? '' : game.fullscreen ? 'yes' : 'no')
  const [notes, setNotes] = useState(game.notes ?? '')
  const { error, busy, save } = useSaving()
  const able = state.emulators.filter(({ systems }) => systems.includes(game.system))
  const usual = playerOf(state, { system: game.system })
  const player = playerOf(state, { system: game.system, ...(emulator && { emulator }) })
  const known = knownOf(player?.kind)
  const own = args.trim()
  const isFull = fullscreen === '' ? player?.fullscreen === true : fullscreen === 'yes'
  const name = systemName(game.system, state.systems)
  const cut = game.path.lastIndexOf('\\')
  const submit = () => void save(() => onSave({ kind: 'game', id: game.id, ...(emulator && { emulator }), ...(own && { args: own }), ...(fullscreen && { fullscreen: fullscreen === 'yes' }), ...(notes.trim() && { notes: notes.trim() }) }))
  return (
    <Dialog wide title={game.title} confirm={busy ? 'Saving' : 'Save'} error={error} onConfirm={submit} onClose={onClose}>
      <div className="mod-add emu-form">
        {parts}
        {!player && <p className="old">No emulator here plays {name}. Add one in the Emulators tab.</p>}
        <div className="mod-fields">
          <label className="field">
            Emulator
            <select value={emulator} onChange={(event) => setEmulator(event.target.value)}>
              <option value="">{usual ? `Same as for ${name}: ${usual.name}` : `Same as for ${name}`}</option>
              {able.map((one) => <option key={one.id} value={one.id}>{one.name}{one.problem === 'gone' ? ' (not there now)' : ''}</option>)}
            </select>
          </label>
          {known?.fullscreen && (
            <label className="field">
              Full screen
              <select value={fullscreen} disabled={own !== '' || player?.args !== undefined} onChange={(event) => setFullscreen(event.target.value)}>
                <option value="">Same as the emulator: {player?.fullscreen ? 'yes' : 'no'}</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </label>
          )}
        </div>
        {player && <Arguments kind={player.kind} file={player.file} value={args} usual={player.args ?? usualArguments(player.kind, isFull)} sample={{ folder: game.path.slice(0, cut), file: game.path.slice(cut + 1) }} onChange={setArgs} />}
        <label className="field">Notes<textarea value={notes} rows={4} maxLength={5000} placeholder="For example which settings work well" onChange={(event) => setNotes(event.target.value)} /></label>
      </div>
    </Dialog>
  )
}

const WORDS = [['title', 'Name'], ['region', 'Region'], ['languages', 'Languages'], ['developer', 'Developer'], ['publisher', 'Publisher']] as const

function GameWords({ game, parts, onSave, onFill, onClose }: { game: EmulatedGame; parts: ReactNode; onSave: Save<EmulatorChange>; onFill: () => void; onClose: () => void }) {
  const { details = {} } = game
  const [form, setForm] = useState({ title: details.title ?? '', region: details.region ?? '', languages: details.languages ?? '', developer: details.developer ?? '', publisher: details.publisher ?? '', coverUrl: details.coverUrl ?? '', released: details.released ?? '', description: details.description ?? '', genres: details.genres?.join(', ') ?? '' })
  const { error, setError, busy, save } = useSaving()
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => { setForm({ ...form, [key]: event.target.value }); setError('') }
  const found: Partial<Record<keyof typeof form, string>> = { title: game.title, region: game.region, languages: game.languages?.join(', ') }
  const submit = () => {
    const { genres, ...texts } = form
    const cover = form.coverUrl.trim()
    if (cover && !/^https:\/\/\S+$/i.test(cover)) return setError('The address of a cover has to start with https://.')
    const kinds = genres.split(',').map((one) => one.trim()).filter(Boolean)
    const next: GameDetails = { ...Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, text.trim()]).filter(([, text]) => text)), ...(kinds.length > 0 && { genres: kinds }) }
    void save(() => onSave({ kind: 'details', id: game.id, details: next }))
  }
  return (
    <Dialog wide title={game.title} confirm={busy ? 'Saving' : 'Save'} error={error} onConfirm={submit} onClose={onClose}>
      <div className="mod-add emu-form">
        {parts}
        <div className="emu-fill"><p>If you also have this game from a store, take its cover and details from there. The title has to be the same.</p><button type="button" className="button" onClick={onFill}><Icon name="library" />Fill in</button></div>
        <div className="emu-words">
          <Cover game={{ id: game.id, title: form.title || game.title, coverUrl: form.coverUrl.trim() || undefined }} />
          <div className="mod-fields">
            {WORDS.map(([key, label]) => <label key={key} className="field">{label}<input value={form[key]} placeholder={found[key]} maxLength={120} onChange={set(key)} /></label>)}
            <label className="field">Released<input type="date" value={form.released} onChange={set('released')} /></label>
          </div>
        </div>
        <label className="field">Address of a cover<input value={form.coverUrl} placeholder="https://" maxLength={1000} spellCheck={false} onChange={set('coverUrl')} /></label>
        <label className="field">Genres<input value={form.genres} placeholder="Racing, Sports" maxLength={300} onChange={set('genres')} /></label>
        <label className="field">Description<textarea value={form.description} rows={4} maxLength={5000} onChange={set('description')} /></label>
      </div>
    </Dialog>
  )
}

function GameFiles({ api, game, parts, emulator, onLink, onDisc, onClose }: { api: Pick<LibraryApi, 'findSaves'>; game: EmulatedGame; parts: ReactNode; emulator: Emulator | undefined; onLink: (link: EmulatorLink) => void; onDisc: (disc: number) => void; onClose: () => void }) {
  const [result, setResult] = useState<SavesResult>()
  useEffect(() => {
    let live = true
    void api.findSaves(game.id).then((next) => live && setResult(next), () => live && setResult({ ok: false, error: 'Something went wrong. Try again.' }))
    return () => { live = false }
  }, [api, game.id])
  const from = emulator?.name ?? 'the emulator'
  return (
    <Dialog wide readOnly plain title={game.title} confirm="Close" onConfirm={onClose} onClose={onClose}>
      <div className="mod-add emu-form">
        {parts}
        <div className="emu-place">
          <div><h3>{game.file}</h3><p title={game.path}>{game.path}</p></div>
          <button type="button" className="button" title="Copy the path" onClick={() => void navigator.clipboard.writeText(game.path)}>Copy</button>
          <button type="button" className="button" onClick={() => onLink({ to: 'game', id: game.id })}>Show</button>
        </div>
        <dl className="emu-facts">
          <div><dt>Size</dt><dd>{formatSize(game.bytes)}</dd></div>
          <div><dt>Added</dt><dd>{formatDate(game.addedAt)}</dd></div>
          {game.archive && <div><dt>Packed</dt><dd>Unpacked before it starts, if {from} needs that</dd></div>}
        </dl>
        {game.discs && (
          <section>
            <h3>Discs</h3>
            <div className="emu-insert">{game.discs.map((disc) => <button key={disc} type="button" className="button" onClick={() => onDisc(disc)}><Icon name="play" />Disc {disc}</button>)}</div>
            <p className="emu-hint">Play starts the first one. You can change discs in the emulator while you play.</p>
          </section>
        )}
        <section>
          <h3>Saves</h3>
          {!result ? <p>Looking for saves</p>
            : !result.ok ? <p className="old" role="alert">{result.error}</p>
            : result.saves.length > 0 ? (
              <ul className="mod-list emu-saves">
                {result.saves.map((save, at) => (
                  <li key={at}>
                    <div className="mod-words"><span className="deal-title" title={save.name}>{save.name}</span><span className="muted">{formatSize(save.bytes)}, changed {formatDate(save.changedAt)}</span></div>
                    <button type="button" className="button" onClick={() => onLink({ to: 'save', id: game.id, save: at })}>Show</button>
                  </li>
                ))}
              </ul>
            ) : <p>{result.unknown ? `The app does not know where ${from} keeps its saves. Choose the folder in the settings of the emulator.` : 'No saves with the name of this game.'}</p>}
          {result?.ok && result.shared && result.saves.length > 0 && <p className="emu-hint">All games of {from} on this system share these.</p>}
        </section>
      </div>
    </Dialog>
  )
}

export function RemoveEmulator({ state, emulator, games, onConfirm, onClose }: { state: EmulatorsState; emulator: Emulator; games: number; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog danger title={`Remove ${emulator.name}?`} confirm="Remove" onConfirm={onConfirm} onClose={onClose}>
      <p>It leaves this list, with your choices for it. The program and its files stay on this PC.{games > 0 && ` ${gameCount(games)} for ${systemsText(state, emulator.systems)} will use another emulator, or cannot start.`}</p>
    </Dialog>
  )
}

export const errorOf = (result: Result): string | undefined => (result.ok ? undefined : result.error)
