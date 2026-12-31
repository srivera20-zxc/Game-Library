import { useEffect, useMemo, useRef, useState } from 'react'
import { MOST_MOD_NOTE, type ModLogEntry, type OpenMods, type OwnMod, type OwnModFile } from '../../../shared/mods'
import type { NexusState } from '../../../shared/nexus'
import { formatDate, formatSize } from '../format'
import { useFound } from '../useFound'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import { BackButton, CategoryTag, Choice, FileTree } from './ModParts'
import type { ModsApi } from './Mods'
import { Changes } from './NexusParts'
import { modMenu, type ModActions } from './OwnMods'
import { Menu } from './Popup'
import { State } from './States'

interface Props {
  api: ModsApi
  gameId: string
  mod: OwnMod
  open: OpenMods
  nexus: NexusState | undefined
  locked: boolean
  pending: ReadonlySet<string>
  run: Run
  actions: ModActions
  onGet: (items: { modId: number; name: string }[]) => void
  onBack: () => void
}

const LOG: Record<ModLogEntry['what'], string> = { added: 'Added', takenOver: 'Taken over from the game', updated: 'Updated', wentBack: 'Went back', on: 'Turned on', off: 'Turned off' }
const STATES: Record<OwnModFile['state'], string> = { used: '', same: 'Same file in', covered: 'Used from', changed: 'Changed since', missing: 'Missing in the game', off: '' }

/** Goes one step back with Escape, and not to the list of games. */
export function useBack(onBack: () => void) {
  const back = useRef<HTMLButtonElement>(null)
  const latest = useRef(onBack)
  latest.current = onBack
  useEffect(() => {
    back.current?.focus({ focusVisible: false })
    back.current?.closest('main')?.scrollTo(0, 0)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open], [role="menu"], .popover')) return
      event.preventDefault()
      latest.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return back
}

/** Everything about one mod in the app. */
export function OwnModView({ api, gameId, mod, open, nexus, locked, pending, run, actions, onGet, onBack }: Props) {
  const back = useBack(onBack)
  const { found, retry } = useFound(`${mod.id} ${mod.on} ${mod.version} ${mod.changed ?? 0} ${mod.quiet ?? ''} ${open.own.filter(({ on }) => on).map(({ id }) => id).join()}`, () => api.readOwnMod(gameId, mod.id))
  // The files stay while they are read again.
  const last = useRef(found)
  if (found) last.current = found
  const details = last.current?.ok ? last.current.data : undefined
  const update = nexus?.updates[mod.id]
  const blocked = open.block !== undefined
  const colour = open.categories.find(({ name }) => name === mod.category)?.colour
  const sets = open.sets.filter(({ mods }) => mods.includes(mod.id))
  const missing = (mod.needs ?? []).filter(({ state }) => state === 'missing')
  const facts = [
    ['Version', mod.version], ['Files', `${mod.files.toLocaleString('en')}, ${formatSize(mod.bytes)}`], ['Goes to', mod.into || 'The folder of the game'], ['Added', formatDate(mod.addedAt)], ['From the file', mod.file],
    ['Sets', sets.map(({ name }) => name).join(', ')], ['Made for', details?.made.join(', ')]
  ] as const
  return (
    <article className="nexus-page mod-own">
      <div className="nexus-bar">
        <BackButton label="Your mods" buttonRef={back} onClick={onBack} />
        <span className="toolbar-gap" />
        {update && !blocked && <button type="button" className="button primary" disabled={locked} onClick={() => actions.update(mod)}><Icon name="arrow" className="up" />{update.version ? `Update to ${update.version}` : 'Update'}</button>}
        {mod.nexus && nexus && <button type="button" className="button" onClick={() => void run('nexusLink', () => api.openNexusLink({ to: 'mod', gameId, modId: mod.nexus!.modId }))}>Open on Nexus Mods<Icon name="open" /></button>}
        {!locked && <Menu label={`More for ${mod.name}`} items={modMenu(mod, { linked: nexus !== undefined, blocked, update }, actions)} />}
      </div>
      <header className="mod-own-head">
        <input type="checkbox" role="switch" aria-label={`Use ${mod.name}`} checked={mod.on} disabled={locked || (blocked && !mod.on)} onChange={({ target }) => actions.change({ do: 'switch', ids: [mod.id], on: target.checked })} />
        <div><h2>{mod.name}</h2><p className="muted">{mod.on ? 'On' : 'Off'}</p></div>
        <button type="button" className="mod-tag-button" title="Set the category" onClick={() => actions.category([mod])}>{mod.category ? <CategoryTag name={mod.category} colour={colour} /> : <><Icon name="tag" />Set a category</>}</button>
      </header>
      <dl className="mod-own-facts">{facts.map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd title={value}>{value}</dd></div>)}</dl>
      {mod.on && mod.unused && <p className="old">Other mods win every file of this one, so it does nothing now.</p>}
      {mod.on && mod.older && <p className="old">Its page names version {mod.older.made} of the game, and {mod.older.now} is installed. It can still work. Look at its page for a newer file.</p>}
      {update && update.changes.length > 0 && <details className="fallback"><summary>What is new in {update.version || 'the newer version'}</summary><Changes lines={update.changes} /></details>}

      <div className="mod-own-columns">
        <section>
          <h2>Files</h2>
          {!last.current ? <p role="status" className="muted">Reading the files</p> : !details ? <State alert title="This did not work" text={last.current.ok ? undefined : last.current.error}><button type="button" className="button" onClick={retry}>Try again</button></State> : <Files files={details.files} total={details.total} />}
        </section>
        <div className="mod-own-side">
          {(mod.needs?.length ?? 0) > 0 && (
            <section>
              <h2>What it needs</h2>
              <ul className="mod-small-list">
                {mod.needs!.map(({ modId, name, state, id }) => (
                  <li key={modId}><Icon name={state === 'on' ? 'check' : 'warning'} /><span>{name}</span>
                    {state === 'on' ? <span className="muted">On</span> : state === 'off' ? <button type="button" className="link" disabled={locked || blocked} onClick={() => actions.change({ do: 'switch', ids: [id!], on: true })}>Turn on</button> : <button type="button" className="link" disabled={blocked} onClick={() => onGet([{ modId, name }])}>Get it</button>}
                  </li>
                ))}
              </ul>
              {missing.length > 1 && <button type="button" className="button compact" disabled={blocked} onClick={() => onGet(missing.map(({ modId, name }) => ({ modId, name })))}>Get all {missing.length}</button>}
            </section>
          )}
          {mod.shares.length > 0 && (
            <section>
              <h2>Same files as</h2>
              <ul className="mod-small-list">
                {mod.shares.map(({ id, name, files, same, wins, on }) => (
                  <li key={id}><Icon name="layers" /><span>{name}<span className="muted">{files === same ? `${files} the same in both, so it does not matter` : `${files - same} of ${files} differ. ${!on || !mod.on ? 'Not both are on.' : wins ? 'This mod wins.' : `${name} wins.`}`}</span></span>
                    {files > same && !blocked && <button type="button" className="link" disabled={locked} onClick={() => actions.change(wins ? { do: 'win', winner: id, loser: mod.id } : { do: 'win', winner: mod.id, loser: id })}>{wins ? 'Let the other win' : 'Let this one win'}</button>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {details && <Notes key={mod.id} saved={details.notes} busy={pending.has('mods')} onSave={(text) => actions.change({ do: 'notes', id: mod.id, text })} />}
          {details && details.log.length > 0 && (
            <section>
              <h2>History</h2>
              <ol className="mod-log">{details.log.toReversed().map(({ at, what, version }, i) => <li key={i}><span>{LOG[what]}{version && (what === 'added' || what === 'updated' || what === 'wentBack') ? `, version ${version}` : ''}</span><time className="muted" dateTime={at}>{formatDate(at)}</time></li>)}</ol>
            </section>
          )}
        </div>
      </div>
    </article>
  )
}

type Shown = 'all' | 'shared' | 'replaces' | 'broken'
const SHOWN: Record<Shown, [string, (file: OwnModFile) => boolean]> = {
  all: ['All', () => true], shared: ['Shared', ({ by }) => by !== undefined], replaces: ['Replaces', ({ replaces }) => replaces === true], broken: ['Changed', ({ state }) => state === 'changed' || state === 'missing']
}
function Files({ files, total }: { files: OwnModFile[]; total: number }) {
  const [shown, setShown] = useState<Shown>('all')
  const all = (Object.keys(SHOWN) as Shown[]).map((id) => [id, files.filter(SHOWN[id][1])] as const).filter(([id, list]) => id === 'all' || list.length > 0)
  const list = all.find(([id]) => id === shown)?.[1] ?? files
  const tree = useMemo(() => list.map(({ path, bytes, state, by, replaces }) => {
    const words = [STATES[state] && `${STATES[state]}${by ? ` ${by}` : ''}`, replaces && 'Replaces a file of the game'].filter(Boolean).join('. ')
    return { path, bytes, warns: state === 'changed' || state === 'missing', ...(words && { note: words }) }
  }), [files, shown])
  return (
    <>
      {all.length > 1 && <Choice label="Which files" all={all.map(([id, some]) => [id, `${SHOWN[id][0]} ${some.length.toLocaleString('en')}`] as const)} value={shown} onChange={setShown} />}
      <FileTree key={shown} files={tree} label="Files of the mod" />
      {total > files.length && <p className="muted">These are the first {files.length.toLocaleString('en')} of {total.toLocaleString('en')} files.</p>}
    </>
  )
}

function Notes({ saved, busy, onSave }: { saved: string; busy: boolean; onSave: (text: string) => void }) {
  const [text, setText] = useState(saved)
  const kept = useRef(saved)
  const isNew = text.trim() !== kept.current
  const save = () => {
    if (!isNew || busy) return
    kept.current = text.trim()
    onSave(text)
  }
  return (
    <section>
      <h2><label htmlFor="mod-notes">Notes</label></h2>
      <textarea id="mod-notes" rows={4} maxLength={MOST_MOD_NOTE} placeholder="Settings, keys, or why it is off" value={text} onChange={({ target }) => setText(target.value)} onBlur={save} />
      {isNew && <button type="button" className="button compact" disabled={busy} onClick={save}>Save the note</button>}
    </section>
  )
}
