import type { RefObject } from 'react'
import type { StoreId } from '../../../shared/types'
import { gameCount, LENGTHS_TEXT, listed, PLAYERS_TEXT, STORE_IDS, STORES, VR_TEXT } from '../format'
import { CHIP_FILTERS, naturalSort, NO_FILTERS, PLAYTIMES, type ChipKey, type ChoiceCounts, type Filters, type GenreChoices, type Sort, type SortKey } from '../library'
import { GenrePicker } from './GenrePicker'
import { Icon } from './Icon'
import { Popover } from './Popup'
import { TILE_SCALES } from '../windowing'

const SORT_LABELS: Record<SortKey, string> = { name: 'Name', added: 'Recently added', playtime: 'Playtime', lastPlayed: 'Last played', size: 'Size' }

const DIRECTIONS: Record<SortKey, [ascending: string, descending: string]> = {
  name: ['A to Z', 'Z to A'],
  added: ['Oldest first', 'Newest first'],
  playtime: ['Least played first', 'Most played first'],
  lastPlayed: ['Oldest first', 'Latest first'],
  size: ['Smallest first', 'Largest first']
}

type SelectKey = 'store' | 'install'
const SELECTS: Record<SelectKey, { label: string; options: [value: string, label: string][] }> = {
  store: { label: 'Store', options: [['any', 'All stores'], ...STORE_IDS.map((store): [string, string] => [store, STORES[store].name])] },
  install: { label: 'Installed', options: [['any', 'Installed or not'], ['installed', 'Installed'], ['notInstalled', 'Not installed']] }
}

/** `heading`: shows the label, for choices that do not say what they are about. `about`: which games the choices cover. `unknown`: why a game can lack the value. */
const CHIPS: Record<ChipKey, { label: string; heading?: boolean; text: Record<string, string>; about?: string; unknown?: string }> = {
  players: { label: 'Players', text: PLAYERS_TEXT, unknown: 'Their store does not list player modes' },
  indie: { label: 'Indie', text: { indie: 'Indie', notIndie: 'Not indie' }, unknown: 'Nothing shows whether they are indie' },
  vr: { label: 'VR', text: VR_TEXT, unknown: 'Steam does not say, or says VR is optional and their own store may lack it' },
  finished: { label: 'Finished', text: { finished: 'Finished', notFinished: 'Not finished' } },
  hdr: { label: 'HDR', text: { on: 'Starts with HDR', off: 'Starts without HDR' }, about: 'Installed games only' },
  playtime: {
    label: 'Playtime',
    heading: true,
    text: Object.fromEntries(Object.entries(PLAYTIMES).map(([key, { label }]) => [key, label])),
    unknown: 'Their store gave no playtime'
  },
  length: { label: 'Length', heading: true, text: LENGTHS_TEXT, unknown: 'Steam has too few reviews of them, or they have no single-player mode, or they were not looked up' }
}
type ControlKey = SelectKey | ChipKey
const isChip = (key: ControlKey): key is ChipKey => key in CHIPS
const labelOf = (key: ControlKey, value: string): string | undefined =>
  isChip(key) ? CHIPS[key].text[value] : SELECTS[key].options.find(([option]) => option === value)?.[1]

interface Props {
  title: string
  /** For example `5 games`. */
  count: string
  /** Already without the filters that have no control in this view. */
  filters: Filters
  controls: ControlKey[]
  choices: Record<ChipKey, ChoiceCounts>
  genres: GenreChoices
  /** Whether any game in the library has a genre. */
  genresKnown: boolean
  /** The stores that games are from. */
  stores: ReadonlySet<StoreId>
  /** Without a Steam key, the playtime of Steam games is missing. */
  steamKey: boolean
  sort: Sort
  layout: 'grid' | 'list'
  coverSize: number
  selecting: boolean
  /** Undefined where the games shown cannot become a collection. */
  onSaveView: (() => void) | undefined
  searchRef: RefObject<HTMLInputElement | null>
  onFilters: (patch: Partial<Filters>) => void
  onSort: (sort: Sort) => void
  onLayout: (layout: 'grid' | 'list') => void
  onCoverSize: (size: number) => void
  onSelecting: () => void
  /** The installed games shown, which one is drawn from. Missing where that makes no sense. */
  random: { count: number; onOpen: () => void } | undefined
  onLeaveSearch: () => void
}

export function Toolbar(props: Props) {
  const { title, count, filters, controls, sort, layout, onFilters, onSort, onLayout } = props
  const direction = DIRECTIONS[sort.key][sort.descending ? 1 : 0]
  const search = filters.search.trim()
  const chips = [
    ...(search ? [{ key: 'search', label: `“${search}”`, clear: () => onFilters({ search: '' }) }] : []),
    ...controls.flatMap((key) => {
      return filters[key] === 'any' ? [] : [{ key, label: labelOf(key, filters[key]), clear: () => onFilters({ [key]: 'any' }) }]
    }),
    ...(filters.genreMatch === 'all' && filters.genres.length > 0
      ? [{ key: 'genres', label: listed(filters.genres, 'and'), clear: () => onFilters({ genres: [] }) }]
      : filters.genres.map((genre) => ({ key: `genre:${genre}`, label: genre, clear: () => onFilters({ genres: filters.genres.filter((other) => other !== genre) }) })))
  ]
  const inPanel = chips.length - (search ? 1 : 0)

  return (
    <header className="toolbar">
      <div className="toolbar-row">
        <h1 title={title}>{title}</h1>
        <span className="toolbar-count" role="status">{count}</span>
        <div className="search">
          <Icon name="search" />
          <input
            ref={props.searchRef}
            type="text"
            aria-label={`Search ${title}`}
            placeholder="Search"
            maxLength={100}
            value={filters.search}
            spellCheck={false}
            onChange={(event) => onFilters({ search: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && filters.search) {
                event.preventDefault()
                onFilters({ search: '' })
              } else if (event.key === 'ArrowDown' || event.key === 'Enter') {
                event.preventDefault()
                props.onLeaveSearch()
              }
            }}
          />
          {filters.search ? (
            <button type="button" className="icon-button" aria-label="Clear search" onClick={() => { onFilters({ search: '' }); props.searchRef.current?.focus() }}><Icon name="close" /></button>
          ) : (
            <kbd>Ctrl F</kbd>
          )}
        </div>
      </div>
      <div className="toolbar-row">
        <Popover
          label="Filters"
          className="button compact"
          wide
          content={
            <>
              {controls.filter(isChip).map((key) => <ChipChoice key={key} choice={key} counts={props.choices[key]} hint={key === 'playtime' && !props.steamKey ? 'A Steam key, added in Settings, brings in the playtime of Steam games.' : undefined} value={filters[key]} onChange={(value) => onFilters({ [key]: value })} />)}
              <div className="filter-choices">
                {controls.filter((key) => !isChip(key)).map((key) => (
                  <label key={key} className="field">
                    {SELECTS[key].label}
                    <select value={filters[key]} onChange={(event) => onFilters({ [key]: event.target.value })}>
                      {SELECTS[key].options.filter(([value]) => key !== 'store' || value === 'any' || value === filters.store || props.stores.has(value as StoreId)).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <div className="genre-head">
                <h3>Genre</h3>
                <Unknown count={props.genres.unknown} why="Their store lists no genre, so no genre here shows them." />
                <div className="segmented words" role="group" aria-label="Genres to match">
                  <button type="button" aria-pressed={filters.genreMatch === 'any'} title="Games with one or more of the ticked genres" onClick={() => onFilters({ genreMatch: 'any' })}>Any of these</button>
                  <button type="button" aria-pressed={filters.genreMatch === 'all'} title="Only games with every ticked genre" onClick={() => onFilters({ genreMatch: 'all' })}>All of these</button>
                </div>
              </div>
              <GenrePicker options={props.genres.options} known={props.genresKnown} selected={filters.genres} onChange={(genres) => onFilters({ genres })} />
            </>
          }
        >
          <Icon name="filter" />
          Filters
          {inPanel > 0 && <span className="count-badge" aria-label={`${inPanel} active`}>{inPanel}</span>}
        </Popover>
        <button type="button" className="button compact select-button" aria-pressed={props.selecting} title="Select several games. You can also hold Ctrl or Shift and click." onClick={props.onSelecting}>Select</button>
        {props.random && (
          <button type="button" className="button compact" disabled={props.random.count === 0} title={props.random.count === 0 ? 'None of the games shown is installed' : `Pick one of the installed games shown (${props.random.count})`} onClick={props.random.onOpen}><Icon name="dice" />Random game</button>
        )}
        <span className="toolbar-gap" />
        <select aria-label="Sort by" value={sort.key} onChange={(event) => onSort(naturalSort(event.target.value as SortKey))}>
          {Object.entries(SORT_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button type="button" className="button compact" title={`${direction}. Select to reverse`} aria-label={`Order: ${direction}. Reverse`} onClick={() => onSort({ ...sort, descending: !sort.descending })}>
          <Icon name="arrow" className={sort.descending ? '' : 'flipped'} />
          <span className="direction">{direction}</span>
        </button>
        {layout === 'grid' && (
          <input type="range" className="cover-size" aria-label="Cover size" title="Cover size. Smaller covers show more games at once. You can also hold Ctrl and scroll over the games" min={0} max={TILE_SCALES.length - 1} step={1} value={props.coverSize} onChange={(event) => props.onCoverSize(Number(event.target.value))} />
        )}
        <div className="segmented" role="group" aria-label="Layout">
          <button type="button" aria-label="Grid" title="Grid" aria-pressed={layout === 'grid'} onClick={() => onLayout('grid')}><Icon name="catalogue" /></button>
          <button type="button" aria-label="List" title="List" aria-pressed={layout === 'list'} onClick={() => onLayout('list')}><Icon name="list" /></button>
        </div>
      </div>
      {chips.length > 0 && (
        <div className="toolbar-row chips" role="group" aria-label="Active filters">
          {chips.map(({ key, label, clear }) => (
            <button key={key} type="button" className="chip" aria-label={`Remove filter ${label}`} title={`Remove ${label}`} onClick={clear}><span>{label}</span><Icon name="close" /></button>
          ))}
          <button type="button" className="link" onClick={() => onFilters(NO_FILTERS)}>Clear all</button>
          <span className="toolbar-gap" />
          {props.onSaveView && (
            <button type="button" className="button compact save-view" onClick={props.onSaveView}><Icon name="automatic" />Save as collection</button>
          )}
        </div>
      )}
    </header>
  )
}

function Unknown({ count, why }: { count: number; why: string }) {
  return count > 0 && <span className="muted unknown" title={why}>{count.toLocaleString('en')} not known</span>
}

/** One click to choose, and another to take it back. `hint`: what would make more values known. */
function ChipChoice({ choice, counts, hint, value, onChange }: { choice: ChipKey; counts: ChoiceCounts; hint: string | undefined; value: string; onChange: (value: string) => void }) {
  const { label, heading, text, about, unknown } = CHIPS[choice]
  return (
    <div className="chip-choice" role="group" aria-label={label}>
      {heading && <span className="muted chip-heading" aria-hidden="true">{label}</span>}
      {CHIP_FILTERS[choice].map((option) => {
        const count = counts.choices[option] ?? 0
        const isOn = option === value
        return (
          <button key={option} type="button" className="chip" aria-pressed={isOn} disabled={count === 0 && !isOn} title={about} onClick={() => onChange(isOn ? 'any' : option)}>
            <span>{text[option]}</span>
            <span className="nav-count" aria-label={gameCount(count)}>{count.toLocaleString('en')}</span>
          </button>
        )
      })}
      {unknown && <Unknown count={counts.unknown} why={`${unknown}, so no choice here shows them.${hint ? ` ${hint}` : ''}`} />}
    </div>
  )
}
