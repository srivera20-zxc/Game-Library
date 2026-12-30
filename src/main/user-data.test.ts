import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { UserDataChange } from '../shared/types'
import { openStore } from './store'
import { changeGames, createCollection, deleteCollection, dropAutomation, emptyUserData, moveGame, parseUserData, updateCollection, type Change, type UserData } from './user-data'

const must = (change: Change): UserData => {
  if (!change.ok) throw new Error(change.error)
  return change.data
}
const automatic = { match: 'all' as const, rules: [{ field: 'installed' as const, is: true }] }

describe('changing many games', () => {
  const start: UserData = { games: { 'steam:1': { favourite: true, collections: ['RPG'] } }, collections: [{ name: 'RPG' }, { name: 'Co-op' }] }
  it('changes only what is named, and leaves no empty entries', () => {
    const data = must(changeGames(start, ['steam:1', 'steam:2'], { finished: true, addToCollections: ['co-OP'] }))
    expect(data.games).toEqual({
      'steam:1': { favourite: true, finished: true, collections: ['RPG', 'Co-op'] },
      'steam:2': { finished: true, collections: ['Co-op'] }
    })
    const back = must(changeGames(data, ['steam:1', 'steam:2'], { finished: false, removeFromCollections: ['CO-op'] }))
    expect(back).toEqual(start)
    expect(start.games['steam:1']).toEqual({ favourite: true, collections: ['RPG'] })
  })
  it('keeps the games that use HDR, and reads the words that 0.1.3 saved', () => {
    const chosen = must(changeGames(start, ['steam:1', 'steam:2'], { hdr: true }))
    expect(chosen.games).toEqual({ 'steam:1': { favourite: true, collections: ['RPG'], hdr: true }, 'steam:2': { hdr: true } })
    expect(must(changeGames(chosen, ['steam:2'], { finished: true })).games['steam:2']).toEqual({ finished: true, hdr: true })
    expect(must(changeGames(chosen, ['steam:1', 'steam:2'], { hdr: null }))).toEqual(start)
    expect(must(changeGames(start, ['steam:2'], { hdr: false })).games['steam:2']).toEqual({ hdr: false })
    expect(parseUserData(JSON.parse(JSON.stringify(chosen)))).toEqual(chosen)
    expect(parseUserData({ games: { 'steam:1': { hdr: 'always' }, 'steam:2': { hidden: true, hdr: 'never' } }, collections: [] })?.games).toEqual({ 'steam:1': { hdr: true }, 'steam:2': { hidden: true, hdr: false } })
    expect(parseUserData({ games: { 'steam:1': { hdr: 'sometimes' } }, collections: [] })).toBeUndefined()
  })
  it('keeps the switches of automations, on and off, and forgets them with the automation', () => {
    const [a, b] = ['aaaaaaaaaaaa', 'bbbbbbbbbbbb']
    const chosen = must(changeGames(start, ['steam:1', 'steam:2'], { automations: { [a]: true, [b]: false } }))
    expect(chosen.games['steam:2']).toEqual({ automations: { [a]: true, [b]: false } })
    expect(parseUserData(JSON.parse(JSON.stringify(chosen)))).toEqual(chosen)
    expect(must(changeGames(chosen, ['steam:2'], { automations: { [a]: null } })).games['steam:2']).toEqual({ automations: { [b]: false } })
    expect(must(changeGames(chosen, ['steam:1', 'steam:2'], { automations: { [a]: null, [b]: null } }))).toEqual(start)
    const moved = moveGame(must(changeGames(chosen, ['gog:9'], { automations: { [a]: false } })), 'steam:2', 'gog:9')
    expect(moved.games['gog:9']).toEqual({ automations: { [a]: false, [b]: false } })
    const inCollection = must(updateCollection(chosen, 'RPG', { name: 'RPG', automations: [a, b] }))
    expect(parseUserData(JSON.parse(JSON.stringify(inCollection)))).toEqual(inCollection)
    const without = dropAutomation(dropAutomation(inCollection, a), b)
    expect(without).toEqual(start)
    expect(parseUserData({ games: { 'steam:1': { automations: { [a]: 'yes' } } }, collections: [] })).toBeUndefined()
  })
  it('keeps exclusions through a rename, and forgets them with the collection', () => {
    const data = must(changeGames(start, ['steam:2'], { excludeFrom: ['rpg'] }))
    expect(data.games['steam:2']).toEqual({ excludedFrom: ['RPG'] })
    expect(parseUserData(JSON.parse(JSON.stringify(data)))).toEqual(data)
    expect(must(updateCollection(data, 'RPG', { name: 'Roles', automatic })).games['steam:2']).toEqual({ excludedFrom: ['Roles'] })
    expect(deleteCollection(data, 'RPG').games['steam:2']).toBeUndefined()
    expect(must(changeGames(data, ['steam:2'], { includeIn: ['RPG'] }))).toEqual(start)
    expect(changeGames(start, ['steam:2'], { excludeFrom: ['Gone'] }).ok).toBe(false)
    expect(parseUserData({ games: { 'steam:1': { excludedFrom: ['Gone'] } }, collections: [] })).toEqual(emptyUserData())
    expect(parseUserData({ games: { 'steam:1': { excludedFrom: 'RPG' } }, collections: [] })).toBeUndefined()
  })
  it('keeps the word on whether something is a game, across a restart too', () => {
    for (const isGame of [true, false]) {
      const data = must(changeGames(start, ['steam:9'], { isGame }))
      expect(data.games['steam:9']).toEqual({ isGame })
      expect(parseUserData(JSON.parse(JSON.stringify(data)))).toEqual(data)
      expect(must(changeGames(data, ['steam:9'], { hidden: true })).games['steam:9']).toEqual({ isGame, hidden: true })
      expect(must(changeGames(data, ['steam:9'], { isGame: null })).games['steam:9']).toBeUndefined()
    }
    expect(parseUserData({ games: { 'steam:9': { isGame: 'no' } }, collections: [] })).toBeUndefined()
  })
  it('makes something a game again when it becomes a favourite, finished or part of a collection', () => {
    const data = must(changeGames(must(createCollection(start, { name: 'Mine' })), ['steam:9'], { isGame: false }))
    const after = (change: UserDataChange) => must(changeGames(data, ['steam:9'], change)).games['steam:9']
    expect([after({ favourite: true }), after({ finished: true }), after({ addToCollections: ['Mine'] })]).toEqual([{ favourite: true }, { finished: true }, { collections: ['Mine'] }])
    expect(after({ favourite: true, isGame: false })).toEqual({ favourite: true, isGame: false })
    expect(after({ favourite: false })).toEqual({ isGame: false })
  })
  it('refuses a collection that is gone, without changing anything', () => {
    expect(changeGames(start, ['steam:1'], { finished: true, addToCollections: ['Gone'] }).ok).toBe(false)
  })
})

describe('collections', () => {
  it('have names that are unique without regard to case', () => {
    const data = must(createCollection(emptyUserData(), { name: 'RPG', automatic }))
    expect(createCollection(data, { name: 'rpg' }).ok).toBe(false)
    const two = must(createCollection(data, { name: 'Co-op' }))
    expect(updateCollection(two, 'Co-op', { name: 'Rpg' }).ok).toBe(false)
    expect(must(updateCollection(two, 'rpg', { name: 'rpg' })).collections).toEqual([{ name: 'rpg' }, { name: 'Co-op' }])
  })
  it('keep the games added by hand through a rename and through gaining or losing rules', () => {
    const data: UserData = { games: { 'steam:1': { collections: ['Old'] } }, collections: [{ name: 'Old' }] }
    const renamed = must(updateCollection(data, 'Old', { name: 'New', automatic }))
    expect(renamed).toEqual({ games: { 'steam:1': { collections: ['New'] } }, collections: [{ name: 'New', automatic }] })
    expect(must(updateCollection(renamed, 'New', { name: 'New' })).games).toEqual(renamed.games)
    expect(updateCollection(data, 'Gone', { name: 'New' }).ok).toBe(false)
  })
  it('can be deleted without losing other data', () => {
    const data: UserData = { games: { 'steam:1': { hidden: true, collections: ['A', 'B'] }, 'steam:2': { collections: ['A'] } }, collections: [{ name: 'A' }, { name: 'B' }] }
    expect(deleteCollection(data, 'a')).toEqual({ games: { 'steam:1': { hidden: true, collections: ['B'] } }, collections: [{ name: 'B' }] })
  })
})

describe('the saved file', () => {
  const old = { 'steam:1': { favourite: true, collections: ['RPG', 'Co-op'] }, 'epic:x': { hidden: true }, 'xbox:y': { collections: ['rpg'] } }
  const migrated: UserData = {
    games: { 'steam:1': { favourite: true, collections: ['RPG', 'Co-op'] }, 'epic:x': { hidden: true }, 'xbox:y': { collections: ['RPG'] } },
    collections: [{ name: 'RPG' }, { name: 'Co-op' }]
  }
  const inFolder = async (test: (folder: string, file: string) => Promise<void>) => {
    const folder = await mkdtemp(join(tmpdir(), 'game-library-'))
    try {
      await test(folder, join(folder, 'user-data.json'))
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }

  it('from an older version keeps every game, flag and collection', () =>
    inFolder(async (folder, file) => {
      await writeFile(file, JSON.stringify(old))
      const store = openStore(folder)
      expect(await store.userData.load()).toEqual(migrated)
      expect(store.notices()).toEqual([])
      // Reading alone does not touch the old file.
      expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(old)

      const next = must(createCollection(migrated, { name: 'Installed', automatic }))
      await store.userData.save(next)
      expect(await openStore(folder).userData.load()).toEqual(next)
    }))

  it('survives a failed save, and the next save works', () =>
    inFolder(async (folder, file) => {
      await writeFile(file, JSON.stringify(old))
      const store = openStore(folder)
      await store.userData.load()
      await mkdir(`${file}.tmp`)
      await expect(store.userData.save(emptyUserData())).rejects.toThrow()
      expect(await openStore(folder).userData.load()).toEqual(migrated)
      await rm(`${file}.tmp`, { recursive: true })
      await store.userData.save(migrated)
      expect(await openStore(folder).userData.load()).toEqual(migrated)
    }))

  it('is refused when a rule in it is not valid', () => {
    expect(parseUserData({ games: {}, collections: [{ name: 'x', automatic: { match: 'all', rules: [{ field: 'price' }] } }] })).toBeUndefined()
    expect(parseUserData({ games: { 'steam:1': { noFocus: true } }, collections: [] })?.games).toEqual({ 'steam:1': { noFocus: true } })
    expect(parseUserData({ games: { 'steam:1': { noFocus: 1 } }, collections: [] })).toBeUndefined()
    expect(must(changeGames(emptyUserData(), ['steam:1'], { noFocus: false })).games).toEqual({})
    expect(parseUserData({ games: { 'steam:1': { finished: 'yes' } }, collections: [] })).toBeUndefined()
    expect(parseUserData({ games: {} })).toBeUndefined()
    expect(parseUserData({})).toEqual(emptyUserData())
  })
})

it('moves choices to another id, where newer ones count more', () => {
  const data: UserData = { games: { 'ea:1': { favourite: true, hdr: true, collections: ['A'] }, 'epic:1': { hdr: false, collections: ['B'] } }, collections: [{ name: 'A' }, { name: 'B' }] }
  expect(moveGame(data, 'ea:1', 'epic:1').games).toEqual({ 'epic:1': { favourite: true, hdr: false, collections: ['B', 'A'] } })
  expect(moveGame(data, 'ea:2', 'epic:1')).toBe(data)
})
