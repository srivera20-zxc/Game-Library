import { existsSync } from 'node:fs'
import { mkdir, open, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { ModAnswer, ModChange } from '../../shared/mods'
import type { Game } from '../../shared/types'
import { makeFiles } from '../providers/testing'
import { isOnline } from './anti-cheat'
import * as files from './files'
import { Mods, type ModsOptions } from './mods'
import { suggest, type Folders } from './places'
import { parseSavedMods, type SavedMods } from './record'
import { makeZip } from './test-zip'
import { readWorkshop, Workshop } from './workshop'

const ID = 'gog:1'

/** Everything is in temporary folders, also what stands for the app's own folder and the Recycle Bin. */
async function setUp(inGame: Record<string, string> = {}, more: Partial<ModsOptions> = {}, change: Partial<Game> = {}) {
  const root = await realpath(await makeFiles({ 'bin/x': '', 'Boat Game/Boat.exe': 'program', 'Boat Game/data/a.txt': 'game a', ...Object.fromEntries(Object.entries(inGame).map(([path, text]) => [`Boat Game/${path}`, text])) }))
  const game = join(root, 'Boat Game')
  const world = {
    games: [{ id: ID, store: 'gog', storeGameId: '1', title: 'Boat Game', access: 'owned', installed: true, installPath: game, ...change }] as Game[],
    saved: {} as SavedMods, open: false, runs: false, archive: undefined as string | undefined, folder: undefined as string | undefined, opened: [] as string[], binned: 0, now: 1_700_000_000_000
  }
  const options: ModsOptions = {
    games: () => world.games,
    folder: join(root, 'app'),
    file: {
      load: async () => structuredClone(world.saved),
      // As the real file does it, only what the reader accepts counts.
      save: async (mods) => void (world.saved = parseSavedMods(JSON.parse(JSON.stringify(mods)))!)
    },
    gameOpen: async () => world.open,
    runsFrom: async () => world.runs,
    workshop: { libraries: async () => [], items: async () => [], learnNames: async () => false },
    chooseArchive: async () => world.archive,
    chooseFolder: async () => world.folder,
    bin: async (path) => rename(path, join(root, 'bin', String(++world.binned))),
    chooseExport: async () => world.archive,
    chooseImport: async () => world.archive,
    openFolder: async (path) => void world.opened.push(path),
    openUri: async (address) => void world.opened.push(address),
    onChange: () => {},
    now: () => (world.now += 1000),
    sleep: async () => {},
    ...more
  }
  const mods = await Mods.open(options)
  const text = (path: string) => readFile(join(game, path), 'utf8').catch(() => undefined)
  const pick = async (content: Record<string, string>, name = 'Mod.zip') => {
    world.archive = join(root, name)
    await writeFile(world.archive, makeZip(Object.entries(content).map(([path, words]) => ({ name: path, text: words }))))
    const result = await mods.pick(ID)
    if (!result.ok) throw new Error(result.error)
    return result.picked!
  }
  const add = async (content: Record<string, string>, name = 'Mod', on = true): Promise<string> => {
    const { token, plan } = await pick(content, `${name}.zip`)
    expect(await mods.add(token, plan.place, plan.strip, name, on)).toMatchObject({ ok: true })
    return world.saved[ID]!.mods.at(-1)!.id
  }
  const change_ = (change: ModChange, how?: 'keep' | 'replace') => mods.change(ID, change, how)
  const look = async () => { await mods.check(ID); return mods.state!.open! }
  return { root, game, world, options, mods, text, pick, add, change: change_, look }
}
const everything = async (folder: string) => Object.fromEntries(await Promise.all((await readdir(folder, { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map(async (one) => [join(one.parentPath, one.name), await readFile(join(one.parentPath, one.name), 'utf8')] as const)))

it('puts a mod in, and puts the game back exactly as it was', async () => {
  const { game, text, add, change, world, look, root } = await setUp()
  const before = await everything(game)
  const id = await add({ 'data/a.txt': 'mod a', 'data/new/b.txt': 'mod b' })
  expect(await text('data/a.txt')).toBe('mod a')
  expect(await text('data/new/b.txt')).toBe('mod b')
  expect((await look()).own).toMatchObject([{ id, name: 'Mod', on: true, files: 2, shares: [] }])
  // The original waits in the app's folder under its own name.
  expect(Object.values(await everything(join(root, 'app')))).toContain('game a')

  expect(await change({ do: 'switch', ids: [id], on: false })).toMatchObject({ ok: true })
  expect(await everything(game)).toEqual(before)
  expect(existsSync(join(game, 'data/new'))).toBe(false)
  expect(world.saved[ID]).toMatchObject({ placed: [], folders: [] })
  expect(world.saved[ID]!.work).toBeUndefined()

  await change({ do: 'switch', ids: [id], on: true })
  expect(await text('data/a.txt')).toBe('mod a')
  expect(await change({ do: 'remove', ids: [id] })).toMatchObject({ ok: true, note: expect.stringContaining('Recycle Bin') })
  expect(await everything(game)).toEqual(before)
  expect(world.saved[ID]!.mods).toEqual([])
  expect(world.binned).toBe(1)
})

it('says what an archive replaces and shares, and changes nothing until it is added', async () => {
  const { game, pick, add, mods, world, root } = await setUp()
  const before = await everything(game)
  const picked = await pick({ 'data/a.txt': 'x', 'data/tool.dll': 'y', 'fomod/ModuleConfig.xml': '' }, 'Better_Boats-12-1-0.zip')
  expect(picked).toMatchObject({ name: 'Better Boats', programs: ['data\\tool.dll'], installer: true, plan: { replaces: 1, total: 3, shares: [], files: [{ path: 'data\\a.txt', replaces: true }, {}, {}] } })
  expect(await everything(game)).toEqual(before)
  await mods.drop()
  expect(await readdir(join(root, 'app/unpacking'))).toEqual([])
  expect(await mods.add(picked.token, picked.plan.place, false, 'x', true)).toMatchObject({ ok: false })
  await add({ 'data/a.txt': 'x' }, 'First')
  // The app has the original of this one already, so it is not counted as a file of the game.
  expect((await pick({ 'data/a.txt': 'y' })).plan).toMatchObject({ replaces: 0, shares: [{ name: 'First', files: 1, on: true }] })
  expect(world.saved[ID]!.mods).toHaveLength(1)
})

it('lets the later mod win, and follows a new order', async () => {
  const { text, add, change, look } = await setUp()
  const first = await add({ 'data/a.txt': 'first', 'data/one.txt': '1' }, 'First')
  const second = await add({ 'data/A.txt': 'second' }, 'Second')
  expect(await text('data/a.txt')).toBe('second')
  expect((await look()).own.map(({ shares }) => shares)).toEqual([[{ id: second, name: 'Second', files: 1, same: 0, wins: false, on: true }], [{ id: first, name: 'First', files: 1, same: 0, wins: true, on: true }]])
  await change({ do: 'order', ids: [second, first] })
  expect(await text('data/a.txt')).toBe('first')
  await change({ do: 'switch', ids: [first], on: false })
  expect(await text('data/a.txt')).toBe('second')
  expect(await text('data/one.txt')).toBeUndefined()
  await change({ do: 'allOff' })
  expect(await text('data/a.txt')).toBe('game a')
  expect(await change({ do: 'order', ids: [first, first] })).toMatchObject({ ok: false })
  expect(await change({ do: 'order', ids: [first] })).toMatchObject({ ok: false })
})

it('asks before it touches a file that something else has changed', async () => {
  const { game, text, add, change, look, root } = await setUp()
  const id = await add({ 'data/a.txt': 'mod', 'data/b.txt': 'mod b' })
  await writeFile(join(game, 'data/a.txt'), 'updated game')
  expect((await look()).own[0]).toMatchObject({ changed: 1 })
  const asked = await change({ do: 'switch', ids: [id], on: false })
  expect(asked).toMatchObject({ ok: false, changed: ['data\\a.txt'] })
  // Not even the files that nothing has changed.
  expect(await text('data/b.txt')).toBe('mod b')
  expect(await text('data/a.txt')).toBe('updated game')

  expect(await change({ do: 'switch', ids: [id], on: false }, 'keep')).toMatchObject({ ok: true, note: expect.stringContaining('stayed') })
  expect(await text('data/a.txt')).toBe('updated game')
  expect(await text('data/b.txt')).toBeUndefined()
  expect(Object.values(await everything(join(root, 'app')))).toContain('game a')

  // From now on, the updated file is the one to put back.
  await change({ do: 'switch', ids: [id], on: true })
  await change({ do: 'switch', ids: [id], on: false })
  expect(await text('data/a.txt')).toBe('updated game')
})

it('puts the old file back over a changed one only if the user says so, and keeps a copy', async () => {
  const { game, text, add, change, root } = await setUp()
  const id = await add({ 'data/a.txt': 'mod' })
  await writeFile(join(game, 'data/a.txt'), 'something else')
  expect(await change({ do: 'switch', ids: [id], on: false }, 'replace')).toMatchObject({ ok: true, note: expect.stringContaining('copy') })
  expect(await text('data/a.txt')).toBe('game a')
  expect(Object.values(await everything(join(root, 'app')))).toContain('something else')
})

it('puts mods back after an update, and then gives back the updated file', async () => {
  const { game, text, add, change, look } = await setUp()
  const id = await add({ 'data/a.txt': 'mod', 'data/b.txt': 'b' })
  await writeFile(join(game, 'data/a.txt'), 'updated game')
  await rm(join(game, 'data/b.txt'))
  expect(await change({ do: 'repair' })).toMatchObject({ ok: true })
  expect(await text('data/a.txt')).toBe('mod')
  expect(await text('data/b.txt')).toBe('b')
  expect((await look()).own[0]!.changed).toBeUndefined()
  await change({ do: 'switch', ids: [id], on: false })
  expect(await text('data/a.txt')).toBe('updated game')
})

it('takes everything back when a change fails in the middle', async () => {
  const { game, add, change, world } = await setUp({ 'data/z.txt': 'game z' })
  const id = await add({ 'data/a.txt': 'mod', 'data/m/m.txt': 'mod', 'data/z.txt': 'mod' }, 'Mod', false)
  const before = await everything(game)
  const real = files.apply
  let count = 0
  const spy = vi.spyOn(files, 'apply').mockImplementation(async (...args) => { if (++count === 3) throw new files.CannotChange('No.'); return real(...args) })
  expect(await change({ do: 'switch', ids: [id], on: true })).toEqual({ ok: false, error: 'No. Everything is as it was before.' })
  spy.mockRestore()
  expect(count).toBe(6)
  expect(await everything(game)).toEqual(before)
  expect(existsSync(join(game, 'data/m'))).toBe(false)
  expect(world.saved[ID]!.mods[0]!.on).toBe(false)
  expect(await change({ do: 'switch', ids: [id], on: true })).toMatchObject({ ok: true })
  await change({ do: 'switch', ids: [id], on: false })
  expect(await everything(game)).toEqual(before)
  expect(world.saved[ID]!.work).toBeUndefined()
})

it('recovers after the app stopped in the middle, wherever that was', async () => {
  for (const stopAt of [0, 1, 2, 3]) {
    const { game, add, world, options, root } = await setUp({ 'data/z.txt': 'game z' })
    const id = await add({ 'data/a.txt': 'mod a', 'data/m/m.txt': 'mod m', 'data/z.txt': 'mod z' }, 'Mod', false)
    const before = await everything(game)
    // As a power cut leaves it: the plan is saved, some files are done, one is half written, and nothing runs afterwards.
    const real = files.apply
    let done = 0
    const spy = vi.spyOn(files, 'apply').mockImplementation(async (...args) => { if (done++ >= stopAt) return new Promise(() => {}); return real(...args) })
    // The last one stops when every file is there, before the app has noted that.
    let ended = false
    const first = await Mods.open({ ...options, file: { ...options.file, save: async (mods) => { if (mods[ID]!.work) return options.file.save(mods); ended = true; return new Promise(() => {}) } } })
    void first.change(ID, { do: 'switch', ids: [id], on: true })
    await vi.waitFor(() => expect(ended || done === stopAt + 1).toBe(true))
    spy.mockRestore()
    if (stopAt < 3) await writeFile(join(game, `data/${['a.txt', 'm/m.txt', 'z.txt'][stopAt]!}${files.PART}`), 'half').catch(() => undefined)
    expect(world.saved[ID]!.work?.steps).toHaveLength(3)

    const second = await Mods.open(options)
    world.open = true
    await second.start()
    // Not while a game is open.
    expect(world.saved[ID]!.work).toBeDefined()
    world.open = false
    await second.start()
    expect(world.saved[ID]!.work).toBeUndefined()
    expect(await everything(game), `${stopAt}`).toEqual(before)
    expect(existsSync(join(game, 'data/m'))).toBe(false)
    expect(await second.change(ID, { do: 'switch', ids: [id], on: true })).toMatchObject({ ok: true })
    expect(await readFile(join(game, 'data/z.txt'), 'utf8')).toBe('mod z')
    await rm(root, { recursive: true })
  }
})

it('adds nothing to a game with an anti-cheat, and leaves it alone', async () => {
  for (const sign of ['EasyAntiCheat/EasyAntiCheat_EOS_Setup.exe', 'start_protected_game.exe', 'bin/BattlEye/BEService_x64.exe', 'vgk.sys', 'EAAntiCheat.GameServiceLauncher.exe', 'x/GameGuard.des', 'Data/ACE-BASE.sys', 'My AntiCheat/x.dll', 'game/cs2.exe']) {
    const { game, mods, world, root, look } = await setUp({ [sign]: 'x' })
    const before = await everything(game)
    world.archive = join(root, 'never asked.zip')
    expect(await mods.pick(ID), sign).toMatchObject({ ok: false })
    expect((await look()).block?.why, sign).toMatch(/antiCheat|online/)
    expect(await everything(game)).toEqual(before)
  }
})

it('finds an anti-cheat beside the folder, and one that came with an update', async () => {
  const { game, root, mods, add, change, text } = await setUp()
  const id = await add({ 'data/a.txt': 'mod' })
  const second = await add({ 'data/a.txt': 'other' }, 'Other')
  await mkdir(join(game, 'EasyAntiCheat'))
  expect(await change({ do: 'order', ids: [second, id] })).toMatchObject({ ok: false, error: expect.stringContaining('Turn all off') })
  expect(await text('data/a.txt')).toBe('other')
  // Taking mods out is always possible.
  expect(await change({ do: 'allOff' })).toMatchObject({ ok: true })
  expect(await text('data/a.txt')).toBe('game a')
  expect(await change({ do: 'switch', ids: [id], on: true })).toMatchObject({ ok: false, error: expect.stringContaining('Easy Anti-Cheat') })
  await rm(join(game, 'EasyAntiCheat'), { recursive: true })
  await mkdir(join(root, 'BattlEye'))
  expect(await mods.pick(ID)).toMatchObject({ ok: false, error: expect.stringContaining('BattlEye') })
})

it('knows online games by number, name and folder', () => {
  const game = (title: string, more: Partial<Game> = {}) => ({ store: 'gog' as const, storeGameId: '1', title, ...more })
  for (const [one, folder] of [[game('Anything', { store: 'steam', storeGameId: '730' }), ''], [game('VALORANT™'), ''], [game('My shooter'), 'Destiny 2'], [game('Call of Duty®: Black Ops 6'), ''], [game('Tom Clancy’s Rainbow Six® Siege X'), '']] as const) expect(isOnline(one, folder), one.title).toBe(true)
  for (const title of ['Rusty Lake', 'Stardew Valley', 'Half-Life 2', 'Diablo', 'Path of the Exile']) expect(isOnline(game(title), title), title).toBe(false)
})

it('changes nothing while a game is open, or where the app may not', async () => {
  const { world, mods, add, change, text } = await setUp()
  const id = await add({ 'data/a.txt': 'mod' })
  const off: ModChange = { do: 'switch', ids: [id], on: false }
  world.open = true
  expect(await change(off)).toMatchObject({ ok: false, error: expect.stringContaining('open') })
  world.open = false
  world.runs = true
  expect(await change(off)).toMatchObject({ ok: false, error: expect.stringContaining('open') })
  expect(await mods.pick(ID)).toMatchObject({ ok: false })
  world.runs = false
  expect(await text('data/a.txt')).toBe('mod')
  const path = world.games[0]!.installPath!
  for (const [installPath, why] of [['C:\\Program Files\\WindowsApps\\Boat', 'Windows protects'], [`${path} moved`, 'not there'], ['\\\\server\\Boat', 'not known'], [undefined, 'not known']] as const) {
    world.games = [{ ...world.games[0]!, installPath: installPath! }]
    expect(await change(off), why).toMatchObject({ ok: false, error: expect.stringContaining(why) })
  }
})

it('sees a program that runs from a folder', async () => {
  const { game } = await setUp()
  expect(await files.runsFrom(game)).toBe(false)
  // Its own program, copied, would have to be started for this. Windows answers the same way for the one that runs these tests.
  await expect(open(process.execPath, 'r+').then((file) => file.close())).rejects.toMatchObject({ code: expect.stringMatching(/EBUSY|EPERM|EACCES/) })
})

it('never goes through a link', async () => {
  const { game, root, pick, mods, text, add } = await setUp()
  await mkdir(join(root, 'elsewhere'))
  await symlink(join(root, 'elsewhere'), join(game, 'linked'), 'junction')
  await expect(pick({ 'linked/a.txt': 'x' })).rejects.toThrow(/link/)
  // The link can also come after the plan.
  const { token, plan } = await pick({ 'data/later/a.txt': 'x' })
  await symlink(join(root, 'elsewhere'), join(game, 'data/later'), 'junction')
  expect(await mods.add(token, plan.place, plan.strip, 'Mod', true)).toMatchObject({ ok: false, error: expect.stringContaining('link') })
  expect(await readdir(join(root, 'elsewhere'))).toEqual([])
  await add({ 'data/ok.txt': 'x' })
  expect(await text('data/ok.txt')).toBe('x')
})

it('lets the user choose another folder, but only inside the game', async () => {
  const { game, root, pick, mods, world, text } = await setUp({ 'data/deep/x': '' })
  const { token, plan } = await pick({ 'Thing/a.txt': 'x' })
  expect(plan).toMatchObject({ strip: true, files: [{ path: 'a.txt' }] })
  for (const folder of [root, join(root, 'bin'), join(game, '..')]) {
    world.folder = folder
    expect(await mods.plan(token, 'other', true)).toMatchObject({ ok: false, error: expect.stringContaining('inside') })
  }
  world.folder = undefined
  expect(await mods.plan(token, 'other', true)).toMatchObject({ ok: true })
  world.folder = join(game, 'data/deep')
  const next = await mods.plan(token, 'other', false)
  if (!next.ok) throw new Error(next.error)
  expect(next.plan!.files).toEqual([{ path: 'data\\deep\\Thing\\a.txt' }])
  expect(await mods.add(token, '000000000000', false, 'Mod', true)).toMatchObject({ ok: false })
  expect(await mods.add(token, next.plan!.place, false, 'Mod', true)).toMatchObject({ ok: true })
  expect(await text('data/deep/Thing/a.txt')).toBe('x')
})

it('goes through sets of mods', async () => {
  const { add, change, text, look } = await setUp()
  const first = await add({ 'data/a.txt': 'first' }, 'First')
  await change({ do: 'saveSet', name: 'One' })
  await add({ 'data/a.txt': 'second' }, 'Second')
  await change({ do: 'saveSet', name: 'Both' })
  const { sets } = await look()
  expect(sets).toMatchObject([{ name: 'One', on: 1, current: false }, { name: 'Both', on: 2, current: true }])
  await change({ do: 'useSet', id: sets[0]!.id })
  expect(await text('data/a.txt')).toBe('first')
  await change({ do: 'useSet', id: sets[1]!.id })
  expect(await text('data/a.txt')).toBe('second')
  // A set can name a mod that is gone.
  await change({ do: 'remove', ids: [first] })
  expect(await change({ do: 'useSet', id: sets[0]!.id })).toMatchObject({ ok: true })
  expect(await text('data/a.txt')).toBe('game a')
  await change({ do: 'deleteSet', id: sets[0]!.id })
  expect((await look()).sets).toHaveLength(1)
})

it('keeps mods of a game that was uninstalled until the user lets them go', async () => {
  const { game, add, change, mods, world, look } = await setUp()
  await add({ 'data/a.txt': 'mod' })
  world.games = []
  await look()
  expect(mods.state!.gone).toEqual([{ gameId: ID, title: 'Boat Game', own: 1, on: 1 }])
  expect(mods.modsIn(game)).toBe(1)
  expect(await change({ do: 'forget' })).toMatchObject({ ok: false, error: expect.stringContaining('off first') })
  expect(world.binned).toBe(0)
  expect(await change({ do: 'allOff' })).toMatchObject({ ok: true })
  expect(await change({ do: 'switch', ids: [world.saved[ID]!.mods[0]!.id], on: true })).toMatchObject({ ok: false, error: expect.stringContaining('not installed') })
  // The store took its own files with it, and only the mod is left.
  await rm(join(game, 'Boat.exe'))
  await rm(game, { recursive: true })
  expect(await change({ do: 'forget' })).toMatchObject({ ok: true })
  expect(world.binned).toBe(1)
  expect(world.saved).toEqual({})
})

it('shows mods that something else put there, but not its own', async () => {
  const { add, look } = await setUp({ 'BepInEx/plugins/Other/x.dll': '', 'BepInEx/plugins/single.dll': 'abc', 'BepInEx/plugins/off.dll.disabled': '', 'BepInEx/plugins/note.txt': '', 'vortex.deployment.json': '' })
  await add({ 'BepInEx/plugins/Mine/x.dll': 'x' }, 'Mine')
  const { found, manager } = await look()
  expect(found.map(({ name, from, bytes, off }) => [name, from, bytes, off])).toEqual([['off', 'BepInEx\\plugins', 0, true], ['Other', 'BepInEx\\plugins', undefined, undefined], ['single', 'BepInEx\\plugins', 3, undefined]])
  expect(manager).toBe('Vortex')
})

it('suggests where a mod goes', () => {
  const folders = (more: Partial<Folders> = {}): Folders => ({ top: new Map([['data', 'Data'], ['boat', 'Boat']]), mods: [], ...more })
  const into = (paths: string[], more?: Partial<Folders>) => { const { places, place, strip } = suggest(paths, folders(more), 'Name'); return [places.find(({ id }) => id === place)!.into, strip] }
  expect(into(['Data\\x.esp'])).toEqual(['', false])
  expect(into(['Mod 1\\Data\\x.esp', 'Mod 1\\readme.txt'])).toEqual(['', true])
  expect(into(['x.esp', 'readme.txt'])).toEqual(['Data', false])
  expect(into(['Mod\\x.pak', 'Mod\\x.ucas'], { paks: 'Boat\\Content\\Paks' })).toEqual(['Boat\\Content\\Paks\\~mods', true])
  expect(into(['BepInEx\\plugins\\x.dll', 'BepInEx\\config\\x.cfg'])).toEqual(['', false])
  expect(into(['x.dll'], { mods: ['BepInEx\\plugins'] })).toEqual(['BepInEx\\plugins', false])
  expect(into(['Tractor\\manifest.json', 'Tractor\\x.dll'], { mods: ['Mods'] })).toEqual(['Mods', false])
  expect(into(['manifest.json', 'x.dll'], { mods: ['Mods'] })).toEqual(['Mods\\Name', false])
  expect(into(['Thing\\x.bin'])).toEqual(['', true])
})

it('reads the Workshop, and asks Steam for names', async () => {
  const text = '"AppWorkshop" { "appid" "10" "WorkshopItemsInstalled" { "123" { "size" "50" } "x" { } } "WorkshopItemDetails" { "999" { } } }'
  expect([...readWorkshop(text)]).toEqual([['123', 50]])
  const root = await makeFiles({ 'steamapps/workshop/appworkshop_10.acf': text })
  const asked: string[] = []
  const answer = { response: { publishedfiledetails: [{ publishedfileid: '123', result: 1, title: 'Nice boats' }] } }
  const workshop = new Workshop({ steamRoot: async () => root, system: { fetch: (async (_: string, init: RequestInit) => { asked.push(String(init.body)); return new Response(JSON.stringify(answer)) }) as unknown as typeof fetch } })
  const libraries = await workshop.libraries()
  expect(await workshop.items('10', libraries)).toMatchObject([{ name: 'Workshop item 123', item: '123', bytes: 50, from: 'Steam Workshop' }])
  expect(await workshop.learnNames(['123'])).toBe(true)
  expect(await workshop.learnNames(['123'])).toBe(false)
  expect(asked).toEqual(['itemcount=1&publishedfileids%5B0%5D=123'])
  expect(await workshop.items('10', libraries)).toMatchObject([{ name: 'Nice boats' }])
  expect(await workshop.items('11', libraries)).toEqual([])
})

it('opens only pages that it builds itself', async () => {
  const { mods, world } = await setUp()
  await mods.openLink(ID, { to: 'item', item: '12' })
  expect(world.opened).toEqual(['steam://url/CommunityFilePage/12'])
  expect(await mods.openLink(ID, { to: 'workshop' })).toMatchObject({ ok: false })
  expect(await mods.openLink('gog:9', { to: 'folder' })).toMatchObject({ ok: false })
})

it('uses no saved list with a path that leads out of the game', async () => {
  const { add, world } = await setUp()
  await add({ 'data/a.txt': 'mod' })
  expect(parseSavedMods(world.saved)).toBeDefined()
  const spoil = (change: (game: SavedMods[string]) => void) => { const copy = structuredClone(world.saved); change(copy[ID]!); return parseSavedMods(copy) }
  expect(spoil((game) => { game.placed[0]!.path = '..\\x' })).toBeUndefined()
  expect(spoil((game) => { game.placed[0]!.original!.at = 'C:\\x' })).toBeUndefined()
  expect(spoil((game) => { game.folder = '..' })).toBeUndefined()
  expect(spoil((game) => { game.mods[0]!.files[0]!.path = 'a\\..\\..\\b' })).toBeUndefined()
  expect(spoil((game) => { game.root = '\\\\server\\x' })).toBeUndefined()
})

it('does one change at a time', async () => {
  const { add, change } = await setUp()
  const id = await add({ 'data/a.txt': 'mod' })
  const answers: ModAnswer[] = await Promise.all([change({ do: 'switch', ids: [id], on: false }), change({ do: 'allOff' })])
  expect(answers.map(({ ok }) => ok)).toEqual([true, false])
})

it('looks at every game, and waits while one is open', async () => {
  const waits: number[] = []
  const { mods, world } = await setUp({ 'BepInEx/plugins/x.dll': '' }, { sleep: async (ms) => { waits.push(ms); if (ms > 1000) world.open = false; await new Promise((resolve) => setImmediate(resolve)) } })
  world.games.push({ ...world.games[0]!, id: 'gog:2', installPath: 'C:\\Program Files\\WindowsApps\\X' })
  world.open = true
  await mods.check()
  await vi.waitFor(() => { expect(mods.state!.looking).toBeUndefined(); expect(Object.keys(mods.state!.games)).toHaveLength(2) })
  expect(waits.filter((ms) => ms > 1000)).toHaveLength(1)
  expect(mods.state!.games).toEqual({ [ID]: { own: 0, on: 0, workshop: 0, found: 1 }, 'gog:2': { own: 0, on: 0, workshop: 0, found: 0, block: { why: 'protected' } } })
})

const FROM = { name: 'Better Sails', nexus: { domain: 'boatgame', modId: 5, fileId: 50, version: '1.0', at: 1 } }
const archive = async (root: string, content: Record<string, string>, name = 'x.zip'): Promise<string> => {
  await writeFile(join(root, name), makeZip(Object.entries(content).map(([path, text]) => ({ name: path, text }))))
  return join(root, name)
}

it('updates a mod in its place, goes back, and leaves no trace when it is off', async () => {
  const { root, game, mods, world, text, change, look, add } = await setUp()
  const before = await everything(game)
  const first = await mods.pickFile(ID, await archive(root, { 'data/a.txt': 'v1', 'data/old.txt': 'old' }), FROM)
  if (!first.ok) throw new Error(first.error)
  expect(first.picked).toMatchObject({ name: 'Better Sails' })
  await mods.add(first.picked!.token, first.picked!.plan.place, false, 'Better Sails', true)
  const id = world.saved[ID]!.mods[0]!.id
  await add({ 'other.txt': 'o' }, 'Other')
  const update = async (words: string, version: string) => {
    const next = await mods.pickFile(ID, await archive(root, { 'data/a.txt': words, 'data/new.txt': 'new' }), { ...FROM, nexus: { ...FROM.nexus, fileId: 60, version } }, id)
    if (!next.ok) throw new Error(next.error)
    expect(next.picked).toMatchObject({ updates: { name: 'Better Sails', on: true }, plan: { shares: [] } })
    return mods.add(next.picked!.token, next.picked!.plan.place, false, 'Better Sails', true)
  }
  expect(await update('v2', '2.0')).toMatchObject({ ok: true, note: expect.stringContaining('was updated') })
  expect([await text('data/a.txt'), await text('data/old.txt'), await text('data/new.txt')]).toEqual(['v2', undefined, 'new'])
  expect((await look()).own).toMatchObject([{ id, version: '2.0', before: { version: '1.0' }, nexus: { modId: 5, fileId: 60 } }, { name: 'Other' }])
  expect(await change({ do: 'goBack', id })).toMatchObject({ ok: true })
  expect([await text('data/a.txt'), await text('data/old.txt'), await text('data/new.txt')]).toEqual(['v1', 'old', undefined])
  await change({ do: 'goBack', id })
  await update('v3', '3.0')
  expect(world.binned).toBe(1)
  await change({ do: 'remove', ids: [id] })
  await change({ do: 'allOff' })
  expect(await everything(game)).toEqual(before)
})

it('does not update over files that something else changed', async () => {
  const { root, game, mods, world, add, text } = await setUp()
  const id = await add({ 'data/a.txt': 'v1' })
  await writeFile(join(game, 'data/a.txt'), 'changed by hand')
  const next = await mods.pickFile(ID, await archive(root, { 'data/a.txt': 'v2' }), FROM, id)
  if (!next.ok) throw new Error(next.error)
  expect(await mods.add(next.picked!.token, next.picked!.plan.place, false, 'Mod', true)).toMatchObject({ ok: false, error: expect.stringContaining('Turn that mod off first') })
  expect(await text('data/a.txt')).toBe('changed by hand')
  expect(world.saved[ID]!.mods).toHaveLength(1)
  expect(world.saved[ID]!.mods[0]).not.toHaveProperty('before')
  expect(await readdir(join(root, 'app', (await readdir(join(root, 'app'))).find((one) => one !== 'unpacking')!, 'mods'))).toHaveLength(1)
})

it('holds back mods from Nexus Mods for a game with an anti-cheat too', async () => {
  const { root, mods, text } = await setUp({ 'EasyAntiCheat/EasyAntiCheat_EOS_Setup.exe': 'x' })
  expect(await mods.refusal(ID)).toMatch(/Anti-Cheat/)
  expect(await mods.pickFile(ID, await archive(root, { 'data/a.txt': 'mod' }), FROM)).toMatchObject({ ok: false, error: expect.stringContaining('Anti-Cheat') })
  expect(await text('data/a.txt')).toBe('game a')
})

it('asks the questions of an installer, and adds only the files for the answers', async () => {
  const { pick, mods, text, world } = await setUp()
  const option = (name: string) => `<plugin name="${name}"><description/><image path="fomod\\${name}.png"/><files><folder source="${name}" destination="data"/><file source="${name}\\a.txt" destination="data\\copy.txt"/></files><typeDescriptor><type name="Optional"/></typeDescriptor></plugin>`
  const picked = await pick({ 'M/fomod/ModuleConfig.xml': `<config><moduleName>M</moduleName><installSteps><installStep name="S"><optionalFileGroups><group name="G" type="SelectExactlyOne"><plugins>${option('Blue')}${option('Red')}</plugins></group></optionalFileGroups></installStep></installSteps></config>`, 'M/fomod/script.cs': 'evil', 'M/fomod/Red.png': '\x89PNG\r\n', 'M/Blue/a.txt': 'blue', 'M/Red/a.txt': 'red' })
  expect(picked).toMatchObject({ fomod: { setup: { name: 'M' } }, script: true })
  expect(picked.installer).toBeUndefined()
  expect(await mods.picture(picked.token, 'Red\\a.txt')).toBeUndefined()
  expect(await mods.picture('0'.repeat(12), 'fomod\\Red.png')).toBeUndefined()
  await mods.answer(picked.token, [[[0]]])
  const answer = await mods.answer(picked.token, [[[1]]])
  if (!answer.ok) throw new Error(answer.error)
  expect(answer.picked!.plan.files.map(({ path }) => path).sort()).toEqual(['data\\a.txt', 'data\\copy.txt'])
  expect(await mods.add(picked.token, answer.picked!.plan.place, false, 'M', true)).toMatchObject({ ok: true })
  expect([await text('data/a.txt'), await text('data/copy.txt'), await text('fomod/script.cs')]).toEqual(['red', 'red', undefined])
  expect(world.saved[ID]!.mods[0]!.md5).toMatch(/^[0-9a-f]{32}$/)
})
