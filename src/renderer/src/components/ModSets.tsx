import { useState, type ReactNode } from 'react'
import { CATEGORY_COLOURS, MOST_CATEGORIES, type CategoryColour, type ImportedSet, type ModCategory, type ModResult, type ModSet, type OpenMods, type OwnMod } from '../../../shared/mods'
import type { NexusState } from '../../../shared/nexus'
import { formatSize, modCount } from '../format'
import { compareSets, conflictsOf, fewNames } from '../mods-view'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { CategoryTag } from './ModParts'
import type { SeveralKind } from './OwnMods'

/** Names from the page, checked as the main process does. */
export const checkName = (text: string) => {
  const name = text.replace(/\s+/g, ' ').trim()
  return name && name.length <= 80 ? { ok: true as const, name } : { ok: false as const, error: 'Names need 1 to 80 characters.' }
}

const MORE = 30
function Names({ title, names, icon = 'puzzle' }: { title: string; names: ReactNode[]; icon?: 'puzzle' | 'plus' | 'close' | 'check' }) {
  if (names.length === 0) return null
  return <section><h3>{title} <span className="muted">{names.length}</span></h3><ul className="mod-names">{names.slice(0, MORE).map((name, i) => <li key={i}><Icon name={icon} /><span>{name}</span></li>)}{names.length > MORE && <li className="muted">and {names.length - MORE} more</li>}</ul></section>
}

/** What several mods at once would mean, before anything is written. */
export function SeveralDialog({ kind, mods, open, nexus, onConfirm, onClose }: { kind: SeveralKind; mods: OwnMod[]; open: OpenMods; nexus: NexusState | undefined; onConfirm: (ids: string[]) => void; onClose: () => void }) {
  const ids = new Set(mods.map(({ id }) => id))
  const acts = kind === 'on' ? mods.filter(({ on }) => !on) : kind === 'off' ? mods.filter(({ on }) => on) : mods
  const same = mods.length - acts.length
  const rest = open.own.filter(({ id }) => !ids.has(id))
  const needers = kind === 'off' || kind === 'remove' ? rest.filter((mod) => mod.on && mod.needs?.some(({ id }) => id !== undefined && ids.has(id) && acts.some((one) => one.id === id && one.on))) : []
  const lacks = kind === 'on' ? [...new Set(acts.flatMap(({ needs }) => (needs ?? []).filter(({ state, id }) => state !== 'on' && !(id && ids.has(id))).map(({ name }) => name)))] : []
  const clashes = kind === 'on' ? acts.filter((mod) => mod.shares.some(({ id, files, same: equal, on }) => files > equal && (on || ids.has(id)))) : []
  const sets = kind === 'remove' ? open.sets.filter((set) => set.mods.some((id) => ids.has(id))) : []
  const files = acts.reduce((sum, mod) => sum + mod.files, 0)
  const premium = nexus?.account === 'premium'
  const [title, confirm] = {
    on: [`Turn on ${modCount(acts.length)}?`, 'Turn on'], off: [`Turn off ${modCount(acts.length)}?`, 'Turn off'], remove: [`Remove ${modCount(acts.length)}?`, 'Remove'], update: [`Update ${modCount(acts.length)}?`, premium ? 'Download' : 'Start']
  }[kind] as [string, string]
  if (acts.length === 0) return <Dialog readOnly title={kind === 'on' ? 'They are all on' : 'They are all off'} confirm="Close" onConfirm={onClose} onClose={onClose}><p>There is nothing to change.</p></Dialog>
  return (
    <Dialog danger={kind === 'remove'} title={title} confirm={confirm} onClose={onClose} onConfirm={() => onConfirm(acts.map(({ id }) => id))}>
      <div className="paragraphs">
        <p>{
          kind === 'on' ? `This puts ${files.toLocaleString('en')} files into the game. The app keeps every file of the game that they replace.`
          : kind === 'off' ? `This takes ${files.toLocaleString('en')} files out of the game, and the files that they replaced come back. The mods stay in the app.`
          : kind === 'remove' ? 'Their files leave the game, and the files that they replaced come back. The app’s own copies go to the Recycle Bin.'
          : premium ? 'The app downloads them one after another. It shows for each one what changes in the game before it writes anything.'
          : 'The app opens one page after another. Nexus Mods asks for a click on its site for each file. Afterwards the app shows what changes in the game before it writes anything.'
        }</p>
        <ul className="mod-facts">
          {lacks.length > 0 && <li data-warns><Icon name="warning" /><span><strong>They need more:</strong> {fewNames(lacks, 5)}. {lacks.length === 1 ? 'It is' : 'These are'} missing or off.</span></li>}
          {clashes.length > 0 && <li><Icon name="layers" /><span><strong>{clashes.length === 1 ? '1 of them shares' : `${clashes.length} of them share`} files with other mods.</strong> The lower one in your list wins.</span></li>}
          {needers.length > 0 && <li data-warns><Icon name="warning" /><span><strong>Other mods need them:</strong> {fewNames(needers.map(({ name }) => name), 5)}.</span></li>}
          {sets.length > 0 && <li><Icon name="info" /><span>They also leave {sets.length === 1 ? 'the set' : 'the sets'} {fewNames(sets.map(({ name }) => name))}.</span></li>}
          {same > 0 && <li><Icon name="check" /><span>{modCount(same)} {same === 1 ? 'is' : 'are'} {kind} already.</span></li>}
        </ul>
        <Names title="Mods" names={acts.map((mod) => <>{mod.name}{kind === 'update' && nexus?.updates[mod.id]?.version && <span className="muted"> {mod.version ? `${mod.version} to ` : ''}{nexus.updates[mod.id]!.version}</span>}</>)} />
        {kind !== 'update' && kind !== 'remove' && <p className="muted">You can undo this in one step.</p>}
      </div>
    </Dialog>
  )
}

export function ResultsDialog({ results, note, onClose }: { results: ModResult[]; note: string | undefined; onClose: () => void }) {
  return (
    <Dialog readOnly title="What happened" confirm="Close" onConfirm={onClose} onClose={onClose}>
      <div className="paragraphs">
        {note && <p>{note}</p>}
        <ul className="mod-facts">{[...results].sort((a, b) => Number(a.ok) - Number(b.ok)).map(({ name, ok, text }, i) => <li key={i} data-warns={ok ? undefined : true}><Icon name={ok ? 'check' : 'warning'} /><span><strong>{name}</strong> {text}</span></li>)}</ul>
      </div>
    </Dialog>
  )
}

const COLOUR_NAMES: Record<CategoryColour, string> = { grey: 'Grey', mint: 'Colour of the theme', green: 'Green', blue: 'Blue', purple: 'Purple', pink: 'Pink', orange: 'Orange', yellow: 'Yellow', red: 'Red' }
const Colours = ({ value, onChange }: { value: CategoryColour; onChange: (colour: CategoryColour) => void }) => (
  <div className="mod-colours" role="group" aria-label="Colour">{CATEGORY_COLOURS.map((one) => <button key={one} type="button" data-colour={one} aria-label={COLOUR_NAMES[one]} title={COLOUR_NAMES[one]} aria-pressed={one === value} onClick={() => onChange(one)} />)}</div>
)

/** Gives one or several mods a category. */
export function CategoryDialog({ mods, open, onSet, onNew, onClose }: { mods: OwnMod[]; open: OpenMods; onSet: (name?: string) => void; onNew: (name: string, colour: CategoryColour) => void; onClose: () => void }) {
  const names = [...new Set([...open.categories.map(({ name }) => name), ...open.own.flatMap(({ category }) => category ?? [])])].sort((a, b) => a.localeCompare(b))
  const now = new Set(mods.map(({ category }) => category))
  const [chosen, setChosen] = useState<string | undefined>(now.size === 1 ? mods[0]!.category : undefined)
  const [text, setText] = useState('')
  const [colour, setColour] = useState<CategoryColour>('mint')
  const [error, setError] = useState<string>()
  const submit = () => {
    if (!text.trim()) return chosen === undefined ? setError('Choose a category, or write a new name.') : onSet(chosen)
    const checked = checkName(text)
    if (!checked.ok) return setError(checked.error)
    const known = names.find((name) => name.toLowerCase() === checked.name.toLowerCase())
    if (known) onSet(known)
    else onNew(checked.name, colour)
  }
  return (
    <Dialog title={mods.length === 1 ? `Category of ${mods[0]!.name}` : `Category of ${modCount(mods.length)}`} confirm="Set" error={error} onConfirm={submit} onClose={onClose}
      aside={mods.some(({ nexus, category }) => nexus || category) && <button type="button" className="link" onClick={() => onSet()}>{mods.some(({ nexus }) => nexus) ? 'Use the one of Nexus Mods' : 'No category'}</button>}>
      <div className="paragraphs">
        {names.length > 0 && <div className="chip-choice">{names.map((name) => <button key={name} type="button" className="chip" aria-pressed={!text.trim() && chosen === name} onClick={() => { setChosen(name); setText(''); setError(undefined) }}><span>{name}</span></button>)}</div>}
        <label className="field">New category<input data-autofocus maxLength={80} spellCheck={false} placeholder="For example Must have" value={text} onChange={({ target }) => { setText(target.value); setError(undefined) }} /></label>
        {text.trim() && <Colours value={colour} onChange={setColour} />}
      </div>
    </Dialog>
  )
}

/** The user's own categories. Those of Nexus Mods get a colour the same way. */
export function CategoriesDialog({ open, busy, onEdit, onDelete, onClose }: { open: OpenMods; busy: boolean; onEdit: (category: Omit<ModCategory, 'id'> & { id?: string }) => void; onDelete: (id: string) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const mine = new Set(open.categories.map(({ name }) => name.toLowerCase()))
  const others = [...new Set(open.own.flatMap(({ category }) => (category && !mine.has(category.toLowerCase()) ? [category] : [])))].sort()
  const count = (name: string) => open.own.filter(({ category }) => category?.toLowerCase() === name.toLowerCase()).length
  const add = () => { const name = checkName(text); if (name.ok) { onEdit({ name: name.name, colour: 'mint' }); setText('') } }
  return (
    <Dialog wide readOnly plain title="Categories" confirm="Close" onConfirm={onClose} onClose={onClose}>
      <div className="mod-add mod-categories">
        <div className="inline-form"><input aria-label="Name of a new category" placeholder="New category" maxLength={80} spellCheck={false} value={text} onChange={({ target }) => setText(target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add() } }} /><button type="button" className="button" disabled={busy || !text.trim() || open.categories.length >= MOST_CATEGORIES} onClick={add}><Icon name="plus" />Add</button></div>
        {open.categories.length > 0 && <section><h3>Yours</h3><ul>{open.categories.map((one) => <CategoryRow key={`${one.id} ${one.name}`} one={one} count={count(one.name)} busy={busy} onEdit={onEdit} onDelete={() => onDelete(one.id)} />)}</ul></section>}
        {others.length > 0 && <section><h3>From Nexus Mods</h3><p className="muted">Choose a colour to make one yours.</p><ul>{others.map((name) => <li key={name}><CategoryTag name={name} /><span className="muted">{modCount(count(name))}</span><span className="toolbar-gap" /><Colours value="grey" onChange={(colour) => onEdit({ name, colour })} /></li>)}</ul></section>}
      </div>
    </Dialog>
  )
}
function CategoryRow({ one, count, busy, onEdit, onDelete }: { one: ModCategory; count: number; busy: boolean; onEdit: (category: ModCategory) => void; onDelete: () => void }) {
  const [text, setText] = useState(one.name)
  const save = () => { const name = checkName(text); if (name.ok && name.name !== one.name) onEdit({ ...one, name: name.name }); else setText(one.name) }
  return (
    <li>
      <CategoryTag name={one.name} colour={one.colour} />
      <input aria-label={`Name of ${one.name}`} maxLength={80} spellCheck={false} disabled={busy} value={text} onChange={({ target }) => setText(target.value)} onBlur={save} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); save() } }} />
      <span className="muted">{modCount(count)}</span>
      <Colours value={one.colour} onChange={(colour) => onEdit({ ...one, colour })} />
      <button type="button" className="icon-button" aria-label={`Delete ${one.name}`} title="Delete. Its mods stay." disabled={busy} onClick={onDelete}><Icon name="trash" /></button>
    </li>
  )
}

export function CompareDialog({ sets, own, first, onClose }: { sets: ModSet[]; own: OwnMod[]; first: string; onClose: () => void }) {
  const now: ModSet = { id: '', name: 'What is on now', current: true, on: own.filter(({ on }) => on).length, mods: own.filter(({ on }) => on).map(({ id }) => id), wants: [] }
  const all = [now, ...sets]
  const [a, setA] = useState(first)
  const [b, setB] = useState(sets.find(({ id }) => id !== first)?.id ?? '')
  const [one, two] = [all.find(({ id }) => id === a) ?? now, all.find(({ id }) => id === b) ?? now]
  const { first: onlyA, second: onlyB, both, order } = compareSets(one, two)
  const name = (id: string) => own.find((mod) => mod.id === id)?.name ?? 'A mod that is gone'
  const choose = (label: string, value: string, set: (id: string) => void) => <label className="field">{label}<select value={value} onChange={({ target }) => set(target.value)}>{all.map((each) => <option key={each.id} value={each.id}>{each.name}</option>)}</select></label>
  return (
    <Dialog wide readOnly plain title="Compare two sets" confirm="Close" onConfirm={onClose} onClose={onClose}>
      <div className="mod-add">
        <div className="mod-fields">{choose('First', a, setA)}{choose('Second', b, setB)}</div>
        <p role="status">{a === b ? 'Choose two that are not the same.' : onlyA.length + onlyB.length === 0 ? (order ? 'Both have the same mods on, but in another order.' : 'They are the same.') : `${modCount(both.length)} in both${order ? ', but in another order' : ''}.`}</p>
        <div className="mod-compare"><Names title={`Only in ${one.name}`} names={onlyA.map(name)} /><Names title={`Only in ${two.name}`} names={onlyB.map(name)} /></div>
        <Names title="In both" icon="check" names={both.map(name)} />
      </div>
    </Dialog>
  )
}

/** What a set from a file has, before it is kept. */
export function ImportDialog({ set, canGet, onImport, onClose }: { set: ImportedSet; canGet: boolean; onImport: (name: string, gets: boolean) => void; onClose: () => void }) {
  const [text, setText] = useState(set.name)
  const [gets, setGets] = useState(true)
  const [error, setError] = useState<string>()
  const here = set.mods.filter(({ have }) => have)
  const missing = set.mods.filter(({ have, nexus }) => !have && nexus)
  const lost = set.mods.filter(({ have, nexus }) => !have && !nexus)
  const other = here.filter(({ have, version }) => version && have!.version && have!.version !== version)
  const line = ({ name, version, on, notes }: ImportedSet['mods'][number]) => <>{name} <span className="muted">{[version, !on && 'off', notes && `“${notes}”`].filter(Boolean).join(', ')}</span></>
  const submit = () => {
    const checked = checkName(text)
    if (checked.ok) onImport(checked.name, gets && canGet && missing.length > 0)
    else setError(checked.error)
  }
  return (
    <Dialog wide title="Add this set?" confirm={gets && canGet && missing.length > 0 ? `Add it and get ${missing.length}` : 'Add the set'} error={error} onConfirm={submit} onClose={onClose}
      aside={missing.length > 0 && canGet && <label className="check"><input type="checkbox" checked={gets} onChange={({ target }) => setGets(target.checked)} /><span>Get the missing mods</span></label>}>
      <div className="mod-add">
        <label className="field">Name<input maxLength={80} spellCheck={false} value={text} onChange={({ target }) => { setText(target.value); setError(undefined) }} /></label>
        <ul className="mod-facts">
          {set.other && <li data-warns><Icon name="warning" /><span><strong>It was made for {set.game || 'another game'}.</strong> Its mods probably do not fit this game.</span></li>}
          <li><Icon name="check" /><span><strong>You have {here.length} of {modCount(set.mods.length)}.</strong> Nothing in the game changes until you use the set.</span></li>
          {other.length > 0 && <li><Icon name="info" /><span>You have another version of {fewNames(other.map(({ name }) => name))}. The app uses yours.</span></li>}
          {missing.length > 0 && <li><Icon name="installed" /><span>The app can get {modCount(missing.length)} from Nexus Mods, one after another. Each one goes through the same checks as any other mod.</span></li>}
          {lost.length > 0 && <li data-warns><Icon name="warning" /><span>{modCount(lost.length)} did not come from Nexus Mods, so you have to add {lost.length === 1 ? 'it' : 'them'} by hand.</span></li>}
        </ul>
        <Names title="You have" icon="check" names={here.map(line)} />
        <Names title="The app can get" icon="plus" names={missing.map(line)} />
        <Names title="Not on Nexus Mods" icon="close" names={lost.map(line)} />
      </div>
    </Dialog>
  )
}

/** One line for the head of a game. */
export const Totals = ({ mods, on, bytes, keptBytes, updates, problems, conflicts }: { mods: number; on: number; bytes: number; keptBytes: number; updates: number; problems: number; conflicts: number }) => (
  <p className="mod-totals">
    {[`${on} of ${modCount(mods)} on`, formatSize(bytes), keptBytes > 0 && `${formatSize(keptBytes)} of the game’s own files kept`, updates > 0 && (updates === 1 ? '1 update' : `${updates} updates`), conflicts > 0 && (conflicts === 1 ? '1 mod in conflict' : `${conflicts} mods in conflict`), problems > 0 && (problems === 1 ? '1 with a problem' : `${problems} with a problem`)].filter(Boolean).map((text) => <span key={String(text)}>{text}</span>)}
  </p>
)
export const countConflicts = (own: OwnMod[]): number => own.filter((mod) => conflictsOf(mod).length > 0).length
