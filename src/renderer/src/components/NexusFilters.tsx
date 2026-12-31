import { useMemo, useState } from 'react'
import { AT_LEAST, MOST_CHOSEN, NEXUS_SORTS, PERIODS, SIZES, TURNABLE, type NexusFacets, type NexusSort } from '../../../shared/nexus'
import { formatSize } from '../format'
import { clearNexus, nexusChips, periodText, toggle, turnTag, type ModLayout, type NexusView } from '../mods-view'
import { Icon } from './Icon'
import { Chips, FilterChip, LayoutChoice, SearchBox, SortDirection } from './ModParts'
import { Popover } from './Popup'

interface Props {
  view: NexusView
  onView: (view: NexusView) => void
  facets: NexusFacets | undefined
}
const compact = (n: number): string => n.toLocaleString('en', { notation: 'compact', maximumFractionDigits: 1 })
const newSeed = (): number => 1 + Math.floor(Math.random() * 2 ** 30)

/** The search, the filters and the order for the mods of a game on Nexus Mods. */
export function NexusBar({ view, onView, facets, layout, onLayout, onAgain }: Props & { layout: ModLayout; onLayout: (layout: ModLayout) => void; /** Other mods for "Surprise me". */ onAgain: (seed: number) => void }) {
  const set = (patch: Partial<NexusView>) => onView({ ...view, ...patch })
  const searches = view.search.trim() !== ''
  const sort: NexusSort = view.sort === 'relevance' && !searches ? 'likes' : view.sort
  const chips = nexusChips(view)
  const others = chips.length - view.categories.length
  return (
    <div className="mod-bar">
      <div className="deal-bar">
        <SearchBox label="Search mods by name" value={view.search} onChange={(search) => set({ search })} />
        <Popover label="Categories" className="button nexus-categories" content={<Categories {...{ view, onView, facets }} />}><Icon name="tag" />Categories{view.categories.length > 0 && <span className="count-badge">{view.categories.length}</span>}</Popover>
        <Popover wide label="Filters" className="button" content={<Filters {...{ view, onView, facets }} />}><Icon name="filter" />Filters{others > 0 && <span className="count-badge">{others}</span>}</Popover>
        <select aria-label="Sort by" value={sort} onChange={({ target }) => { set({ sort: target.value as NexusSort, turned: false }); if (target.value === 'random') onAgain(newSeed()) }}>
          {(Object.entries(NEXUS_SORTS) as [NexusSort, string][]).filter(([id]) => searches || id !== 'relevance').map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>
        {sort === 'random' ? <button type="button" className="icon-button" aria-label="Show other mods" title="Show other mods" onClick={() => onAgain(newSeed())}><Icon name="dice" /></button> : <SortDirection turned={view.turned} disabled={!TURNABLE.includes(sort)} onChange={(turned) => set({ sort, turned })} />}
        <span className="toolbar-gap" />
        <LayoutChoice value={layout} onChange={onLayout} />
      </div>
      <Chips chips={chips} onChange={onView} onClear={() => onView(clearNexus(view))} />
    </div>
  )
}

const MANY = 12
/** Also those that are chosen and have no mods with the other filters. */
const withChosen = (all: { name: string; count: number }[] = [], chosen: string[]) => [...all, ...chosen.filter((one) => !all.some(({ name }) => name === one)).map((name) => ({ name, count: 0 }))]

/** At the side of a wide window, and in a menu of a narrow one. */
export function Categories({ view, onView, facets }: Props) {
  const [text, setText] = useState('')
  const all = withChosen(facets?.categories, view.categories)
  const shown = all.filter(({ name }) => name.toLowerCase().includes(text.trim().toLowerCase()))
  return (
    <div className="nexus-cats">
      <h3>Categories</h3>
      {all.length > MANY && <SearchBox label="Search categories" value={text} onChange={setText} />}
      {all.length === 0 && <p className="muted">{facets ? 'There are none.' : 'Nexus Mods has not said yet.'}</p>}
      <ul>{shown.map(({ name, count }) => <li key={name}><label className="check"><input type="checkbox" checked={view.categories.includes(name)} disabled={!view.categories.includes(name) && view.categories.length >= MOST_CHOSEN} onChange={() => onView({ ...view, categories: toggle(view.categories, name) })} /><span title={name}>{name}</span><span className="nav-count">{count.toLocaleString('en')}</span></label></li>)}</ul>
    </div>
  )
}

const FEW_TAGS = 24
function Filters({ view, onView, facets }: Props) {
  const set = (patch: Partial<NexusView>) => onView({ ...view, ...patch })
  const [text, setText] = useState('')
  const [author, setAuthor] = useState(view.author)
  const tags = useMemo(() => {
    const wanted = text.trim().toLowerCase()
    const all = withChosen(facets?.tags, [...view.tags, ...view.noTags])
    const chosen = (name: string) => view.tags.includes(name) || view.noTags.includes(name)
    return all.filter(({ name }) => chosen(name) || name.toLowerCase().includes(wanted)).sort((a, b) => Number(chosen(b.name)) - Number(chosen(a.name)) || b.count - a.count).slice(0, FEW_TAGS)
  }, [facets, text, view.tags, view.noTags])
  const languages = withChosen(facets?.languages, view.languages)
  const number = (label: string, value: number | undefined, all: readonly number[], words: (n: number) => string, change: (n: number | undefined) => void) => (
    <label className="field">{label}<select value={value ?? ''} onChange={({ target }) => change(target.value ? Number(target.value) : undefined)}><option value="">Any</option>{[...new Set([...all, ...(value ? [value] : [])])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{words(n)}</option>)}</select></label>
  )
  const size = (mb: number): string => formatSize(mb * 1024 ** 2)
  /** Without the key, because the types do not take one that is there and undefined. */
  const optional = <K extends 'downloads' | 'likes' | 'period' | 'direct' | 'hideMine'>(key: K, value: NexusView[K] | undefined) => { const { [key]: _, ...rest } = view; onView((value === undefined ? rest : { ...rest, [key]: value }) as NexusView) }
  const saveAuthor = () => { if (author.trim() !== view.author) set({ author: author.trim() }) }
  return (
    <div className="mod-filters">
      <div className="filter-choices">
        <label className="field">Date<select value={view.period?.of ?? 'updated'} onChange={({ target }) => optional('period', { of: target.value as 'added' | 'updated', days: view.period?.days ?? 30 })}><option value="updated">Updated in</option><option value="added">New in</option></select></label>
        <label className="field">Period<select value={view.period?.days ?? ''} onChange={({ target }) => optional('period', target.value ? { of: view.period?.of ?? 'updated', days: Number(target.value) } : undefined)}><option value="">Any time</option>{PERIODS.map((days) => <option key={days} value={days}>{periodText(days)}</option>)}</select></label>
        {number('Downloads', view.downloads, AT_LEAST, (n) => `${compact(n)} or more`, (n) => optional('downloads', n))}
        {number('Likes', view.likes, AT_LEAST, (n) => `${compact(n)} or more`, (n) => optional('likes', n))}
        {number('Size from', view.size.min, SIZES, size, (min) => set({ size: { ...(min && { min }), ...(view.size.max && (!min || view.size.max > min) && { max: view.size.max }) } }))}
        {number('Size up to', view.size.max, SIZES, size, (max) => set({ size: { ...(view.size.min && (!max || view.size.min < max) && { min: view.size.min }), ...(max && { max }) } }))}
      </div>
      <label className="field">Author or uploader<input maxLength={100} spellCheck={false} value={author} onChange={({ target }) => setAuthor(target.value)} onBlur={saveAuthor} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveAuthor() } }} /></label>
      <div className="genre-head"><h3>Tags</h3><span className="muted">Choose one twice to leave its mods out</span><SearchBox label="Search tags" value={text} onChange={setText} /></div>
      <div className="chip-choice nexus-tags">
        {tags.map(({ name, count }) => {
          const state = view.tags.includes(name) ? 'with' : view.noTags.includes(name) ? 'without' : undefined
          return <button key={name} type="button" className="chip" data-state={state} aria-label={`${name}${state ? `, ${state}` : ''}`} title={state === 'with' ? 'Only mods with it' : state === 'without' ? 'Only mods without it' : undefined} onClick={() => onView(turnTag(view, name))}>{state && <Icon name={state === 'with' ? 'check' : 'close'} />}<span>{name}</span>{count > 0 && <span className="nav-count">{compact(count)}</span>}</button>
        })}
        {tags.length === 0 && <span className="muted">{facets?.tags.length ? 'No tag is called that.' : 'There are no tags for these mods.'}</span>}
      </div>
      {languages.length > 0 && <><h3>Language</h3><div className="chip-choice">{languages.map(({ name, count }) => <FilterChip key={name} on={view.languages.includes(name)} count={count} onClick={() => set({ languages: toggle(view.languages, name) })}>{name}</FilterChip>)}</div></>}
      <h3>Other</h3>
      <label className="check"><input type="checkbox" checked={view.hideMine === true} onChange={({ target }) => optional('hideMine', target.checked ? true : undefined)} /><span>Hide the mods that I have</span></label>
      <label className="check"><input type="checkbox" checked={view.direct === true} onChange={({ target }) => optional('direct', target.checked ? true : undefined)} /><span>Download in the app without a click on the site <span className="muted">(few mods allow this for free members)</span></span></label>
    </div>
  )
}
