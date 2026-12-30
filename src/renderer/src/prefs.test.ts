import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_FILTERS } from './library'
import { DEFAULT_PREFS, loadPrefs, moveEmptyCollections, moveFilters, parsePrefs, savePrefs, withFilters } from './prefs'

it('restores what was saved', () => {
  const saved = { ...DEFAULT_PREFS, seenNews: '1.0.0:2', layout: 'list' as const, coverSize: 0, extrasHintDismissed: true, sort: { key: 'size' as const, descending: true }, view: { kind: 'collection' as const, name: 'RPG' } }
  expect(parsePrefs(JSON.stringify(saved))).toEqual(saved)
  expect(parsePrefs('{"view":{"kind":"finished"},"sort":{"key":"added","descending":true}}')).toMatchObject({ view: { kind: 'finished' }, sort: { key: 'added' } })
})
it('keeps the filters of each view, but not the search', () => {
  const chosen = { ...NO_FILTERS, search: 'dark', store: 'epic' as const, playtime: 'none' as const, vr: 'none' as const, hdr: 'on' as const, genres: ['RPG', 'Action'], genreMatch: 'all' as const }
  const { search: _, ...kept } = chosen
  const prefs = withFilters(withFilters({ ...DEFAULT_PREFS, seenNews: '1.0.0:2' }, 'installed', chosen), 'collection:Horror', { ...NO_FILTERS, players: 'coop' })
  const restored = parsePrefs(JSON.stringify(prefs))
  expect(restored).toEqual(prefs)
  expect(restored.filters.installed).toEqual(kept)
  expect(withFilters(restored, 'installed', { ...NO_FILTERS, search: 'dark' }).filters).toEqual({ 'collection:Horror': expect.objectContaining({ players: 'coop' }) })
})
it('keeps “All of these” that was chosen before a genre', () => {
  expect(withFilters(DEFAULT_PREFS, 'library', { ...NO_FILTERS, genreMatch: 'all' }).filters.library).toMatchObject({ genreMatch: 'all' })
})
it('moves filters along with a new name, and forgets those of a deleted collection', () => {
  const prefs = withFilters(DEFAULT_PREFS, 'collection:Horror', { ...NO_FILTERS, players: 'coop' })
  expect(Object.keys(moveFilters(prefs, 'collection:Horror', 'collection:Scary').filters)).toEqual(['collection:Scary'])
  expect(moveFilters(prefs, 'collection:Horror', 'collection:Horror')).toEqual(prefs)
  expect(moveFilters(prefs, 'collection:Horror').filters).toEqual({})
  expect(moveFilters(prefs, 'collection:Other', 'collection:New')).toEqual(prefs)
})
it('leaves out filters that it does not know', () => {
  const filters = { installed: { store: 'itch', finished: 'finished', genres: [1, 'RPG'] }, library: { store: 'itch' }, recent: 7 }
  expect(parsePrefs(JSON.stringify({ filters })).filters).toEqual({ installed: expect.objectContaining({ store: 'any', finished: 'finished', genres: ['RPG'], genreMatch: 'any' }) })
})
it('falls back per field when the saved data is damaged', () => {
  expect(parsePrefs('{oops')).toEqual(DEFAULT_PREFS)
  expect(parsePrefs(null)).toEqual(DEFAULT_PREFS)
  expect(parsePrefs('{"layout":"list","coverSize":9,"sort":{"key":"colour"},"view":{"kind":"x"}}')).toEqual({ ...DEFAULT_PREFS, layout: 'list', seenNews: '' })
})

describe('collections that older versions kept in the browser storage', () => {
  let storage: Map<string, string>
  beforeEach(() => {
    storage = new Map([['game-library.view', '{"layout":"list","emptyCollections":["Later",7,"Co-op"]}']])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key)
    })
  })
  afterEach(() => vi.unstubAllGlobals())
  const run = async (works: (name: string) => boolean) => {
    const asked: string[] = []
    const moving = moveEmptyCollections(async (name) => {
      asked.push(name)
      return works(name)
    })
    // The app saves its preferences right away, while the names are still being moved.
    savePrefs(loadPrefs())
    await moving
    return asked
  }

  it('move across once', async () => {
    expect(await run(() => true)).toEqual(['Later', 'Co-op'])
    expect(await run(() => true)).toEqual([])
    expect(loadPrefs().layout).toBe('list')
  })
  it('are tried again at the next start when that failed', async () => {
    await run((name) => name !== 'Co-op')
    expect(await run(() => true)).toEqual(['Co-op'])
    expect(await run(() => true)).toEqual([])
  })
})

it('remembers the order of the saves, and falls back for each list', () => {
  expect(parsePrefs('{"saveSorts":{"games":"size","backups":"largest"}}').saveSorts).toEqual({ games: 'size', backups: 'largest' })
  expect(parsePrefs('{"saveSorts":{"games":"toString","backups":"oldest"}}').saveSorts).toEqual({ games: 'attention', backups: 'oldest' })
  for (const old of ['{}', '{"saveSorts":7}', '{"saveSorts":null}']) expect(parsePrefs(old).saveSorts).toEqual({ games: 'attention', backups: 'newest' })
})

it('remembers which parts are open, and nothing else under that name', () => {
  expect(parsePrefs('{"folds":{"side:collections":false,"settings:stores":true,"x":true,"side:a":1}}').folds).toEqual({ 'side:collections': false, 'settings:stores': true })
})
