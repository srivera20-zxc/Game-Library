import { LENGTHS, LIMITS, PLAYERS, VR } from '../../shared/collections'
import { FIRST_FILTERS, parseDealFilters, type DealFilters } from './deals'
import { STORE_IDS } from './format'
import { FIXED_VIEWS, naturalSort, NO_FILTERS, PLAYTIMES, SORT_KEYS, type Filters, type SavedFilters, type Sort, type View } from './library'
import { FIRST_SORTS, parseSaveSorts, type SaveSorts } from './saves'
import { parseTabs, tabsToSave, type TabId } from './tabs'
import { TILE_SCALES, USUAL_SCALE } from './windowing'

export interface Prefs {
  layout: 'grid' | 'list'
  /** Size of the covers in the grid, as a place in TILE_SCALES. */
  coverSize: number
  sort: Sort
  /** Recently played keeps its own order, so it opens with the latest game first. */
  recentSort: Sort
  view: View
  /** By `keyOf`. Views without filters are missing. */
  filters: Record<string, SavedFilters>
  /** Parts of the sidebar and of Settings that the user opened or closed. The rest are as they come. */
  folds: Record<string, boolean>
  /** The order of the tabs. Missing: the usual one. */
  tabs?: TabId[]
  /** On the Deals page. */
  deals: DealFilters
  /** On the Saves page. */
  saveSorts: SaveSorts
  steamHintDismissed: boolean
  /** Whether the user has seen that things were moved to Tools and extras. */
  extrasHintDismissed: boolean
  /** The last news that the user has read. See changelog.ts. */
  seenNews?: string
}

export const DEFAULT_PREFS: Prefs = {
  layout: 'grid',
  coverSize: USUAL_SCALE,
  sort: naturalSort('name'),
  recentSort: naturalSort('lastPlayed'),
  view: { kind: 'library' },
  filters: {},
  folds: {},
  deals: FIRST_FILTERS,
  saveSorts: FIRST_SORTS,
  steamHintDismissed: false,
  extrasHintDismissed: false
}

const KEY = 'game-library.view'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function parseSort(value: unknown, fallback: Sort): Sort {
  if (!isRecord(value)) return fallback
  const key = SORT_KEYS.find((sort) => sort === value.key)
  return key ? { key, descending: value.descending === true } : fallback
}

function parseView(value: unknown): View {
  if (!isRecord(value)) return DEFAULT_PREFS.view
  if (value.kind === 'collection' && typeof value.name === 'string') return { kind: 'collection', name: value.name }
  const kind = FIXED_VIEWS.find((view) => view === value.kind)
  return kind ? { kind } : DEFAULT_PREFS.view
}

/** `All of these` counts too, because it can be chosen before the genres. */
const isSet = (filters: SavedFilters): boolean => filters.genres.length > 0 || Object.entries(CHOICES).some(([name]) => filters[name as keyof typeof CHOICES] !== 'any')

const CHOICES: { [K in Exclude<keyof SavedFilters, 'genres'>]: readonly SavedFilters[K][] } = {
  store: STORE_IDS,
  install: ['installed', 'notInstalled'],
  finished: ['finished', 'notFinished'],
  playtime: Object.keys(PLAYTIMES) as (keyof typeof PLAYTIMES)[],
  players: PLAYERS,
  indie: ['indie', 'notIndie'],
  vr: VR,
  length: LENGTHS,
  hdr: ['on', 'off'],
  genreMatch: ['all']
}

function parseFilters(value: unknown): Record<string, SavedFilters> {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([key, saved]) => {
    if (!isRecord(saved)) return []
    const { search: _, ...none } = NO_FILTERS
    const chosen = Object.entries(CHOICES).filter(([name, choices]) => (choices as readonly unknown[]).includes(saved[name])).map(([name]) => [name, saved[name]])
    const genres = Array.isArray(saved.genres) ? saved.genres.filter((genre) => typeof genre === 'string').slice(0, LIMITS.genres) : []
    const filters: SavedFilters = { ...none, ...Object.fromEntries(chosen), genres }
    return isSet(filters) ? [[key, filters]] : []
  }))
}

/** Keeps the filters of one view, or forgets them when nothing is chosen. */
export function withFilters(prefs: Prefs, key: string, { search: _, ...filters }: Filters): Prefs {
  const { [key]: _old, ...others } = prefs.filters
  return { ...prefs, filters: isSet(filters) ? { ...others, [key]: filters } : others }
}

/** The filters go along with a new name. Without one they are gone, so a later collection with the old name starts fresh. */
export function moveFilters(prefs: Prefs, from: string, to?: string): Prefs {
  const { [from]: moved, ...others } = prefs.filters
  return { ...prefs, filters: moved && to !== undefined ? { ...others, [to]: moved } : others }
}

function parseJson(text: string | null): unknown {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return null
  }
}

/** Saved text can be old or damaged, so each field falls back on its own. */
export function parsePrefs(text: string | null): Prefs {
  const saved = parseJson(text)
  if (!isRecord(saved)) return DEFAULT_PREFS
  const tabs = tabsToSave(parseTabs(saved.tabs))
  return {
    layout: saved.layout === 'list' ? 'list' : 'grid',
    coverSize: typeof saved.coverSize === 'number' && saved.coverSize in TILE_SCALES ? saved.coverSize : DEFAULT_PREFS.coverSize,
    sort: parseSort(saved.sort, DEFAULT_PREFS.sort),
    recentSort: parseSort(saved.recentSort, DEFAULT_PREFS.recentSort),
    view: parseView(saved.view),
    filters: parseFilters(saved.filters),
    folds: isRecord(saved.folds) ? Object.fromEntries(Object.entries(saved.folds).filter((one): one is [string, boolean] => /^(side|settings|store|overlay):[a-z]+$/.test(one[0]) && typeof one[1] === 'boolean')) : {},
    ...(tabs && { tabs }),
    deals: parseDealFilters(saved.deals),
    saveSorts: parseSaveSorts(saved.saveSorts),
    steamHintDismissed: saved.steamHintDismissed === true,
    extrasHintDismissed: saved.extrasHintDismissed === true,
    seenNews: typeof saved.seenNews === 'string' ? saved.seenNews : ''
  }
}

export const loadPrefs = (): Prefs => parsePrefs(localStorage.getItem(KEY))
export const savePrefs = (prefs: Prefs): void => localStorage.setItem(KEY, JSON.stringify(prefs))

const EMPTY_COLLECTIONS = 'game-library.empty-collections'

/**
 * Collections without games used to be saved here, inside the preferences.
 * This passes them to `create` once. Those that fail are kept for the next start.
 */
export async function moveEmptyCollections(create: (name: string) => Promise<boolean>): Promise<void> {
  const prefs = parseJson(localStorage.getItem(KEY))
  const lists = [isRecord(prefs) && prefs.emptyCollections, parseJson(localStorage.getItem(EMPTY_COLLECTIONS))]
  const names = [...new Set(lists.flat().filter((name) => typeof name === 'string'))]
  if (names.length === 0) return
  // Saving the preferences drops the old field, so the names wait under their own key.
  localStorage.setItem(EMPTY_COLLECTIONS, JSON.stringify(names))
  const failed: string[] = []
  for (const name of names) if (!(await create(name))) failed.push(name)
  if (failed.length > 0) localStorage.setItem(EMPTY_COLLECTIONS, JSON.stringify(failed))
  else localStorage.removeItem(EMPTY_COLLECTIONS)
}
