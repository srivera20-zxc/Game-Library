import { FIXED_VIEWS, naturalSort, SORT_KEYS, type Sort, type View } from './library'
import { TILE_SCALES, USUAL_SCALE } from './windowing'

export interface Prefs {
  layout: 'grid' | 'list'
  /** Size of the covers in the grid, as a place in TILE_SCALES. */
  coverSize: number
  sort: Sort
  /** Recently played keeps its own order, so it opens with the latest game first. */
  recentSort: Sort
  view: View
  steamHintDismissed: boolean
  /** Whether the user has seen that things were moved to Tools and extras. */
  extrasHintDismissed: boolean
}

export const DEFAULT_PREFS: Prefs = {
  layout: 'grid',
  coverSize: USUAL_SCALE,
  sort: naturalSort('name'),
  recentSort: naturalSort('lastPlayed'),
  view: { kind: 'library' },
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
  return {
    layout: saved.layout === 'list' ? 'list' : 'grid',
    coverSize: typeof saved.coverSize === 'number' && saved.coverSize in TILE_SCALES ? saved.coverSize : DEFAULT_PREFS.coverSize,
    sort: parseSort(saved.sort, DEFAULT_PREFS.sort),
    recentSort: parseSort(saved.recentSort, DEFAULT_PREFS.recentSort),
    view: parseView(saved.view),
    steamHintDismissed: saved.steamHintDismissed === true,
    extrasHintDismissed: saved.extrasHintDismissed === true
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
