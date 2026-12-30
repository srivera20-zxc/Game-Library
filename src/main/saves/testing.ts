import { readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import type { Game } from '../../shared/types'
import { makeFiles } from '../providers/testing'
import { emptySaves, parseSaves } from './record'
import { Saves, type SavesOptions } from './saves'

export const ID = 'gog:1'
export const SAVES = 'home/AppData/LocalLow/Maker/Boat Game'

/** Everything is in temporary folders, also what stands for the user's own folders and the Recycle Bin. */
export async function setUp(content: Record<string, string> = { [`${SAVES}/one.sav`]: 'one' }, more: Partial<SavesOptions> = {}) {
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
export const everything = async (folder: string) => Object.fromEntries(await Promise.all((await readdir(folder, { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map(async (one) => [join(one.parentPath, one.name), await readFile(join(one.parentPath, one.name), 'utf8')] as const)))
/** One round as the app makes it by itself. */
export const sweep = async (saves: Saves) => {
  await saves.check()
  // A busy PC needs longer than the usual second.
  await vi.waitFor(() => expect(saves['sweeping']).toBeUndefined(), 15_000)
}
