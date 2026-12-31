import { memo, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { blockText, isRefusal, type FoundMod, type ModChange, type ModLink, type OpenMods, type OwnMod } from '../../../shared/mods'
import type { NexusState, NexusUpdate } from '../../../shared/nexus'
import { formatSize, modCount } from '../format'
import { NOTHING_SELECTED, selectRange, toggleGame } from '../library'
import { canOrder, categoryOf, conflictsOf, countOwn, fewNames, groupOwn, listOwn, NO_CATEGORY, NO_OWN_FILTERS, OWN_SORTS, ownChips, SOURCES, toggle, TRAITS, type OwnSort, type OwnView, type Trait } from '../mods-view'
import { useOrder } from '../order'
import { Icon } from './Icon'
import { CategoryTag, Chips, Choice, FilterChip, SearchBox, SortDirection } from './ModParts'
import { sizeLine } from './Mods'
import { Menu, Popover, type MenuItem } from './Popup'

export type SeveralKind = 'on' | 'off' | 'remove' | 'update'
/** What a list or a page of a mod can ask for. */
export interface ModActions {
  change: (change: ModChange) => void
  /** Shows first what would happen. */
  several: (kind: SeveralKind, mods: OwnMod[]) => void
  category: (mods: OwnMod[]) => void
  update: (mod: OwnMod) => void
  source: (mod: OwnMod) => void
  forget: (mod: OwnMod) => void
  /** Its page on Nexus Mods. */
  page: (modId: number) => void
  open: (id: string) => void
  follow: (link: ModLink) => void
  remove: (mod: OwnMod) => void
  found: (mod: FoundMod, how: 'delete' | 'takeOver') => void
}

interface Props {
  open: OpenMods
  nexus: NexusState | undefined
  view: OwnView
  onView: (view: OwnView) => void
  online: boolean
  canAdd: boolean
  busy: boolean
  actions: ModActions
  onAdd: () => void
  onRetry: () => void
  onConflicts: () => void
}

const FEW = 12

export function OwnMods({ open, nexus, view, onView, online, canAdd, busy, actions, onAdd, onRetry, onConflicts }: Props) {
  const { block, own, found, sets, manager, stuck, categories } = open
  const changed = own.reduce((sum, mod) => sum + (mod.changed ?? 0), 0)
  const locked = busy || stuck !== undefined
  const updates = useMemo(() => new Set(Object.keys(nexus?.updates ?? {})), [nexus?.updates])
  // Moved here, and written a moment after the last move. Several steps with the keys are then one change.
  const [moved, setMoved] = useState<string[]>()
  const sent = useRef<string>(undefined)
  const inOrder = useMemo(() => {
    const byId = new Map(own.map((mod) => [mod.id, mod]))
    const mods = moved?.flatMap((id) => byId.get(id) ?? [])
    return mods?.length === own.length ? mods : own
  }, [moved, own])
  const shown = useMemo(() => listOwn(inOrder, view, updates, sets), [inOrder, view, updates, sets])
  const groups = useMemo(() => (view.grouped ? groupOwn(shown) : undefined), [shown, view.grouped])
  const listed = useMemo(() => (groups ? groups.flatMap(({ mods }) => mods) : shown).map(({ id }) => id), [groups, shown])
  const colours = useMemo(() => new Map(categories.map(({ name, colour }) => [name, colour])), [categories])
  const isOrdered = canOrder(view) && !block && !stuck && own.length > 1
  const move = (mods: OwnMod[]) => { sent.current = undefined; setMoved(mods.map(({ id }) => id)) }
  const { list, dragged, handle } = useOrder(inOrder, move)
  const now = own.map(({ id }) => id).join()
  useEffect(() => {
    if (!moved || busy || dragged) return
    const wanted = moved.join()
    // It is so now, or it was asked for and did not work.
    if (wanted === now || sent.current === wanted) return setMoved(undefined)
    const timer = setTimeout(() => { sent.current = wanted; actions.change({ do: 'order', ids: moved }) }, 600)
    return () => clearTimeout(timer)
  }, [moved, busy, dragged, now])

  const [selecting, setSelecting] = useState(false)
  const [selection, setSelection] = useState(NOTHING_SELECTED)
  const chosen = useMemo(() => own.filter(({ id }) => selection.ids.has(id)), [own, selection])
  const stop = () => { setSelecting(false); setSelection(NOTHING_SELECTED) }
  const last = useRef<string>(undefined)
  const click = (event: Pick<MouseEvent, 'ctrlKey' | 'shiftKey' | 'metaKey'>, id: string) => {
    if (!selecting && !event.ctrlKey && !event.shiftKey && !event.metaKey) return actions.open(id)
    setSelecting(true)
    setSelection((now) => (event.shiftKey ? selectRange(now, listed, last.current ?? id, id) : toggleGame(now, id)))
    last.current = id
  }
  const place = (id: string, to: 'up' | 'down' | 'first' | 'last') => {
    const from = inOrder.findIndex((mod) => mod.id === id)
    const rest = inOrder.toSpliced(from, 1)
    move(rest.toSpliced(to === 'first' ? 0 : to === 'last' ? rest.length : from + (to === 'up' ? -1 : 1), 0, inOrder[from]!))
  }

  const keys = useRef<(event: KeyboardEvent) => void>(undefined)
  keys.current = (event) => {
    if (event.defaultPrevented || document.querySelector('dialog[open], [role="menu"], .popover')) return
    const isTyping = event.target instanceof HTMLElement && event.target.matches('input:not([type="checkbox"]), textarea, select')
    if (event.key === 'Escape' && selecting) {
      event.preventDefault()
      stop()
    } else if (event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey) && !isTyping && own.length > 0) {
      event.preventDefault()
      setSelecting(true)
      setSelection({ ids: new Set(listed) })
    } else if (event.key === 'Delete' && selecting && chosen.length > 0 && !isTyping && !locked) {
      event.preventDefault()
      actions.several('remove', chosen)
    }
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current?.(event)
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [])

  // Rows only draw again when something about their own mod is new, so they get functions that never change.
  const latest = useRef({ click, place, actions, onConflicts, handle })
  latest.current = { click, place, actions, onConflicts, handle }
  const [stable] = useState((): RowActions => ({
    click: (event, id) => latest.current.click(event, id), place: (id, to) => latest.current.place(id, to), on: (id, on) => latest.current.actions.change({ do: 'switch', ids: [id], on }),
    handle: (id, at) => latest.current.handle(id, at), do: () => latest.current.actions, conflicts: () => latest.current.onConflicts()
  }))
  const row = (mod: OwnMod, at: number) => (
    <ModRow key={mod.id} mod={mod} at={at} count={own.length} actions={stable} update={nexus?.updates[mod.id]} linked={nexus !== undefined} colour={mod.category ? colours.get(mod.category) : undefined} locked={locked} blocked={block !== undefined}
      ordered={isOrdered} held={dragged === mod.id} selecting={selecting} selected={selection.ids.has(mod.id)} />
  )

  const showsOwn = view.sources.length === 0 || view.sources.some((one) => one === 'nexus' || one === 'file')
  const isFiltered = countOwn(view) > 0 || view.search.trim() !== ''
  const words = view.search.trim().toLowerCase()
  const others = found.filter((mod) => (view.sources.length === 0 ? true : view.sources.includes(mod.item ? 'workshop' : 'found')) && mod.name.toLowerCase().includes(words) && (view.on === 'any' || (view.on === 'off') === Boolean(mod.off)) && view.categories.length + view.traits.length === 0)
  const places = [...new Set(others.map(({ from }) => from))]
  const [blockTitle, blockWords] = block ? blockText(block) : []
  return (
    <>
      {block && (
        <div className="mod-block" role="status">
          <Icon name={isRefusal(block) ? 'shield' : 'warning'} />
          <div><h2>{blockTitle}</h2><p>{blockWords}</p>{isRefusal(block) && own.some((mod) => mod.on) && <p>You can still turn off and remove the mods that are on.</p>}</div>
          {!isRefusal(block) && <button type="button" className="button" disabled={open.looking} onClick={onRetry}>Look again</button>}
        </div>
      )}
      {stuck && (
        <div className="mod-block" role="alert">
          <Icon name="warning" />
          <div><h2>A change is not finished</h2><p>{stuck}</p></div>
          <button type="button" className="button primary" disabled={busy || open.looking} onClick={onRetry}>Try again</button>
        </div>
      )}
      {changed > 0 && !stuck && !block && (
        <div className="mod-block" role="status">
          <Icon name="warning" />
          <div><h2>{changed === 1 ? '1 file of your mods has changed' : `${changed} files of your mods have changed`}</h2><p>An update of the game or another app did this. The mods may not work until you put their files back.</p></div>
          <button type="button" className="button primary" disabled={locked} onClick={() => actions.change({ do: 'repair' })}>Put back</button>
        </div>
      )}
      {!block && online && <p className="old">You can also play this game online. Mods can get your account banned there, so turn them off first.</p>}
      {!block && manager && <p className="old">{manager} also puts mods into this game. Use only one app for the same mod, or they undo each other’s work.</p>}

      {(own.length > 0 || found.length > 0) && <Toolbar {...{ open, view, onView, updates, selecting }} onSelect={() => (selecting ? stop() : setSelecting(true))} />}
      {(own.length > 0 || !block) && showsOwn && (
        <section>
          {own.length === 0
            ? <div className="mod-empty"><p>Find a mod under Nexus Mods, or add one here that you have as a .zip, .7z or .rar file. The app shows what goes where before it changes anything, and keeps every file that a mod replaces.</p>{canAdd && <button type="button" className="button" disabled={busy} onClick={onAdd}><Icon name="plus" />Choose a file</button>}</div>
            : <>
              <p className="muted mod-hint" role="status">{isFiltered ? `${shown.length} of ${modCount(own.length)}. ` : ''}{selecting ? '' : canOrder(view) && own.length > 1 ? 'If two mods have the same file, the lower one in this list wins. Drag one by its dots to move it.' : view.sort === 'order' && isFiltered ? 'Clear the filters to move mods.' : ''}</p>
              {shown.length === 0 && <div className="mod-empty"><p>None of your mods fits these filters.</p><button type="button" className="button" onClick={() => onView({ ...view, ...NO_OWN_FILTERS })}>Show all of them</button></div>}
              {groups ? groups.map((group) => (
                <details key={group.name} className="mod-group" open>
                  <summary><Icon name="chevron" /><CategoryTag name={group.name} colour={colours.get(group.name)} /><span className="muted">{group.mods.filter(({ on }) => on).length} of {group.mods.length} on, {formatSize(group.mods.reduce((sum, { bytes }) => sum + bytes, 0))}</span></summary>
                  <ul className="mod-list">{group.mods.map((mod) => row(mod, 0))}</ul>
                </details>
              )) : <ul ref={list} className="mod-list">{shown.map(row)}</ul>}
            </>}
        </section>
      )}
      {places.map((from) => <FoundMods key={from} from={from} mods={others.filter((mod) => mod.from === from)} locked={locked} canAdd={canAdd} actions={actions} />)}
      {isFiltered && !showsOwn && others.length === 0 && <div className="mod-empty"><p>There is nothing that fits these filters.</p></div>}
      {selecting && <SelectedMods mods={chosen} total={listed.length} all={listed} {...{ open, updates, locked, actions }} blocked={block !== undefined} onAll={() => setSelection({ ids: new Set(listed) })} onStop={stop} />}
    </>
  )
}

function Toolbar({ open: { own, found, categories, sets }, view, onView, updates, selecting, onSelect }: Pick<Props, 'open' | 'view' | 'onView'> & { updates: ReadonlySet<string>; selecting: boolean; onSelect: () => void }) {
  const set = (patch: Partial<OwnView>) => onView({ ...view, ...patch })
  const chips = ownChips(view)
  const names = [...new Set([...own.map(categoryOf), ...categories.map(({ name }) => name), ...view.categories])].sort((a, b) => Number(a === NO_CATEGORY) - Number(b === NO_CATEGORY) || a.localeCompare(b))
  const counts = (patch: Partial<OwnView>): number => listOwn(own, { ...view, ...patch }, updates, sets).length
  return (
    <div className="mod-bar">
      <div className="deal-bar">
        <SearchBox label="Search your mods" value={view.search} onChange={(search) => set({ search })} />
        <Popover wide label="Filters" className="button" content={(
          <div className="mod-filters">
            <h3>State</h3>
            <Choice label="State" all={[['any', 'All'], ['on', 'On'], ['off', 'Off']]} value={view.on} onChange={(on) => set({ on })} />
            <h3>Show only</h3>
            <div className="chip-choice">{(Object.keys(TRAITS) as Trait[]).map((one) => <FilterChip key={one} on={view.traits.includes(one)} count={counts({ traits: [...new Set([...view.traits, one])] })} onClick={() => set({ traits: toggle(view.traits, one) })}>{TRAITS[one]}</FilterChip>)}</div>
            <h3>Where from</h3>
            <div className="chip-choice">
              {(['nexus', 'file'] as const).map((one) => <FilterChip key={one} on={view.sources.includes(one)} count={counts({ sources: [one] })} onClick={() => set({ sources: toggle(view.sources, one) })}>{SOURCES[one]}</FilterChip>)}
              {(['workshop', 'found'] as const).map((one) => <FilterChip key={one} on={view.sources.includes(one)} count={found.filter(({ item }) => (item !== undefined) === (one === 'workshop')).length} onClick={() => set({ sources: toggle(view.sources, one) })}>{SOURCES[one]}</FilterChip>)}
            </div>
            {own.length > 0 && <><h3>Category</h3><div className="chip-choice">{names.map((name) => <FilterChip key={name} on={view.categories.includes(name)} count={counts({ categories: [name] })} onClick={() => set({ categories: toggle(view.categories, name) })}>{name}</FilterChip>)}</div></>}
          </div>
        )}><Icon name="filter" />Filters{chips.length > 0 && <span className="count-badge">{chips.length}</span>}</Popover>
        {own.length > 1 && (
          <>
            <select aria-label="Sort by" value={view.sort} onChange={({ target }) => set({ sort: target.value as OwnSort, turned: false })}>{Object.entries(OWN_SORTS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>
            <SortDirection turned={view.turned} disabled={view.sort === 'order'} onChange={(turned) => set({ turned })} />
            <button type="button" className="button" aria-pressed={view.grouped} onClick={() => set({ grouped: !view.grouped })}><Icon name="tag" />Group</button>
            <button type="button" className="button" aria-pressed={selecting} title="Choose several mods. Ctrl or Shift and a click does the same." onClick={onSelect}><Icon name="check" />Select</button>
          </>
        )}
      </div>
      <Chips chips={chips} onChange={onView} onClear={() => set({ ...NO_OWN_FILTERS, search: view.search })} />
    </div>
  )
}

interface RowActions {
  click: (event: Pick<MouseEvent, 'ctrlKey' | 'shiftKey' | 'metaKey'>, id: string) => void
  place: (id: string, to: 'up' | 'down' | 'first' | 'last') => void
  on: (id: string, on: boolean) => void
  handle: (id: string, at: number) => ReturnType<ReturnType<typeof useOrder<OwnMod>>['handle']>
  do: () => ModActions
  conflicts: () => void
}
interface RowProps {
  mod: OwnMod
  at: number
  count: number
  update: NexusUpdate | undefined
  linked: boolean
  colour: OpenMods['categories'][number]['colour'] | undefined
  locked: boolean
  blocked: boolean
  ordered: boolean
  held: boolean
  selecting: boolean
  selected: boolean
  actions: RowActions
}

/** What can be done with one mod, in its row and on its page. */
export function modMenu(mod: OwnMod, { linked, blocked, update }: { linked: boolean; blocked: boolean; update: NexusUpdate | undefined }, actions: ModActions): MenuItem[] {
  const page = mod.nexus
  return [
    { label: 'Set the category', icon: 'tag', onSelect: () => actions.category([mod]) },
    ...(linked && page ? [{ label: 'Show its page', icon: 'info' as const, onSelect: () => actions.page(page.modId) }] : []),
    ...(mod.before && !blocked ? [{ label: mod.before.version ? `Go back to version ${mod.before.version}` : 'Go back to the version before', icon: 'undo' as const, onSelect: () => actions.change({ do: 'goBack', id: mod.id }) }] : []),
    ...(update ? [{ label: update.version ? `Skip version ${update.version}` : 'Skip this version', icon: 'move' as const, onSelect: () => actions.change({ do: 'skip', id: mod.id, fileId: update.fileId }) }] : []),
    ...(mod.skip ? [{ label: 'Offer the skipped version again', icon: 'sync' as const, onSelect: () => actions.change({ do: 'skip', id: mod.id }) }] : []),
    ...(page ? [{ label: mod.quiet ? 'Tell me about new versions' : 'Do not tell me about new versions', icon: mod.quiet ? ('check' as const) : ('hidden' as const), onSelect: () => actions.change({ do: 'quiet', ids: [mod.id], on: !mod.quiet }) }] : []),
    ...(linked && !blocked ? [{ label: page ? 'Choose another page' : 'Find it on Nexus Mods', icon: 'search' as const, onSelect: () => actions.source(mod) }] : []),
    ...(linked && page ? [{ label: 'Forget where it came from', icon: 'close' as const, onSelect: () => actions.forget(mod) }] : []),
    { label: 'Remove', icon: 'trash', onSelect: () => actions.remove(mod) }
  ]
}

const same = (a: RowProps, b: RowProps): boolean => (Object.keys(b) as (keyof RowProps)[]).every((key) => a[key] === b[key] || ((key === 'mod' || key === 'update') && JSON.stringify(a[key]) === JSON.stringify(b[key])))

const ModRow = memo(function ModRow({ mod, at, count, actions, update, linked, colour, locked, blocked, ordered, held, selecting, selected }: RowProps) {
  const conflicts = conflictsOf(mod)
  const wins = conflicts.filter((one) => one.wins)
  const loses = conflicts.filter((one) => !one.wins)
  const lacks = mod.on ? (mod.needs ?? []).filter(({ state }) => state !== 'on') : []
  const more: MenuItem[] = [
    ...(ordered ? [
      ...(at > 0 ? [{ label: 'Move up', icon: 'arrow' as const, onSelect: () => actions.place(mod.id, 'up') }, { label: 'Move to the top', icon: 'arrow' as const, onSelect: () => actions.place(mod.id, 'first') }] : []),
      ...(at < count - 1 ? [{ label: 'Move down', icon: 'arrow' as const, onSelect: () => actions.place(mod.id, 'down') }, { label: 'Move to the bottom, so that it wins', icon: 'arrow' as const, onSelect: () => actions.place(mod.id, 'last') }] : [])
    ] : []),
    ...modMenu(mod, { linked, blocked, update }, actions.do())
  ]
  return (
    <li data-off={mod.on ? undefined : true} data-held={held || undefined} data-selected={selected || undefined}>
      {selecting ? <input type="checkbox" aria-label={`Select ${mod.name}`} checked={selected} onClick={(event) => actions.click(event, mod.id)} onChange={() => undefined} />
        : ordered && <button type="button" className="icon-button ov-grip mod-grip" aria-label={`Move ${mod.name}`} title="Drag it, or use the arrow keys" {...actions.handle(mod.id, at)}><Icon name="more" /></button>}
      {!selecting && <input type="checkbox" role="switch" aria-label={`Use ${mod.name}`} checked={mod.on} disabled={locked || (blocked && !mod.on)} onChange={({ target }) => actions.on(mod.id, target.checked)} />}
      <button type="button" className="mod-words" onClick={(event) => actions.click(event, mod.id)}>
        <span className="deal-title" title={mod.name}>{mod.name}</span>
        <span className="muted">{mod.version && `Version ${mod.version}, `}{sizeLine(mod.files, mod.bytes)}, in {mod.into || 'the folder of the game'}</span>
        {mod.changed && <span className="mod-share"><Icon name="warning" />{mod.changed === 1 ? '1 file has' : `${mod.changed} files have`} changed</span>}
        {lacks.length > 0 && <span className="mod-share"><Icon name="warning" />Needs {fewNames(lacks.map(({ name, state }) => `${name} (${state === 'off' ? 'off' : 'missing'})`), 2)}</span>}
        {mod.unused ? <span className="mod-share"><Icon name="layers" />Other mods win every file of it</span> : loses.length > 0 && <span className="mod-share"><Icon name="layers" />Loses files to {fewNames(loses.map(({ name }) => name), 2)}</span>}
        {wins.length > 0 && <span className="mod-share" data-wins><Icon name="layers" />Wins files over {fewNames(wins.map(({ name }) => name), 2)}</span>}
        {mod.on && mod.older && <span className="mod-share"><Icon name="clock" />Made for {mod.older.made}, and {mod.older.now} is installed</span>}
      </button>
      {mod.category && <CategoryTag name={mod.category} colour={colour} />}
      {mod.noted && <span className="mod-noted" title="You wrote a note"><Icon name="edit" /></span>}
      {!selecting && (
        <>
          {update && !blocked && <button type="button" className="button mod-update" disabled={locked} title={`${mod.name} has a newer version`} onClick={() => actions.do().update(mod)}><Icon name="arrow" className="up" />{update.version ? `Update to ${update.version}` : 'Update'}</button>}
          {!locked && <Menu label={`More for ${mod.name}`} items={more} />}
        </>
      )}
    </li>
  )
}, same)

function SelectedMods({ mods, total, all, open: { sets }, updates, locked, blocked, actions, onAll, onStop }: { mods: OwnMod[]; total: number; all: string[]; open: OpenMods; updates: ReadonlySet<string>; locked: boolean; blocked: boolean; actions: ModActions; onAll: () => void; onStop: () => void }) {
  const ids = mods.map(({ id }) => id)
  const count = mods.length
  const newer = mods.filter(({ id }) => updates.has(id))
  const inSome = sets.filter((set) => ids.some((id) => set.mods.includes(id)))
  const act = (kind: SeveralKind, icon: 'power' | 'close' | 'arrow' | 'trash', text: string, disabled = false) => <button type="button" className="button compact" disabled={locked || disabled} onClick={() => actions.several(kind, kind === 'update' ? newer : mods)}><Icon name={icon} />{text}</button>
  return (
    <section className="selection-bar mod-selection" aria-label="Selected mods">
      <p role="status">{count === 0 ? 'Click mods to select them' : `${modCount(count)} selected`}</p>
      {all.some((id) => !ids.includes(id)) && <button type="button" className="link" title="Ctrl+A" onClick={onAll}>Select all {total}</button>}
      <span className="toolbar-gap" />
      {count > 0 && (
        <>
          {act('on', 'power', 'Turn on', blocked)}
          {act('off', 'close', 'Turn off')}
          {newer.length > 0 && act('update', 'arrow', `Update ${newer.length}`, blocked)}
          <button type="button" className="button compact" onClick={() => actions.category(mods)}><Icon name="tag" />Category</button>
          {sets.length > 0 && (
            <Menu label="Sets" className="button compact" items={[
              ...sets.map((set): MenuItem => ({ label: `Add to ${set.name}`, icon: 'plus', onSelect: () => actions.change({ do: 'inSet', id: set.id, ids, on: true }) })),
              ...inSome.map((set): MenuItem => ({ label: `Take out of ${set.name}`, icon: 'close', onSelect: () => actions.change({ do: 'inSet', id: set.id, ids, on: false }) }))
            ]}><Icon name="layers" />Sets</Menu>
          )}
          {act('remove', 'trash', 'Remove')}
        </>
      )}
      <button type="button" className="button compact select-button" title="Escape" onClick={onStop}>Done</button>
    </section>
  )
}

function FoundMods({ from, mods, locked, canAdd, actions }: { from: string; mods: FoundMod[]; locked: boolean; canAdd: boolean; actions: ModActions }) {
  const [all, setAll] = useState(false)
  const isWorkshop = mods[0]!.item !== undefined
  const canChange = canAdd && !locked
  return (
    <section>
      <h2>{isWorkshop ? 'Steam Workshop' : from} <span className="muted">{mods.length}</span></h2>
      <p className="muted mod-hint">{isWorkshop ? 'Steam downloads and updates these. To remove one, open its page in Steam and unsubscribe.' : 'You or another app put these in this folder of the game. When you turn one off, the app keeps its files until you turn it on again.'}</p>
      <ul className="mod-found">
        {(all ? mods : mods.slice(0, FEW)).map((mod) => {
          const { id, name, item, bytes, off, kept, why } = mod
          const items: MenuItem[] = [{ label: 'Make it one of my mods', icon: 'plus', onSelect: () => actions.found(mod, 'takeOver') }, { label: 'Delete', icon: 'trash', onSelect: () => actions.found(mod, 'delete') }]
          return (
            <li key={id} data-off={off}>
              {!item && !why && <input type="checkbox" role="switch" aria-label={`Use ${name}`} checked={!off} disabled={!canChange} onChange={({ target }) => actions.change({ do: 'found', id, how: target.checked ? 'on' : 'off' })} />}
              <span className="deal-title" title={name}>{name}</span>
              {off && !kept && <span className="badge">Off</span>}
              {bytes !== undefined && <span className="muted">{formatSize(bytes)}</span>}
              {why && <span className="mod-why" title={why} role="img" aria-label={why}><Icon name="info" /></span>}
              {!item && !why && canChange && <Menu label={`More for ${name}`} items={items} />}
              {item && <button type="button" className="icon-button" aria-label={`Open ${name} in Steam`} title="Open its page in Steam" onClick={() => actions.follow({ to: 'item', item })}><Icon name="open" /></button>}
            </li>
          )
        })}
      </ul>
      {mods.some(({ why }) => why) && <p className="muted mod-why-text">{[...new Set(mods.flatMap(({ why }) => why ?? []))].join(' ')}</p>}
      {mods.length > FEW && <button type="button" className="link mod-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${mods.length}`}</button>}
    </section>
  )
}
