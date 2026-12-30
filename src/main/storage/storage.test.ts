import { mkdir, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { Game } from '../../shared/types'
import { makeFiles } from '../providers/testing'
import { openMover } from './move'
import { createRecycleBin } from './recycle'
import { parseSavedMeasures, Storage, type SavedMeasures, type StorageOptions } from './storage'

const HOUR = 3_600_000
const GB = 1024 ** 3
const game = (id: string, installPath: string, more: Partial<Game> = {}): Game => ({ id, store: 'gog', storeGameId: id.split(':')[1]!, title: `Title ${id}`, access: 'owned', installed: true, installPath, ...more })

/** Everything is in temporary folders. The bin is one of them, and nothing reaches the real one. */
async function setUp(files: Record<string, string>, games: (root: string) => Game[] = () => [], more: Partial<StorageOptions> = {}) {
  // Windows can name the temporary folder in a short way, which counts as a link.
  const root = await realpath(await makeFiles({ 'bin/keep': '', ...files }))
  const bin = join(root, 'bin')
  await mkdir(join(root, 'steamapps'), { recursive: true })
  await writeFile(join(root, 'steamapps/libraryfolders.vdf'), `"libraryfolders" { "0" { "path" "${root.replaceAll('\\', '\\\\')}" "apps" { } } }`)
  const world = { games: games(root), open: false, binned: [] as string[], saved: {} as SavedMeasures, slept: [] as number[], now: Date.now() + 2 * HOUR }
  const storage = new Storage({
    games: () => world.games,
    folders: () => [],
    gameOpen: async () => world.open,
    steamRoot: async () => root,
    bin: { room: async () => 50 * GB, put: async (path) => { world.binned.push(path); await rename(path, join(bin, String(world.binned.length))) } },
    cache: { load: async () => world.saved, save: async (sizes) => void (world.saved = structuredClone(sizes)) },
    openFolder: async () => {},
    onChange: () => {},
    now: () => world.now,
    sleep: async (ms) => { world.slept.push(ms); await new Promise((resolve) => setImmediate(resolve)) },
    space: async () => ({ total: 1000 * GB, free: 100 * GB }),
    ...more
  })
  const settled = () => vi.waitFor(() => { expect(storage.state?.measuring).toBeUndefined(); expect(storage.state?.leftovers?.items.every(({ bytes, unreadable }) => bytes !== undefined || unreadable) ?? true).toBe(true) })
  const look = async () => { await storage.check(); await storage.findLeftovers(); await settled(); return storage.state!.leftovers! }
  return { root, storage, world, settled, look, steam: join(root, 'steamapps') }
}
const OLD = { 'steamapps/common/Old Game/a': '12345', 'steamapps/shadercache/30/a': '123' }

it('takes the size of the store, and measures only games without one', async () => {
  const { storage, settled, world } = await setUp({ 'A/x': '1234', 'B/x': '12' }, (root) => [game('gog:1', join(root, 'A')), game('gog:2', join(root, 'B'), { sizeBytes: 900 }), game('gog:3', join(root, 'Gone')), game('gog:4', '\\\\server\\x'), game('gog:5', join(root, 'A'), { installed: false })])
  await storage.check()
  await settled()
  const letter = expect.stringMatching(/^[A-Z]$/)
  expect(storage.state!.games).toEqual({ 'gog:1': { letter, bytes: 4 }, 'gog:2': { letter, bytes: 900 }, 'gog:3': { letter, why: 'missing' }, 'gog:4': { why: 'missing' } })
  expect(storage.state!.drives).toEqual([{ letter, total: 1000 * GB, free: 100 * GB }])
  expect(Object.values(world.saved)).toMatchObject([{ bytes: 4 }])
  expect(parseSavedMeasures(world.saved)).toEqual(world.saved)
})

it('measures again after a week, and keeps the old size until then', async () => {
  const { storage, settled, world, root } = await setUp({ 'A/in/x': '1234' }, (root) => [game('gog:1', join(root, 'A'))])
  await storage.check()
  await settled()
  await writeFile(join(root, 'A/in/y'), '1')
  const size = async () => { await storage.check(); await settled(); return storage.state!.games['gog:1']!.bytes }
  expect(await size()).toBe(4)
  world.now += 8 * 24 * HOUR
  expect(await size()).toBe(5)
})

it('counts a folder once when two games share it, and does not measure a folder of many things', async () => {
  const { storage, settled } = await setUp({ 'A/x': '1234', 'A/dlc/x': '1', 'Downloads/x': '1' }, (root) => [game('gog:2', join(root, 'A/dlc')), game('gog:1', join(root, 'A')), game('other:3', join(root, 'Downloads'))])
  await storage.check()
  await settled()
  expect(storage.state!.games).toMatchObject({ 'gog:1': { bytes: 5 }, 'gog:2': { bytes: 1, shared: true }, 'other:3': { why: 'mixed' } })
  expect(storage.state!.games['gog:1']).not.toHaveProperty('shared')
})

it('follows a link to the drive where a game really is', async () => {
  const { storage, settled, root, world } = await setUp({ 'Real/x': '1234' })
  await symlink(join(root, 'Real'), join(root, 'Linked'), 'junction')
  world.games = [game('gog:1', join(root, 'Linked'))]
  await storage.check()
  await settled()
  expect(storage.state!.games['gog:1']).toMatchObject({ bytes: 4 })
  expect(Object.keys(world.saved)[0]).toContain('real')
})

it('lives with a drive that vanishes', async () => {
  const { storage } = await setUp({}, () => [game('gog:1', 'Q:\\Games\\A', { sizeBytes: 5 })], { space: async (letter) => { if (letter === 'Q') throw new Error('gone'); return { total: 10, free: 5 } } })
  await storage.check()
  expect(storage.state!.drives).toContainEqual({ letter: 'Q' })
  expect(storage.state!.games['gog:1']).toEqual({ letter: 'Q', bytes: 5 })
})

it('waits while a game is open, and stops when told', async () => {
  const { storage, settled, world } = await setUp({ 'A/x': '1234' }, (root) => [game('gog:1', join(root, 'A'))])
  world.open = true
  await storage.check()
  await vi.waitFor(() => expect(storage.state!.measuring).toEqual({ name: 'Title gog:1', left: 1, waiting: true }))
  expect(storage.state!.games['gog:1']!.why).toBe('waiting')
  await storage.measure(false)
  await vi.waitFor(() => expect(storage.state).toMatchObject({ stopped: 1 }))
  expect(storage.state).not.toHaveProperty('measuring')
  world.open = false
  await storage.measure(true)
  await settled()
  expect(storage.state!.games['gog:1']!.bytes).toBe(4)
  expect(storage.state).not.toHaveProperty('stopped')
})

it('moves what was chosen to the Recycle Bin, and nothing else', async () => {
  const { storage, look, world, steam } = await setUp(OLD, () => [game('steam:30', '', { title: 'Night Train', installed: false, installPath: undefined })])
  const { items } = await look()
  expect(items.map(({ kind, name, bytes }) => [kind, name, bytes])).toEqual([['folder', 'Old Game', 5], ['shaders', 'Night Train', 3]])
  expect(await storage.removeLeftovers([items[0]!.id])).toEqual({ ok: true, note: expect.stringContaining('1 item is in the Recycle Bin') })
  expect(world.binned).toEqual([join(steam, 'common/Old Game')])
  expect(storage.state!.leftovers!.items.map(({ name }) => name)).toEqual(['Night Train'])
  // The same id again.
  expect(await storage.removeLeftovers([items[0]!.id])).toMatchObject({ ok: false })
  expect(world.binned).toHaveLength(1)
})

it.each<[string, (world: Awaited<ReturnType<typeof setUp>>) => Promise<unknown>]>([
  ['Steam uses it again', ({ steam }) => writeFile(join(steam, 'appmanifest_9.acf'), '"AppState" { "appid" "9" "installdir" "old game" }')],
  ['a manifest is damaged', ({ steam }) => writeFile(join(steam, 'appmanifest_9.acf'), '"AppState" {')],
  ['there is more in it', ({ steam }) => writeFile(join(steam, 'common/Old Game/b'), 'x')],
  ['it is a link now', async ({ steam, root }) => { await rename(join(steam, 'common/Old Game'), join(root, 'Moved')); await symlink(join(root, 'Moved'), join(steam, 'common/Old Game'), 'junction') }],
  ['the folder around it is a link now', async ({ steam, root }) => { await rename(join(steam, 'common'), join(root, 'Moved')); await symlink(join(root, 'Moved'), join(steam, 'common'), 'junction') }],
  ['it is gone', ({ steam }) => rm(join(steam, 'common/Old Game'), { recursive: true })],
  ['a game in the app is in it', async ({ steam, world }) => void (world.games = [game('other:1', join(steam, 'common/Old Game'), { store: 'other' })])],
  ['a game is open', async ({ world }) => void (world.open = true)]
])('removes nothing when %s', async (_, happens) => {
  const all = await setUp(OLD)
  const { items } = await all.look()
  await happens(all)
  const result = await all.storage.removeLeftovers([items.find(({ kind }) => kind === 'folder')!.id])
  expect(result).toEqual({ ok: false, error: expect.stringContaining('Nothing was removed.') })
  expect(all.world.binned).toEqual([])
  all.world.open = false
})

it('stops at the first that Windows does not take, and says what went before', async () => {
  const { storage, look, steam } = await setUp(OLD, undefined, { bin: { room: async () => GB, put: async (path) => { if (path.includes('shadercache')) throw new Error('no'); await rm(path, { recursive: true }) } } })
  const { items } = await look()
  const error = expect.stringMatching(/could not put Steam game 30 in the Recycle Bin.*1 item went/)
  expect(await storage.removeLeftovers(items.map(({ id }) => id))).toEqual({ ok: false, error })
  expect(await readdir(join(steam, 'shadercache'))).toEqual(['30'])
})

it('says so when Windows left something behind', async () => {
  const { storage, look } = await setUp(OLD, undefined, { bin: { room: async () => GB, put: async () => {} } })
  expect(await storage.removeLeftovers([(await look()).items[0]!.id])).toMatchObject({ ok: false, error: expect.stringContaining('could not move all') })
})

it('does not ask for more than the bin holds, because Windows would delete it for good', async () => {
  for (const room of [0, 6]) {
    const put = vi.fn()
    const { storage, look } = await setUp(OLD, undefined, { bin: { room: async () => room, put } })
    const { items } = await look()
    // Each fits, but not both.
    expect(await storage.removeLeftovers(items.map(({ id }) => id))).toMatchObject({ ok: false, error: expect.stringContaining('Nothing was removed.') })
    expect(put).not.toHaveBeenCalled()
  }
})

it('leaves out what is empty or was changed a moment ago', async () => {
  const { look, world, root } = await setUp(OLD)
  await mkdir(join(root, 'steamapps/common/Empty'))
  world.now = Date.now()
  const { items, problems } = await look()
  expect(items).toEqual([])
  expect(problems.sort()).toEqual([expect.stringContaining('Old Game changed in the last hour'), expect.stringContaining('Steam game 30 changed')])
})

it('reads how much the Recycle Bin holds', async () => {
  const guid = '{0a1b2c3d-0000-1111-2222-333344445555}'
  const room = (values: Record<string, string>, volume = `    \\\\?\\Volume${guid}\\\r\n`) => {
    const run = async (file: string, args: string[]) => {
      if (file === 'mountvol.exe') return volume
      const value = values[args[3]!]
      if (value === undefined || (args[3] !== 'NoRecycleFiles' && !args[1]!.endsWith(guid))) throw Object.assign(new Error(), { code: 1 })
      return `\r\n${args[1]}\r\n    ${args[3]}    REG_DWORD    ${value}\r\n`
    }
    return createRecycleBin(run, async () => {}).room('D')
  }
  expect(await room({ MaxCapacity: '0x400', NukeOnDelete: '0x0' })).toBe(GB)
  expect(await room({ MaxCapacity: '0x400', NukeOnDelete: '0x1' })).toBe(0)
  expect(await room({ MaxCapacity: '0x400', NoRecycleFiles: '0x1' })).toBe(0)
  expect(await room({})).toBeUndefined()
  expect(await room({ MaxCapacity: '0x400' }, 'The parameter is incorrect.')).toBeUndefined()
})

it('opens the place in each store where games move', async () => {
  const opened: unknown[] = []
  const system = { openUri: async (uri: string) => void opened.push(uri), startXboxApp: async (id: string) => void opened.push(id), runProgram: async (path: string, args: string | string[]) => void opened.push([path, args]) }
  const provider = (installed: boolean) => ({ isLauncherInstalled: async () => installed, launcherPath: async () => (installed ? 'C:\\Galaxy\\g.exe' : undefined) }) as never
  for (const store of ['steam', 'epic', 'xbox', 'gog'] as const) expect(await openMover(store, provider(true), system)).toEqual({ ok: true })
  expect(opened).toEqual(['steam://open/settings/storage', 'com.epicgames.launcher://store/library', expect.stringContaining('!Microsoft.Xbox.App'), ['C:\\Galaxy\\g.exe', []]])
  expect(await openMover('gog', provider(false), system)).toMatchObject({ ok: false })
  expect(await openMover('steam', provider(false), system)).toMatchObject({ ok: false })
})

it('says when mods of this app are in a leftover folder', async () => {
  const { look } = await setUp(OLD, undefined, { modsIn: (folder) => (folder.endsWith('Old Game') ? 2 : 0) })
  expect((await look()).items.map(({ kind, mods }) => [kind, mods])).toEqual(expect.arrayContaining([['folder', 2], ['shaders', undefined]]))
})
