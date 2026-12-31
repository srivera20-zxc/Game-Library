import { existsSync } from 'node:fs'
import { link, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { ModChange } from '../../shared/mods'
import type { Game } from '../../shared/types'
import { makeFiles } from '../providers/testing'
import { letWin } from './conflicts'
import { olderThan, versionsIn } from './game-version'
import { Mods } from './mods'
import { parseSavedMods, type SavedGame, type SavedMod, type SavedMods } from './record'
import { readSet } from './sets'
import { makeZip } from './test-zip'

const ID = 'gog:1'

/** Everything is in temporary folders, also what stands for the app's own folder and the Recycle Bin. */
async function setUp(inGame: Record<string, string> = {}) {
  const root = await realpath(await makeFiles({ 'bin/x': '', 'Boat Game/Boat.exe': 'program', 'Boat Game/data/a.txt': 'game a', ...Object.fromEntries(Object.entries(inGame).map(([path, text]) => [`Boat Game/${path}`, text])) }))
  const game = join(root, 'Boat Game')
  const world = { saved: {} as SavedMods, open: false, file: undefined as string | undefined, binned: 0, now: 1_700_000_000_000 }
  const start = () => Mods.open({
    games: () => [{ id: ID, store: 'gog', storeGameId: '1', title: 'Boat Game', access: 'owned', installed: true, installPath: game }] as Game[],
    folder: join(root, 'app'),
    file: { load: async () => structuredClone(world.saved), save: async (mods) => void (world.saved = parseSavedMods(JSON.parse(JSON.stringify(mods)))!) },
    gameOpen: async () => world.open, runsFrom: async () => false,
    workshop: { libraries: async () => [], items: async () => [], learnNames: async () => false },
    chooseArchive: async () => world.file, chooseFolder: async () => undefined, chooseExport: async () => world.file, chooseImport: async () => world.file,
    bin: async (path) => rename(path, join(root, 'bin', String(++world.binned))),
    openFolder: async () => {}, openUri: async () => {}, onChange: () => {}, now: () => (world.now += 1000), sleep: async () => {}, localAppData: join(root, 'local')
  })
  const mods = await start()
  const text = (path: string) => readFile(join(game, path), 'utf8').catch(() => undefined)
  const add = async (content: Record<string, string>, name: string, on = true, nexus?: { modId: number; needs?: { modId: number; name: string }[]; category?: string }): Promise<string> => {
    const zip = join(root, `${name}.zip`)
    await writeFile(zip, makeZip(Object.entries(content).map(([path, words]) => ({ name: path, text: words }))))
    world.file = zip
    const picked = nexus
      ? await mods.pickFile(ID, zip, { name, nexus: { domain: 'boatgame', modId: nexus.modId, fileId: nexus.modId * 10, version: '1.0', at: 1 }, learned: { ...(nexus.needs && { needs: nexus.needs }), ...(nexus.category && { category: nexus.category }) } })
      : await mods.pick(ID)
    if (!picked.ok) throw new Error(picked.error)
    const { token, plan } = picked.picked!
    expect(await mods.add(token, plan.place, plan.strip, name, on)).toMatchObject({ ok: true })
    return world.saved[ID]!.mods.at(-1)!.id
  }
  const look = async () => { await mods.check(ID); return mods.state!.open! }
  return { root, game, world, mods, start, text, add, look, change: (change: ModChange) => mods.change(ID, change) }
}
const everything = async (folder: string) => Object.fromEntries(await Promise.all((await readdir(folder, { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map(async (one) => [join(one.parentPath, one.name), await readFile(join(one.parentPath, one.name), 'utf8')] as const)))

it('turns several on and off at once, and takes it back at once', async () => {
  const { game, text, add, change, look } = await setUp()
  const before = await everything(game)
  const ids = [await add({ 'data/a.txt': 'one' }, 'One'), await add({ 'data/b.txt': 'two' }, 'Two'), await add({ 'data/c.txt': 'three' }, 'Three', false)]
  const all = await everything(game)
  expect(await change({ do: 'switch', ids: ids.slice(0, 2), on: false })).toMatchObject({ ok: true, undo: true, note: '2 mods are off.' })
  expect(await everything(game)).toEqual(before)
  expect((await look()).undo).toBe('2 mods off')
  expect(await change({ do: 'undo' })).toMatchObject({ ok: true })
  expect(await everything(game)).toEqual(all)
  expect(await text('data/c.txt')).toBeUndefined()
  // A mod that is gone cannot come back, so nothing before that can be taken back.
  expect(await change({ do: 'remove', ids })).toMatchObject({ ok: true, note: expect.stringContaining('3 mods were removed.') })
  expect(await everything(game)).toEqual(before)
  expect(await change({ do: 'undo' })).toMatchObject({ ok: false })
  expect(await change({ do: 'switch', ids: ['0'.repeat(12)], on: true })).toMatchObject({ ok: false })
})

it('goes on with the others when one of several does not work', async () => {
  const { root, world, text, add, change } = await setUp()
  const ids = [await add({ 'data/a.txt': 'one' }, 'One', false), await add({ 'data/b.txt': 'two' }, 'Two', false), await add({ 'data/c.txt': 'three' }, 'Three', false)]
  await rm(join(root, 'app', world.saved[ID]!.folder, world.saved[ID]!.mods[1]!.folder, 'data/b.txt'))
  const answer = await change({ do: 'switch', ids, on: true })
  expect(answer).toMatchObject({ ok: true, undo: true, note: '2 of 3 mods turned on.', results: [{ name: 'One', ok: true }, { name: 'Two', ok: false }, { name: 'Three', ok: true }] })
  expect([await text('data/a.txt'), await text('data/b.txt'), await text('data/c.txt')]).toEqual(['one', undefined, 'three'])
  expect(world.saved[ID]!.work).toBeUndefined()
  // One undo takes back all of it.
  expect(await change({ do: 'undo' })).toMatchObject({ ok: true })
  expect([await text('data/a.txt'), await text('data/c.txt')]).toEqual(['game a', undefined])
})

it('shows who wins which file, and changes that for two mods', async () => {
  const { text, add, change, mods } = await setUp()
  const low = await add({ 'data/a.txt': 'low', 'data/same.txt': 'same' }, 'Low')
  const middle = await add({ 'data/z.txt': 'middle' }, 'Middle')
  const high = await add({ 'data/a.txt': 'high', 'data/same.txt': 'same' }, 'High')
  expect(await mods.conflicts(ID)).toMatchObject({ ok: true, data: [{ winner: { id: high }, loser: { id: low }, total: 2, differ: 1, files: [{ path: 'data\\a.txt' }, { path: 'data\\same.txt', same: true }] }] })
  expect(await change({ do: 'win', winner: low, loser: high })).toMatchObject({ ok: true, undo: true })
  expect(await text('data/a.txt')).toBe('low')
  expect(mods.modsOf(ID).map(({ id }) => id)).toContain(middle)
  expect(await change({ do: 'win', winner: low, loser: low })).toMatchObject({ ok: false })
})

it('moves the mod that changes less for the others', () => {
  const mod = (name: string, files: string[]): SavedMod => ({ id: name.repeat(12), name, file: 'x', addedAt: 1, folder: name, into: '', on: true, files: files.map((path) => ({ path, bytes: 1, hash: name.repeat(64) })) })
  const order = (mods: SavedMod[]): string => mods.map(({ name }) => name).join('')
  const list = [mod('a', ['1', '2']), mod('b', ['2']), mod('c', ['1'])]
  // Moving a to the end would also turn around a and b.
  expect(letWin(list, 'a'.repeat(12), 'c'.repeat(12))).toMatchObject({ also: [] })
  expect(order(letWin(list, 'a'.repeat(12), 'c'.repeat(12))!.mods)).toBe('cab')
  const other = letWin([mod('a', ['1', '2']), mod('b', ['1', '2', '3']), mod('c', ['1', '3'])], 'a'.repeat(12), 'c'.repeat(12))!
  expect(other.also).toHaveLength(1)
})

it('keeps categories, notes and what happened, also when a mod gets a new version', async () => {
  const { add, change, look, mods, world } = await setUp()
  const id = await add({ 'data/a.txt': 'one' }, 'One', true, { modId: 5, category: 'Gameplay' })
  expect((await look()).own[0]).toMatchObject({ category: 'Gameplay' })
  await change({ do: 'category', ids: [id], name: 'Mine' })
  await change({ do: 'notes', id, text: 'Turn off for the festival.' })
  await change({ do: 'quiet', ids: [id], on: true })
  let open = await look()
  expect(open.own[0]).toMatchObject({ category: 'Mine', noted: true, quiet: true })
  expect(open.categories).toMatchObject([{ name: 'Mine' }])
  expect(await change({ do: 'editCategory', name: 'mine', colour: 'red' })).toMatchObject({ ok: false })
  await change({ do: 'editCategory', id: open.categories[0]!.id, name: 'Better', colour: 'red' })

  const picked = await mods.pickFile(ID, world.file!, { name: 'One', nexus: { domain: 'boatgame', modId: 5, fileId: 51, version: '2.0', at: 2 } }, id)
  if (!picked.ok) throw new Error(picked.error)
  expect(await mods.add(picked.picked!.token, picked.picked!.plan.place, picked.picked!.plan.strip, 'One', true)).toMatchObject({ ok: true })
  expect((await look()).own).toMatchObject([{ id, category: 'Better', noted: true, version: '2.0', before: { version: '1.0' } }])
  await change({ do: 'switch', ids: [id], on: false })
  expect(await mods.details(ID, id)).toMatchObject({ ok: true, data: { notes: 'Turn off for the festival.', log: [{ what: 'added', version: '1.0' }, { what: 'updated', version: '2.0' }, { what: 'off' }], files: [{ path: 'data\\a.txt', state: 'off' }] } })
  await change({ do: 'goBack', id })
  await change({ do: 'deleteCategory', id: open.categories[0]!.id })
  open = await look()
  expect(open.own).toMatchObject([{ version: '1.0', category: 'Gameplay', before: { version: '2.0' } }])
})

it('says for each file of a mod what became of it', async () => {
  const { game, add, mods } = await setUp()
  const id = await add({ 'data/a.txt': 'one', 'data/b.txt': 'one', 'data/c.txt': 'one', 'data/d.txt': 'same' }, 'One')
  await add({ 'data/b.txt': 'two', 'data/d.txt': 'same' }, 'Two')
  await writeFile(join(game, 'data/c.txt'), 'something else')
  const details = await mods.details(ID, id)
  expect(details).toMatchObject({ ok: true, data: { total: 4, files: [{ state: 'used', replaces: true }, { state: 'covered', by: 'Two' }, { state: 'changed' }, { state: 'same', by: 'Two' }] } })
})

it('finds what is wrong and says how to fix it', async () => {
  const { game, add, change, mods, look } = await setUp({ 'BepInEx/plugins/Old/deep/x.txt': '', 'BepInEx/core/BepInEx.dll': '' })
  await rm(join(game, 'BepInEx/plugins/Old/deep/x.txt'))
  const needed = await add({ 'data/n.txt': 'n' }, 'Needed', false, { modId: 7 })
  const id = await add({ 'data/a.txt': 'one', 'data/b.txt': 'one' }, 'One', true, { modId: 5, needs: [{ modId: 7, name: 'Needed' }, { modId: 8, name: 'Gone' }] })
  const covered = await add({ 'data/c.txt': 'under' }, 'Under')
  await add({ 'data/c.txt': 'over' }, 'Over')
  await rm(join(game, 'data/b.txt'))
  const health = await mods.health(ID)
  if (!health.ok) throw new Error(health.error)
  expect(health.data.problems.map(({ kind, fix }) => [kind, fix])).toEqual([
    ['changed', { label: 'Put back', change: { do: 'repair' } }],
    ['need', { label: 'Get it', get: [{ modId: 8, name: 'Gone' }] }],
    ['need', { label: 'Turn on', change: { do: 'switch', ids: [needed], on: true } }],
    ['unused', { label: 'Show the mod', mod: covered }],
    ['folders', { label: 'Remove them', change: { do: 'tidy' } }]
  ])
  await look()
  expect(mods.state!.games[ID]!.problems).toBe(2)
  expect(mods.state!.open!.own.find((one) => one.id === id)!.needs).toMatchObject([{ state: 'off', id: needed }, { state: 'missing' }])
  expect(await change({ do: 'tidy' })).toMatchObject({ ok: true })
  expect(existsSync(join(game, 'BepInEx/plugins/Old'))).toBe(false)
  expect(existsSync(join(game, 'BepInEx/plugins'))).toBe(true)
})

const FOUND = { 'BepInEx/core/BepInEx.dll': '', 'BepInEx/plugins/Other/Other.dll': 'other', 'BepInEx/plugins/Other/sub/words.txt': 'words', 'BepInEx/plugins/Single.dll': 'single' }

it('turns a mod that something else put there off and on again', async () => {
  const { game, root, world, change, look, mods } = await setUp(FOUND)
  const before = await everything(game)
  const id = (await look()).found.find(({ name }) => name === 'Other')!.id
  expect(await change({ do: 'found', id, how: 'off' })).toMatchObject({ ok: true })
  expect(existsSync(join(game, 'BepInEx/plugins/Other'))).toBe(false)
  let open = await look()
  expect(open.own).toEqual([])
  const kept = open.found.find(({ name }) => name === 'Other')!
  expect(kept).toMatchObject({ off: true, kept: true, bytes: 10 })
  expect(mods.state!.games[ID]).toMatchObject({ own: 0, on: 0, found: 2 })
  // It is no mod of the app, so none of this touches it.
  await change({ do: 'allOff' })
  expect(await change({ do: 'found', id: kept.id, how: 'on' })).toMatchObject({ ok: true })
  expect(await everything(game)).toEqual(before)
  expect(world.saved[ID]).toMatchObject({ mods: [], placed: [], folders: [] })
  expect(Object.keys(await everything(join(root, 'app')))).toEqual([])
  open = await look()
  expect(open.found).toHaveLength(2)
  expect(open.found.every(({ off }) => !off)).toBe(true)
})

it('takes a found mod over without changing a file, and removes one to the Recycle Bin', async () => {
  const { game, root, change, look, world } = await setUp(FOUND)
  const before = await everything(game)
  const [other, single] = (await look()).found
  expect(await change({ do: 'found', id: other!.id, how: 'takeOver' })).toMatchObject({ ok: true })
  expect(await everything(game)).toEqual(before)
  const open = await look()
  expect(open.own).toMatchObject([{ name: 'Other', on: true, files: 2 }])
  expect(open.found).toMatchObject([{ name: 'Single' }])
  await change({ do: 'switch', ids: [open.own[0]!.id], on: false })
  expect(existsSync(join(game, 'BepInEx/plugins/Other'))).toBe(false)

  expect(await change({ do: 'found', id: single!.id, how: 'delete' })).toMatchObject({ ok: true, note: expect.stringContaining('Recycle Bin') })
  expect(existsSync(join(game, 'BepInEx/plugins/Single.dll'))).toBe(false)
  expect(existsSync(join(game, 'BepInEx/plugins'))).toBe(true)
  expect(Object.values(await everything(join(root, 'bin', String(world.binned))))).toEqual(['single'])
  expect((await look()).found).toEqual([])
})

it('leaves a found mod alone when it is not sure whose files those are', async () => {
  const { game, root, world, change, look } = await setUp({ ...FOUND, 'nativePC/pl/x.txt': 'x' })
  await mkdir(join(root, 'staging'))
  await rm(join(game, 'BepInEx/plugins/Single.dll'))
  await writeFile(join(root, 'staging/Single.dll'), 'single')
  await link(join(root, 'staging/Single.dll'), join(game, 'BepInEx/plugins/Single.dll'))
  const before = await everything(game)
  const found = (await look()).found
  expect(found.find(({ from }) => from === 'nativePC')!.why).toBeDefined()
  for (const { id } of found.filter(({ name }) => name !== 'Other')) expect(await change({ do: 'found', id, how: 'off' })).toMatchObject({ ok: false })
  world.open = true
  expect(await change({ do: 'found', id: found.find(({ name }) => name === 'Other')!.id, how: 'delete' })).toMatchObject({ ok: false })
  expect(await everything(game)).toEqual(before)
  expect(world.saved[ID]?.mods ?? []).toEqual([])
})

it('does not turn a found mod on over the files of another one', async () => {
  const { add, change, look, text } = await setUp(FOUND)
  await change({ do: 'found', id: (await look()).found.find(({ name }) => name === 'Other')!.id, how: 'off' })
  const kept = (await look()).found.find((one) => one.kept)!.id
  const own = await add({ 'BepInEx/plugins/Other/Other.dll': 'newer' }, 'Newer')
  expect(await change({ do: 'found', id: kept, how: 'on' })).toMatchObject({ ok: false, error: expect.stringContaining('Newer') })
  expect(await text('BepInEx/plugins/Other/Other.dll')).toBe('newer')
  await change({ do: 'remove', ids: [own] })
  expect(await change({ do: 'found', id: kept, how: 'on' })).toMatchObject({ ok: true })
  expect(await text('BepInEx/plugins/Other/Other.dll')).toBe('other')
})

it('copies, renames and fills sets, and moves one to another PC', async () => {
  const { root, world, add, change, look, mods } = await setUp()
  const first = await add({ 'data/a.txt': 'one' }, 'One', true, { modId: 5 })
  const second = await add({ 'data/b.txt': 'two' }, 'Two', true, { modId: 6 })
  await change({ do: 'notes', id: first, text: 'Line 1\nLine 2' })
  await change({ do: 'saveSet', name: 'All' })
  const set = (await look()).sets[0]!
  expect(set).toMatchObject({ mods: [first, second], current: true })
  expect(await change({ do: 'copySet', id: set.id, name: 'all' })).toMatchObject({ ok: false })
  await change({ do: 'copySet', id: set.id, name: 'Few' })
  const few = (await look()).sets[1]!
  await change({ do: 'inSet', id: few.id, ids: [first], on: false })
  await change({ do: 'renameSet', id: few.id, name: 'Only two' })
  expect((await look()).sets).toMatchObject([{ on: 2 }, { name: 'Only two', mods: [second], current: false }])

  world.file = join(root, 'all.json')
  expect(await mods.exportSet(ID, set.id)).toMatchObject({ ok: true })
  const text = await readFile(world.file, 'utf8')
  expect(JSON.parse(text)).toMatchObject({ name: 'All', nexusGame: 'boatgame', mods: [{ name: 'One', version: '1.0', nexusMod: 5, nexusFile: 50, notes: 'Line 1\nLine 2' }, { name: 'Two' }] })
  expect(text).not.toContain(root.slice(0, 8).replace(/\\/g, '\\\\'))

  await change({ do: 'remove', ids: [first] })
  const file = world.file
  const read = await mods.importSet(ID)
  if (!read.ok) throw new Error(read.error)
  expect(read.data).toMatchObject({ name: 'All', mods: [{ name: 'One', nexus: { modId: 5, fileId: 50 } }, { name: 'Two', have: { id: second } }] })
  expect(read.data!.mods[0]!.have).toBeUndefined()
  expect(await change({ do: 'importSet', token: read.data!.token, name: 'From a friend' })).toMatchObject({ ok: true })
  expect((await look()).sets.at(-1)).toMatchObject({ mods: [second], wants: [{ name: 'One', modId: 5, fileId: 50 }] })
  // The missing one takes its place when it arrives.
  const again = await add({ 'data/a.txt': 'one' }, 'One', false, { modId: 5 })
  expect((await look()).sets.at(-1)).toMatchObject({ mods: [again, second], wants: [] })
  expect(existsSync(file)).toBe(true)
})

it('takes from a file with a set only what belongs there', async () => {
  const mods = [{ name: 'Good\u202e one\n', on: 'yes', nexusMod: 5, nexusFile: 6, path: 'C:\\Windows', notes: 'a'.repeat(9000) }, { name: 7 }, { name: 'No page', on: true, nexusMod: -1, nexusFile: 1 }, null, 'x']
  expect(readSet(JSON.stringify({ format: 'game-library-mods', version: 1, name: '  ', game: ['x'], nexusGame: '../../evil', mods, __proto__: { x: 1 } }))).toEqual({
    name: 'Imported', game: '', mods: [{ name: 'Good one', on: false, notes: 'a'.repeat(2000) }, { name: 'No page', on: true }]
  })
  expect(readSet(JSON.stringify({ format: 'game-library-mods', version: 1, name: 'x', game: 'y', nexusGame: 'boatgame', mods }))).toMatchObject({ domain: 'boatgame', mods: [{ nexus: { modId: 5, fileId: 6 } }, {}] })
  for (const text of ['', '{', '[]', 'null', '{"format":"game-library-mods","version":2,"mods":[]}', JSON.stringify({ format: 'game-library-mods', version: 1, mods: [] }), JSON.stringify({ format: 'game-library-mods', version: 1, mods: Array(5001).fill({ name: 'x' }) })]) expect(readSet(text)).toBeUndefined()
  const { mods: app, world, root, change } = await setUp()
  world.file = join(root, 'big.json')
  await writeFile(world.file, ' '.repeat(3 * 1024 * 1024))
  expect(await app.importSet(ID)).toMatchObject({ ok: false })
  expect(await change({ do: 'importSet', token: 'a'.repeat(12), name: 'x' })).toMatchObject({ ok: false })
})

it('loads mods from before there were categories, notes and logs, and writes nothing until something changes', async () => {
  const { world, start, game, change } = await setUp()
  const old: SavedGame = {
    title: 'Boat Game', root: game, folder: 'Boat Game (0123456789ab)', placed: [], folders: [],
    mods: [{ id: 'a'.repeat(12), name: 'Old', file: 'Old.zip', addedAt: 5, folder: 'mods\\Old (aaaaaaaaaaaa)', into: 'data', files: [{ path: 'data\\o.txt', bytes: 3, hash: 'b'.repeat(64) }], on: false, before: { name: 'Older', file: 'Older.zip', addedAt: 4, folder: 'mods\\Older (bbbbbbbbbbbb)', into: 'data', files: [] } }],
    sets: [{ id: 'c'.repeat(12), name: 'Set', mods: [{ id: 'a'.repeat(12), on: true }] }]
  }
  const text = JSON.stringify({ [ID]: old })
  expect(parseSavedMods(JSON.parse(text))).toEqual({ [ID]: old })
  world.saved = JSON.parse(text)
  const mods = await start()
  await mods.check(ID)
  expect(mods.state!.open).toMatchObject({ own: [{ name: 'Old', before: {} }], sets: [{ name: 'Set', on: 1, wants: [] }], categories: [] })
  expect(world.saved).toEqual({ [ID]: old })
  expect(change).toBeDefined()
  for (const wrong of [{ notes: 5 }, { category: 'x' }, { log: [{ at: 'x' }] }, { learned: { needs: [{ modId: 'x' }] } }, { foreign: 'yes' }]) expect(parseSavedMods({ [ID]: { ...old, mods: [{ ...old.mods[0], ...wrong }] } })).toBeUndefined()
})

it('tells an older mod from the versions that its page names', () => {
  expect(versionsIn(['Version 1.5 Compatible', 'Broken in Version 1.6', 'Version 1.6 Compatible (Android)', 'Gameplay', 'version 2'])).toEqual({ made: ['1.5'], broken: ['1.6'] })
  expect(olderThan('1.6.15', { made: ['1.4', '1.5'] })).toBe('1.5')
  expect(olderThan('1.6.15', { made: ['1.5', '1.6'] })).toBeUndefined()
  expect(olderThan('1.6.15', { made: ['1.10'] })).toBeUndefined()
  // The number of an engine is no version of the game.
  expect(olderThan('2019.4.1', { made: ['1.5'] })).toBeUndefined()
  expect(olderThan(undefined, { made: ['1.5'] })).toBeUndefined()
})
