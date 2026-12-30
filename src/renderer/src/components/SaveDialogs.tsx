import { useEffect, useState } from 'react'
import { KIND_TEXT, MOST_LABEL, MOST_NOTE, type Backup, type BackupInside, type Extras, type RestorePlan, type RestorePlanResult, type SavesState } from '../../../shared/saves'
import { backupCount, fileCount, formatBytes, formatExact, rowsOf, usableIds, type SaveAsking, type SavesApi } from '../saves'
import type { Run } from '../useLibrary'
import { Dialog } from './Dialog'
import { Icon } from './Icon'

interface Props {
  api: SavesApi
  state: SavesState
  asking: SaveAsking
  run: Run
  onAsk: (asking: SaveAsking) => void
  onClose: () => void
}

export function SaveDialogs({ api, state, asking, run, onAsk, onClose }: Props) {
  switch (asking.kind) {
    case 'note': return <NoteDialog title={asking.title} onClose={onClose} onBackUp={(note) => { onClose(); void run('saves', () => api.backUpSaves([asking.gameId], note)) }} />
    case 'all': return <BackUpAll state={state} ids={asking.ids} onClose={onClose} onBackUp={(note) => { onClose(); void run('saves', () => api.backUpSaves(asking.ids, note)) }} />
    case 'inside': return <Inside key={asking.backup.id} api={api} asking={asking} onRestore={() => onAsk({ kind: 'restore', backup: asking.backup })} onClose={onClose} />
    case 'restore': return <Restore key={asking.backup.id} api={api} asking={asking} run={run} onClose={onClose} />
    case 'label': return <LabelDialog api={api} asking={asking} run={run} onClose={onClose} />
    case 'delete': return <Delete backups={asking.backups} onClose={onClose} onDelete={() => { onClose(); void run('saves', () => api.removeBackups(asking.backups.map(({ id }) => id)), `${backupCount(asking.backups.length)} moved to the Recycle Bin.`) }} />
  }
}

function NoteField({ note, onNote }: { note: string; onNote: (note: string) => void }) {
  return <label className="field">Note, if you like<input autoFocus maxLength={MOST_NOTE} placeholder="For example: before the last boss" value={note} onChange={({ target }) => onNote(target.value)} /></label>
}

function NoteDialog({ title, onBackUp, onClose }: { title: string; onBackUp: (note: string | undefined) => void; onClose: () => void }) {
  const [note, setNote] = useState('')
  return (
    <Dialog title={`Back up ${title}`} confirm="Back up" onClose={onClose} onConfirm={() => onBackUp(note.trim() || undefined)}>
      <NoteField note={note} onNote={setNote} />
    </Dialog>
  )
}

const MOST_NAMES = 8

function BackUpAll({ state, ids, onBackUp, onClose }: { state: SavesState; ids: string[] | undefined; onBackUp: (note: string | undefined) => void; onClose: () => void }) {
  const [note, setNote] = useState('')
  const wanted = new Set(ids ?? usableIds(state))
  const rows = rowsOf(state).filter(({ game }) => wanted.has(game.id))
  const rest = rows.length - MOST_NAMES
  return (
    <Dialog title={rows.length === 1 ? `Back up ${rows[0]!.game.title}` : `Back up ${rows.length.toLocaleString('en')} games`} confirm="Back up" onClose={onClose} onConfirm={() => onBackUp(note.trim() || undefined)}>
      <div className="paragraphs">
        {rows.length > 1 && <ul className="mod-files" tabIndex={0} aria-label="Games">{rows.slice(0, MOST_NAMES).map(({ game }) => <li key={game.id}><span>{game.title}</span></li>)}{rest > 0 && <li className="muted">and {rest.toLocaleString('en')} more</li>}</ul>}
        <p>Games whose saves are the same as in their last backup are skipped.</p>
        <NoteField note={note} onNote={setNote} />
      </div>
    </Dialog>
  )
}

function LabelDialog({ api, asking: { gameId, place }, run, onClose }: { api: SavesApi; asking: Extract<SaveAsking, { kind: 'label' }>; run: Run; onClose: () => void }) {
  const [label, setLabel] = useState(place.label)
  return (
    <Dialog title="Name this place" confirm="Save" onClose={onClose} onConfirm={() => { onClose(); void run('saves', () => api.changeSaves({ do: 'label', id: gameId, place: place.id, label })) }}>
      <label className="field">Name<input autoFocus maxLength={MOST_LABEL} value={label} onFocus={({ target }) => target.select()} onChange={({ target }) => setLabel(target.value)} /></label>
      <p className="muted save-under">Leave it empty for the usual name.</p>
    </Dialog>
  )
}

function Delete({ backups, onDelete, onClose }: { backups: Extract<SaveAsking, { kind: 'delete' }>['backups']; onDelete: () => void; onClose: () => void }) {
  const pinned = backups.filter((one) => one.pinned).length
  const [one] = backups
  return (
    <Dialog danger title={backups.length === 1 ? `Delete this backup of ${one!.title}?` : `Delete ${backupCount(backups.length)}?`} confirm="Delete" onClose={onClose} onConfirm={onDelete}>
      {pinned > 0 && <p className="removals-warning"><Icon name="warning" /><span>{backups.length === 1 ? 'You wanted to keep it for good.' : `${pinned} of them you wanted to keep for good.`}</span></p>}
      <p>{backups.length === 1 ? `It is from ${formatExact(one!.at)}. ` : ''}{backups.length === 1 ? 'It goes' : 'They go'} to the Recycle Bin. The saves of your games stay as they are.</p>
    </Dialog>
  )
}

const WAITING = (online: boolean | undefined): string => (online ? 'This backup is only in the cloud. The app has asked for it and waits until it is here.' : 'Reading the backup.')

function Inside({ api, asking: { backup }, onRestore, onClose }: { api: SavesApi; asking: { backup: Backup }; onRestore: () => void; onClose: () => void }) {
  const [inside, setInside] = useState<BackupInside>()
  const [error, setError] = useState<string>()
  const [search, setSearch] = useState('')
  useEffect(() => {
    let live = true
    api.readBackup(backup.id).then((answer) => live && (answer.ok ? setInside(answer.inside) : setError(answer.error)), () => live && setError('Something went wrong. Try again.'))
    return () => { live = false }
  }, [api, backup.id])
  const wanted = search.trim().toLowerCase()
  const shown = inside?.files.filter(({ path }) => path.toLowerCase().includes(wanted)) ?? []
  const rest = inside ? inside.total - inside.files.length : 0
  return (
    <Dialog wide readOnly plain title={backup.title} confirm="Close" onConfirm={onClose} onClose={onClose} aside={inside && <button type="button" className="button" onClick={onRestore}><Icon name="undo" />Restore</button>}>
      <div className="mod-add save-inside">
        <p className="muted">{[formatExact(backup.at), KIND_TEXT[backup.kind], formatBytes(backup.bytes)].join(', ')}{backup.note && <><br /><span className="save-quote">{backup.note}</span></>}</p>
        {error ? <p className="removals-warning" role="alert"><Icon name="warning" /><span>{error}</span></p> : !inside ? <p role="status">{WAITING(backup.online)}</p> : <>
          <section>
            <h3>Places</h3>
            <ul className="save-parts">{inside.places.map((place, i) => <li key={i}><span className="mod-words"><span>{place.label}</span><span className="muted" title={place.was}>{place.was}</span></span><span className="muted">{fileCount(place.files)}, {formatBytes(place.bytes)}</span></li>)}</ul>
          </section>
          <section>
            <div className="save-files-head"><h3>Files <span className="muted">{inside.total.toLocaleString('en')}</span></h3>{inside.files.length > 8 && <input type="text" aria-label="Search files" placeholder="Search files" maxLength={100} spellCheck={false} value={search} onChange={({ target }) => setSearch(target.value)} />}</div>
            <ul className="mod-files" tabIndex={0} aria-label="Files in this backup">
              {shown.map(({ place, path, bytes }) => <li key={`${place}\\${path}`}><span>{path}</span><span className="muted">{formatBytes(bytes)}</span></li>)}
              {shown.length === 0 && <li className="muted">No file fits.</li>}
              {rest > 0 && <li className="muted">and {rest.toLocaleString('en')} more</li>}
            </ul>
          </section>
          {inside.missed.length > 0 && <p className="removals-warning"><Icon name="warning" /><span>These could not be read, so they are missing here: {inside.missed.slice(0, 5).join(', ')}{inside.missed.length > 5 && ` and ${inside.missed.length - 5} more`}</span></p>}
          {inside.left > 0 && <p className="muted">{fileCount(inside.left)} left out on purpose, such as logs, caches and programs.</p>}
        </>}
      </div>
    </Dialog>
  )
}

function Restore({ api, asking: { backup }, run, onClose }: { api: SavesApi; asking: { backup: Backup }; run: Run; onClose: () => void }) {
  const [plan, setPlan] = useState<RestorePlan>()
  const [error, setError] = useState<string>()
  const [extras, setExtras] = useState<Extras>('keep')
  const [busy, setBusy] = useState(true)
  const take = async (asked: Promise<RestorePlanResult>) => {
    setBusy(true)
    const answer = await asked.catch((): RestorePlanResult => ({ ok: false, error: 'Something went wrong. Try again.' }))
    setBusy(false)
    setError(answer.ok ? undefined : answer.error)
    if (answer.ok && answer.plan) setPlan(answer.plan)
  }
  const [look] = useState(() => () => void take(api.planRestore(backup.id)))
  useEffect(look, [look])
  const ready = plan?.places.filter(({ state }) => state === 'ready') ?? []
  const never = plan?.places.filter(({ state }) => state === 'never') ?? []
  const { new: added, replace, same, extra } = plan?.count ?? { new: 0, replace: 0, same: 0, extra: 0 }
  const goes = extras === 'remove' ? extra : 0
  const nothing = added + replace + goes === 0
  const can = plan !== undefined && !busy && ready.length > 0 && !nothing
  const confirm = () => {
    if (!plan) return error ? look() : undefined
    if (nothing || ready.length === 0) return onClose()
    if (busy) return
    onClose()
    void run('saves', () => api.restoreSaves(plan.token, extras))
  }
  const rest = plan ? added + replace + extra - plan.files.length : 0
  const isNewer = plan?.changedAt !== undefined && plan.changedAt > backup.at
  return (
    <Dialog wide title={`Restore ${backup.title}`} confirm={plan ? (nothing || ready.length === 0 ? 'Close' : 'Restore') : error ? 'Try again' : 'Restore'} readOnly={plan !== undefined && !can && !busy} plain={!can} error={plan ? error : undefined} onConfirm={confirm} onClose={onClose}>
      <div className="mod-add save-restore">
        <p>Your saves go back to how they were on <strong>{formatExact(backup.at)}</strong>.{backup.note && <span className="save-quote">{backup.note}</span>}</p>
        {!plan ? (error ? <p className="removals-warning" role="alert"><Icon name="warning" /><span>{error}</span></p> : <p role="status">{WAITING(backup.online)}</p>) : <>
          <ul className="save-parts">
            {plan.places.map((place, i) => (
              <li key={i} data-state={place.state}>
                <span className="mod-words"><span>{place.label}</span><span className="muted" title={place.to ?? place.was}>{place.state === 'ask' ? `It was in ${place.was}. This PC does not have that place, so choose where it goes.` : place.state === 'never' ? (place.is === 'registry' ? 'In the Windows registry. The app backs it up but does not write there.' : 'Tied to your account by the Xbox app. The app backs it up but cannot put it back.') : place.to}</span></span>
                {place.state === 'ask' ? <button type="button" className="button" disabled={busy} onClick={() => void take(api.pickRestorePlace(plan.token, i))}>Choose folder</button> : <span className="muted">{fileCount(place.files)}</span>}
              </li>
            ))}
          </ul>
          {ready.length > 0 && <>
            <ul className="mod-facts">
              {nothing && extra === 0 ? <li><Icon name="check" /><span><strong>Nothing would change.</strong> The saves on this PC are the same as in this backup.</span></li>
                : <li><Icon name="undo" /><span><strong>{[replace > 0 && `Replaces ${fileCount(replace)}`, added > 0 && `${replace > 0 ? 'adds' : 'Adds'} ${fileCount(added)}`].filter(Boolean).join(' and ') || 'Every file of the backup is here already'}.</strong> {same > 0 && replace + added > 0 && `${same === 1 ? '1 is' : `${same.toLocaleString('en')} are`} the same already.`}</span></li>}
              {!(nothing && extra === 0) && <li><Icon name="shield" /><span><strong>Your present saves are backed up first.</strong> You can go back to them.</span></li>}
              {isNewer && replace > 0 && <li data-warns><Icon name="warning" /><span><strong>Your present saves are newer.</strong> They are from {formatExact(plan.changedAt!)}.</span></li>}
              {plan.shared && <li data-warns><Icon name="warning" /><span><strong>Other games are in it too.</strong> This emulator keeps the saves of all its games together, so all of them go back.</span></li>}
              {plan.missed > 0 && <li data-warns><Icon name="warning" /><span><strong>This backup is not complete.</strong> {fileCount(plan.missed)} could not be read when it was made.</span></li>}
              {plan.steam && <li><Icon name="info" /><span><strong>Steam may ask which saves to keep.</strong> Choose the ones on this PC, or Steam brings back the others.</span></li>}
            </ul>
            {extra > 0 && (
              <div className="mod-choices" role="radiogroup" aria-label="Files that came after the backup">
                <p>{extra === 1 ? '1 file came' : `${extra.toLocaleString('en')} files came`} after this backup.</p>
                <label><input type="radio" name="extras" checked={extras === 'keep'} onChange={() => setExtras('keep')} /><span><strong>Leave {extra === 1 ? 'it' : 'them'} there</strong><span className="muted">Best in most games. New slots stay.</span></span></label>
                <label><input type="radio" name="extras" checked={extras === 'remove'} onChange={() => setExtras('remove')} /><span><strong>Remove {extra === 1 ? 'it' : 'them'}</strong><span className="muted">Exactly as it was then. The backup of your present saves has {extra === 1 ? 'it' : 'them'}.</span></span></label>
              </div>
            )}
            {plan.files.length > 0 && (
              <ul className="mod-files" tabIndex={0} aria-label="Files that change" data-busy={busy || undefined}>
                {plan.files.map(({ place, path, state }) => <li key={`${place}\\${path}`}><span>{path}</span><span className="badge">{state === 'new' ? 'New' : state === 'replace' ? 'Replaced' : extras === 'keep' ? 'Stays' : 'Removed'}</span></li>)}
                {rest > 0 && <li className="muted">and {rest.toLocaleString('en')} more</li>}
              </ul>
            )}
          </>}
          {ready.length === 0 && never.length === plan.places.length && <p className="removals-warning"><Icon name="warning" /><span>The app cannot put this backup back. You can look inside it and open its file.</span></p>}
        </>}
      </div>
    </Dialog>
  )
}
