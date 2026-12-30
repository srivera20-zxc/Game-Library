import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, realpath, rename, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { standingOf } from '../../shared/saves'
import type { Game } from '../../shared/types'
import * as files from '../mods/files'
import { makeZip } from '../mods/test-zip'
import { makeFiles } from '../providers/testing'
import { emptySaves, parseSaves, type SavedSaves } from './record'
import { Saves, type SavesOptions } from './saves'

const ID = 'gog:1'
const SAVES = 'home/AppData/LocalLow/Maker/Boat Game'

/** Everything is in temporary folders, also what stands for the user's own folders and the Recycle Bin. */
async function setUp(content: Record<string, string> = { [`${SAVES}/one.sav`]: 'one' }, more: Partial<SavesOptions> = {}) {
  const root = await realpath(await makeFiles({ 'bin/x': '', 'home/Documents/x.txt': '', 'home/AppData/Local/x': '', 'home/AppData/Roaming/x': '', 'home/AppData/LocalLow/x': '', 'Games/Boat Game/Boat.exe': 'program', ...content }))
  const home = join(root, 'home')
  const world = {
    games: [{ id: ID, store: 'gog', storeGameId: '1', title: 'Boat Game', access: 'owned', installed: true, installPath: join(root, 'Games/Boat Game') }] as Game[],
    saved: emptySaves(), open: false, runs: false, folder: undefined as string | undefined, file: undefined as string | undefined, backup: undefined as string | undefined, room: undefined as number | undefined, binned: 0, now: Date.now()
  }
  const options: SavesOptions = {
    games: () => world.games,
    isAside: () => false,
    homes: async () => ({ Documents: join(home, 'Documents'), LocalLow: join(home, 'AppData/LocalLow'), LocalAppData: join(home, 'AppData/Local'), AppData: join(home, 'AppData/Roaming'), UserProfile: home }),
    steamRoot: async () => join(root, 'Steam'),
    ubisoftRoot: async () => undefined,
    run: async () => { throw new Error('no registry here') },
    folder: join(root, 'app'),
    usual: join(home, 'Game Library Saves'),
    roots: [],
    closed: [join(root, 'Windows'), join(root, 'app')],
    file: {
      load: async () => structuredClone(world.saved),
      // As the real file does it, only what the reader accepts counts.
      save: async (saves) => {
        // Tests use a limit that nobody can choose.
        const read = parseSaves(JSON.parse(JSON.stringify({ ...saves, limitGb: Math.ceil(saves.limitGb) })))
        if (!read) throw new Error('would not be read again')
        world.saved = read
      }
    },
    gameOpen: async () => world.open,
    runsFrom: async () => world.runs,
    bin: { room: async () => world.room, put: async (path) => rename(path, join(root, 'bin', String(++world.binned))) },
    chooseFolder: async () => world.folder,
    chooseFile: async () => world.file,
    chooseBackup: async () => world.backup,
    openFolder: async () => {},
    showFile: () => {},
    onChange: () => {},
    now: () => (world.now += 1000),
    sleep: async () => {},
    ...more
  }
  const open = () => Saves.open(options)
  const saves = await open()
  await saves.check(ID)
  const text = (path: string) => readFile(join(root, SAVES, path), 'utf8').catch(() => undefined)
  const write = (path: string, words: string) => writeFile(join(root, SAVES, path), words)
  /** Backs up and gives the id of the backup. */
  const backUp = async (note?: string) => {
    expect(await saves.backUpNow([ID], note)).toMatchObject({ ok: true })
    return saves.state.backups[0]!.id
  }
  const restore = async (id: string, extras: 'keep' | 'remove' = 'keep') => {
    const planned = await saves.planRestore(id)
    if (!planned.ok) return planned
    return saves.restore(planned.plan!.token, extras)
  }
  const fileOf = async (id: string) => {
    const all = await readdir(options.usual, { recursive: true })
    return join(options.usual, all.find((name) => name.includes(id))!)
  }
  const game = () => saves.state.games.find(({ id }) => id === ID)!
  return { root, home, world, options, saves, open, text, write, backUp, restore, fileOf, game }
}
const everything = async (folder: string) => Object.fromEntries(await Promise.all((await readdir(folder, { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map(async (one) => [join(one.parentPath, one.name), await readFile(join(one.parentPath, one.name), 'utf8')] as const)))
/** One round as the app makes it by itself. */
const sweep = async (saves: Saves) => {
  await saves.check()
  await vi.waitFor(() => expect(saves['sweeping']).toBeUndefined())
}

it('copies saves, and puts them back exactly as they were', async () => {
  const { saves, text, write, backUp, restore, root, game, options } = await setUp({ [`${SAVES}/one.sav`]: 'one', [`${SAVES}/slots/two.sav`]: 'two' })
  await utimes(join(root, SAVES, 'one.sav'), 1_600_000_000, 1_600_000_000)
  const before = await everything(join(root, SAVES))
  const id = await backUp('before the boss')
  expect(saves.state.backups).toMatchObject([{ id, gameId: ID, title: 'Boat Game', kind: 'hand', note: 'before the boss', files: 2 }])
  expect(game().changed).toBeUndefined()
  expect(await everything(join(root, SAVES))).toEqual(before)

  await write('one.sav', 'worse')
  await rm(join(root, SAVES, 'slots'), { recursive: true })
  await write('three.sav', 'three')
  const planned = await saves.planRestore(id)
  expect(planned).toMatchObject({ ok: true, plan: { count: { new: 1, replace: 1, same: 0, extra: 1 }, places: [{ state: 'ready' }], files: [{ path: 'three.sav', state: 'extra' }, { path: 'one.sav', state: 'replace' }, { path: 'slots\\two.sav', state: 'new' }] } })
  expect(await text('one.sav')).toBe('worse')

  expect(await restore(id)).toMatchObject({ ok: true })
  expect(await text('one.sav')).toBe('one')
  expect(await text('slots/two.sav')).toBe('two')
  expect(await text('three.sav')).toBe('three')
  expect((await stat(join(root, SAVES, 'one.sav'))).mtimeMs).toBe(1_600_000_000_000)

  // What was there right before is a backup of its own, and can come back too.
  const safety = saves.state.backups.find(({ kind }) => kind === 'before')!
  expect(await restore(safety.id, 'remove')).toMatchObject({ ok: true })
  expect(await text('one.sav')).toBe('worse')
  expect(await text('slots/two.sav')).toBeUndefined()
  expect(existsSync(join(root, SAVES, 'slots'))).toBe(true)
  expect(await readdir(join(options.folder, 'restoring'))).toEqual([])
})

it('leaves everything as it was when any step of a restore fails, or the app ends there', async () => {
  const { saves, backUp, write, root, world, open } = await setUp({ [`${SAVES}/a.sav`]: 'a', [`${SAVES}/b.sav`]: 'b', [`${SAVES}/deep/c.sav`]: 'c' })
  const id = await backUp()
  await write('a.sav', 'new a')
  await write('b.sav', 'new b')
  await rm(join(root, SAVES, 'deep'), { recursive: true })
  await write('later.sav', 'later')
  const before = await everything(join(root, SAVES))
  const real = files.apply
  for (let failAt = 1; failAt <= 4; failAt++) {
    let [calls, isDead] = [0, false]
    for (const dies of [false, true]) {
      calls = 0
      isDead = false
      const spy = vi.spyOn(files, 'apply').mockImplementation(async (...args) => {
        if (isDead) throw new Error('the PC is off')
        if (++calls === failAt) {
          isDead = dies
          throw new Error('cut')
        }
        return real(...args)
      })
      const planned = await saves.planRestore(id)
      if (!planned.ok) throw new Error(planned.error)
      expect(await saves.restore(planned.plan!.token, 'remove')).toMatchObject({ ok: false })
      spy.mockRestore()
      if (dies) {
        expect(world.saved.work).toBeDefined()
        expect(saves.state.stuck).toMatchObject({ gameId: ID })
        // The next start undoes it, and the game cannot open in between.
        const again = await open()
        await again.start()
        await again.close()
        expect(world.saved.work).toBeUndefined()
        expect(await saves.beforePlay(ID)).toMatchObject({ ok: true })
        saves['launchedAt'] = -Infinity
      }
      expect(await everything(join(root, SAVES))).toEqual(before)
      expect(existsSync(join(root, SAVES, 'deep'))).toBe(false)
    }
  }
  expect(await saves.change({ do: 'finish' })).toMatchObject({ ok: true })
})

it('does not let a game open over half of a restore', async () => {
  const { saves, backUp, write, world } = await setUp({ [`${SAVES}/a.sav`]: 'a', [`${SAVES}/b.sav`]: 'b' })
  const id = await backUp()
  await write('a.sav', 'x')
  await write('b.sav', 'y')
  const real = files.apply
  let calls = 0
  const spy = vi.spyOn(files, 'apply').mockImplementation(async (...args) => { if (++calls > 1) throw new Error('off'); return real(...args) })
  const planned = await saves.planRestore(id)
  await saves.restore(planned.ok ? planned.plan!.token : '', 'keep')
  expect(await saves.beforePlay(ID)).toMatchObject({ ok: false, error: expect.stringContaining('cut short') })
  spy.mockRestore()
  expect(await saves.change({ do: 'giveUp' })).toMatchObject({ ok: true })
  expect(world.binned).toBe(1)
  expect(await saves.beforePlay(ID)).toEqual({ ok: true })
})

it('changes nothing while a game or a program in its folder is open', async () => {
  const { saves, backUp, write, restore, world, text } = await setUp()
  const id = await backUp()
  await write('one.sav', 'later')
  world.runs = true
  expect(await restore(id)).toMatchObject({ ok: false, error: expect.stringContaining('program') })
  world.runs = false
  world.open = true
  expect(await restore(id)).toMatchObject({ ok: false, error: 'A game is open. Close it first.' })
  expect(await saves.backUpNow([ID])).toMatchObject({ ok: false, error: 'A game is open. Close it first.' })
  expect(await text('one.sav')).toBe('later')
  expect(saves.state.backups).toHaveLength(1)
})

it('restores only what the user has seen', async () => {
  const { saves, backUp, write, text } = await setUp()
  const id = await backUp()
  await write('one.sav', 'later')
  const planned = await saves.planRestore(id)
  await write('one.sav', 'even later')
  expect(await saves.restore(planned.ok ? planned.plan!.token : '', 'keep')).toMatchObject({ ok: false, error: expect.stringContaining('changed since you looked') })
  expect(await saves.restore('000000000000', 'keep')).toMatchObject({ ok: false })
  expect(await text('one.sav')).toBe('even later')
})

it('does not follow links out of the place of the saves', async () => {
  const { saves, backUp, restore, root } = await setUp({ [`${SAVES}/slots/one.sav`]: 'one', [`${SAVES}/two.sav`]: 'two', 'elsewhere/one.sav': 'mine' })
  const id = await backUp()
  await rm(join(root, SAVES, 'slots'), { recursive: true })
  await symlink(join(root, 'elsewhere'), join(root, SAVES, 'slots'), 'junction')
  expect(await restore(id)).toMatchObject({ ok: false, error: expect.stringContaining('link') })
  expect(await readFile(join(root, 'elsewhere/one.sav'), 'utf8')).toBe('mine')
  // A backup does not go through it either.
  await saves.backUpNow([ID])
  const inside = await saves.inside(saves.state.backups[0]!.id)
  expect(inside.ok && inside.inside.files.map(({ path }) => path)).toEqual(['two.sav'])
})

it('never copies sign-ins, rubbish and programs', async () => {
  const { saves, backUp } = await setUp(Object.fromEntries(['good.sav', 'Profile1.json', 'token.json', 'auth_token.dat', 'x.ssf', 'loginusers.vdf', 'config.vdf', 'Cookies', 'Login Data', 'mod.dll', 'run.exe', 'player.log', 'crash.dmp', 'a.tmp', 'Cache/a.bin', 'Local Storage/leveldb/1.ldb', 'ShaderCache/a', 'Crashes/x.sav', 'logs/x.txt'].map((name) => [`${SAVES}/${name}`, 'x'])))
  const inside = await saves.inside(await backUp())
  expect(inside.ok && inside.inside.files.map(({ path }) => path).sort()).toEqual(['Profile1.json', 'good.sav'])
  expect(inside.ok && inside.inside.left).toBeGreaterThan(10)
})

it('backs up by itself what changed, once, and only after the game', async () => {
  const { saves, write, root, game } = await setUp()
  await sweep(saves)
  expect(saves.state.backups).toMatchObject([{ kind: 'auto', files: 1 }])
  await sweep(saves)
  expect(saves.state.backups).toHaveLength(1)

  saves.follow([ID], true)
  await write('one.sav', 'played')
  saves.follow([], false)
  await sweep(saves)
  expect(saves.state.backups).toHaveLength(2)
  // Written again with the same content.
  await write('one.sav', 'played')
  await utimes(join(root, SAVES, 'one.sav'), 1, 1)
  saves.follow([ID], true)
  saves.follow([], false)
  await sweep(saves)
  expect(saves.state.backups).toHaveLength(2)
  expect(game().changed).toBeUndefined()

  await saves.change({ do: 'game', id: ID, on: false })
  await write('one.sav', 'off')
  saves.follow([ID], true)
  saves.follow([], false)
  await sweep(saves)
  expect(saves.state.backups).toHaveLength(2)
  expect(game()).toMatchObject({ on: false, changed: true })
})

it('does not let a program that writes all the time push out older backups', async () => {
  const { saves, write } = await setUp()
  await sweep(saves)
  await write('one.sav', 'nobody played')
  await sweep(saves)
  expect(saves.state.backups).toHaveLength(1)
})

it('keeps the newest ones, all pinned ones and the last one of a game', async () => {
  const { saves, write, backUp, options } = await setUp()
  const ids: string[] = []
  for (let i = 0; i < 6; i++) {
    await write('one.sav', `state ${i}`)
    ids.push(await backUp())
    if (i === 0) await saves.change({ do: 'pin', backup: ids[0]!, on: true })
  }
  await saves.change({ do: 'keep', to: 3 })
  expect(saves.state.backups.map(({ id }) => id)).toEqual([ids[5], ids[4], ids[3], ids[0]])
  expect((await readdir(options.usual, { recursive: true })).filter((name) => name.endsWith('.zip'))).toHaveLength(4)
  // The pin is in the name of the file, so another copy of the app knows it too.
  const other = await Saves.open({ ...options, file: { load: async () => emptySaves(), save: async () => {} } })
  await other.check(ID)
  expect(other.state.backups.map(({ id, pinned }) => [id, pinned === true])).toEqual([[ids[5], false], [ids[4], false], [ids[3], false], [ids[0], true]])

  // The limit of all games together takes the rest, and still not the pinned and the newest one.
  saves['saved'] = { ...saves['saved'], limitGb: 0.000001 }
  await saves['prune']()
  expect(saves.state.backups.map(({ id }) => id)).toEqual([ids[5], ids[0]])
  expect(saves.state.over).toBe(true)
})

it('deletes only its own files, and by hand only into the Recycle Bin', async () => {
  const { saves, write, backUp, options, world, fileOf } = await setUp()
  const first = await backUp()
  const folder = join(await fileOf(first), '..')
  await writeFile(join(folder, 'my notes.txt'), 'mine')
  await writeFile(join(folder, '2020-01-01 10.00.00 by hand aaaaaaaaaaaa.zip'), 'not a backup')
  await write('one.sav', '2')
  await saves.check(ID)
  expect(saves.state.backups.find(({ id }) => id === 'aaaaaaaaaaaa')).toMatchObject({ damaged: expect.any(String) })
  saves['saved'] = { ...saves['saved'], keep: 3, limitGb: 0.000001 }
  await backUp()
  expect((await readdir(folder)).sort()).toHaveLength(3)
  expect(await readdir(folder)).toContain('my notes.txt')

  world.room = 1
  expect(await saves.remove(['aaaaaaaaaaaa'])).toMatchObject({ ok: false, error: expect.stringContaining('Recycle Bin') })
  world.room = undefined
  expect(await saves.remove(['aaaaaaaaaaaa'])).toMatchObject({ ok: true })
  expect(world.binned).toBe(1)
  expect(await readdir(folder)).toContain('my notes.txt')
  expect(existsSync(options.usual)).toBe(true)
})

it('finds backups again on another PC, and lets the user say where unknown saves go', async () => {
  const { backUp, fileOf } = await setUp()
  const id = await backUp()
  const file = await fileOf(id)
  const there = await setUp({ 'home/Documents/y': '' })
  there.world.backup = file
  expect(await there.saves.addFile()).toMatchObject({ ok: true })
  expect(there.saves.state.backups).toMatchObject([{ id, gameId: ID, title: 'Boat Game', pinned: true, files: 1 }])
  expect(await there.saves.addFile()).toMatchObject({ ok: true, note: expect.stringContaining('already') })

  const planned = await there.saves.planRestore(id)
  if (!planned.ok) throw new Error(planned.error)
  expect(planned.plan!.places).toMatchObject([{ state: 'ask', was: '%LocalLow%\\Maker\\Boat Game' }])
  expect(await there.saves.restore(planned.plan!.token, 'keep')).toMatchObject({ ok: true, note: expect.stringContaining('Nothing') })
  const again = await there.saves.planRestore(id)
  const token = again.ok ? again.plan!.token : ''
  for (const bad of [there.home, join(there.home, 'Documents'), there.options.usual]) {
    there.world.folder = bad
    expect(await there.saves.pickRestorePlace(token, 0)).toMatchObject({ ok: false })
  }
  there.world.folder = join(there.home, 'Documents/Boat')
  await mkdir(there.world.folder)
  const chosen = await there.saves.pickRestorePlace(token, 0)
  expect(chosen).toMatchObject({ ok: true, plan: { places: [{ state: 'ready' }], count: { new: 1 } } })
  expect(await there.saves.restore(chosen.ok ? chosen.plan!.token : '', 'keep')).toMatchObject({ ok: true })
  expect(await readFile(join(there.world.folder, 'one.sav'), 'utf8')).toBe('one')
})

it('says that a damaged or cut backup cannot be used, and keeps it out of the way', async () => {
  const { saves, backUp, write, fileOf, restore, text } = await setUp({ [`${SAVES}/one.sav`]: 'one'.repeat(4000) })
  const id = await backUp()
  const path = await fileOf(id)
  await copyFile(path, `${path}.keep`)
  await write('one.sav', 'later')
  // A changed byte in the content does not show in the list, so the restore has to find it.
  const bytes = await readFile(path)
  bytes[50] = bytes[50]! ^ 0xff
  const { mtime } = await stat(path)
  await writeFile(path, bytes)
  await utimes(path, mtime, mtime)
  expect(await restore(id)).toMatchObject({ ok: false, error: expect.stringContaining('damaged') })
  expect(await text('one.sav')).toBe('later')
  await truncate(path, 200)
  await saves.check(ID)
  expect(saves.state.backups).toMatchObject([{ id, damaged: 'This backup is damaged or not complete.' }])
  expect(standingOf(saves.state.games[0]!, 0)).toBe('never')
})

it('asks for a file that is only in the cloud without opening it for the list', async () => {
  const { saves, backUp, fileOf, options } = await setUp()
  const id = await backUp()
  const path = await fileOf(id)
  // A file of this size without any content on the disk is how such a file looks.
  const { execFileSync } = await import('node:child_process')
  await writeFile(path, '')
  execFileSync('fsutil', ['sparse', 'setflag', path])
  await truncate(path, 1_000_000)
  const other = await Saves.open({ ...options, file: { load: async () => emptySaves(), save: async () => {} } })
  await other.check(ID)
  expect(other.state.backups).toMatchObject([{ id, title: 'Boat Game', gameId: ID, kind: 'hand', online: true }])
  expect(other.state.backups[0]!.files).toBeUndefined()
  // What comes is not a backup, and only now does the app know that.
  expect(await other.planRestore(id)).toMatchObject({ ok: false, error: expect.stringContaining('damaged') })
  expect(saves.state.backups).toHaveLength(1)
})

it('takes a new folder, says where the old backups are and copies them', async () => {
  const { saves, backUp, world, root, game } = await setUp({ [`${SAVES}/one.sav`]: 'one', 'Cloud/OneDrive/other.txt': '' })
  const id = await backUp()
  world.folder = join(root, 'Games/Boat Game')
  expect(await saves.pickFolder()).toMatchObject({ ok: false, error: expect.stringContaining('game') })
  world.folder = join(root, SAVES)
  expect(await saves.pickFolder()).toMatchObject({ ok: false })
  world.folder = join(root, 'Cloud/OneDrive')
  expect(await saves.pickFolder()).toMatchObject({ ok: true })
  expect(saves.state).toMatchObject({ folder: { path: join(root, 'Cloud/OneDrive/Game Library Saves'), usual: false, standing: 'ready', cloud: 'OneDrive' }, old: { backups: 1 } })
  expect(await saves.change({ do: 'copyOld' })).toMatchObject({ ok: true })
  expect(saves.state.old).toBeUndefined()
  expect(saves.state.backups.map((one) => one.id)).toContain(id)
  expect(game().failed).toBeUndefined()

  // A drive that is not there now is no reason to start in another place.
  await vi.waitFor(() => expect(saves['sweeping']).toBeUndefined())
  await rename(join(root, 'Cloud'), join(root, 'Away'))
  expect(await saves.backUpNow([ID])).toMatchObject({ ok: false, error: expect.stringContaining('not there') })
  expect(existsSync(join(root, 'Cloud'))).toBe(false)
})

it('lets the user add, name and leave out places', async () => {
  const { saves, world, root, home, game } = await setUp({ [`${SAVES}/one.sav`]: 'one', 'home/Documents/Odd/slot.dat': 'x', 'home/AppData/Local/Google/Chrome/x': '' })
  for (const bad of [home, join(home, 'Documents'), join(home, 'AppData/Local/Google/Chrome'), join(root, 'app')]) {
    world.folder = bad
    await mkdir(bad, { recursive: true })
    expect(await saves.pickPlace(ID, 'folder')).toMatchObject({ ok: false })
  }
  world.folder = join(home, 'Documents/Odd')
  expect(await saves.pickPlace(ID, 'folder')).toMatchObject({ ok: true, note: expect.stringContaining('1 file') })
  await saves.check(ID)
  const [own, found] = game().places
  expect([own, found]).toMatchObject([{ from: 'own', label: 'Odd', on: true }, { from: 'name', on: true }])
  await saves.change({ do: 'label', id: ID, place: own!.id, label: 'My slots' })
  await saves.change({ do: 'place', id: ID, place: found!.id, on: false })
  await saves.backUpNow([ID])
  const inside = await saves.inside(saves.state.backups[0]!.id)
  expect(inside).toMatchObject({ ok: true, inside: { places: [{ label: 'My slots', was: '%Documents%\\Odd' }], total: 1 } })
  expect(await saves.change({ do: 'dropPlace', id: ID, place: found!.id })).toMatchObject({ ok: false })
  await saves.change({ do: 'dropPlace', id: ID, place: own!.id })
  expect(game().places).toHaveLength(1)
})

it('keeps the shared memory cards of an emulator as one entry', async () => {
  const setup = await setUp({ [`${SAVES}/one.sav`]: 'one', 'emu/cards/card1.ps2': 'card', 'roms/Boat.srm': 'srm', 'roms/Boat.iso': '' })
  const rom = (id: string): Game => ({ id, store: 'emulator', storeGameId: id.slice(6), title: id, access: 'local', installed: true, system: 'PlayStation 2' })
  setup.world.games.push(rom('other:emu-a'), rom('other:emu-b'))
  const saves = await Saves.open({ ...setup.options, emulated: async () => ({
    shared: [{ emulator: 'aaaaaaaaaaaa', name: 'PCSX2', path: join(setup.root, 'emu/cards'), program: join(setup.root, 'emu'), games: ['other:emu-a', 'other:emu-b'] }],
    games: [{ id: 'other:emu-a', folders: [] }, { id: 'other:emu-b', folders: [{ beside: true, path: join(setup.root, 'roms'), names: ['Boat.srm'] }] }]
  }) })
  await sweep(saves)
  expect(saves.state.games.map(({ id, within, shared, places }) => [id, within, shared?.games, places.length])).toEqual([[ID, undefined, undefined, 1], ['other:saves-aaaaaaaaaaaa', undefined, 2, 1], ['other:emu-a', 'other:saves-aaaaaaaaaaaa', undefined, 0], ['other:emu-b', 'other:saves-aaaaaaaaaaaa', undefined, 1]])
  expect(saves.state.backups.map(({ title }) => title).sort()).toEqual(['Boat Game', 'PCSX2 saves', 'other:emu-b'])
  const id = saves.state.backups.find(({ title }) => title === 'PCSX2 saves')!.id
  await writeFile(join(setup.root, 'emu/cards/card1.ps2'), 'changed')
  const planned = await saves.planRestore(id)
  expect(planned).toMatchObject({ ok: true, plan: { shared: true, count: { replace: 1 } } })
  expect(await saves.restore(planned.ok ? planned.plan!.token : '', 'keep')).toMatchObject({ ok: true })
  expect(await readFile(join(setup.root, 'emu/cards/card1.ps2'), 'utf8')).toBe('card')
})

it('reads what an earlier version saved, and refuses what could lead a restore elsewhere', () => {
  const good: SavedSaves = { ...emptySaves(), work: { gameId: ID, title: 'x', vault: 'aaaaaaaaaaaa', roots: ['C:\\a'], programs: [], folders: [], steps: [{ root: 0, path: 'a.sav' }] } }
  expect(parseSaves(JSON.parse(JSON.stringify(good)))).toEqual(good)
  const wrong = (work: object) => parseSaves(JSON.parse(JSON.stringify({ ...good, work: { ...good.work, ...work } })))
  expect(wrong({ vault: '..\\..\\x' })).toBeUndefined()
  expect(wrong({ roots: ['C:\\a\\..\\Windows'] })).toBeUndefined()
  expect(wrong({ steps: [{ root: 1, path: 'a' }] })).toBeUndefined()
  expect(wrong({ steps: [{ root: 0, path: '..\\a' }] })).toBeUndefined()
  expect(parseSaves({ ...emptySaves(), heads: { nonsense: 1 } })).toMatchObject({ heads: {} })
  expect(parseSaves({ ...emptySaves(), keep: 7 })).toBeUndefined()
})

it('takes no other archive for a backup', async () => {
  const { saves, world, root } = await setUp()
  world.backup = join(root, 'x.zip')
  await writeFile(world.backup, makeZip([{ name: 'a.txt', text: 'a' }]))
  expect(await saves.addFile()).toEqual({ ok: false, error: 'This file is not a backup from Game Library.' })
})

it('closes at once while it waits for a game to end', async () => {
  const sleep = vi.fn(() => new Promise<void>(() => {}))
  const { saves, world } = await setUp(undefined, { sleep })
  world.open = true
  await saves.check()
  await vi.waitFor(() => expect(sleep).toHaveBeenCalled())
  await saves.close()
  expect(saves.state.backups).toEqual([])
})
