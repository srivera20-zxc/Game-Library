import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 } from 'node:path'
import { deflateRawSync, crc32 } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmulatorKind } from '../../shared/emulators'
import type { Game } from '../../shared/types'
import type { Process } from '../hdr/helper'
import { RunningGames } from '../running'
import { closeGame } from '../close-game'
import { belongsTo } from '../hdr/game-files'
import { Emulators, type EmulatorsOptions } from './emulators'
import { readEmulatorChange, readEmulatorLink, readPickedChoice } from './input'
import { startProgram, type Command } from './launch'
import { EMPTY, parseEmulators, type SavedEmulators } from './record'
import { scan } from './scan'

let root = ''
beforeEach(async () => void (root = await realpath(await mkdtemp(win32.join(tmpdir(), 'emulators-')))))
afterEach(async () => rm(root, { recursive: true, force: true }))

const put = async (path: string, content: string | Buffer = 'x'): Promise<string> => {
  const full = win32.join(root, path)
  await mkdir(win32.dirname(full), { recursive: true })
  await writeFile(full, content)
  return full
}

/** One file in a .zip. */
function zip(name: string, content: string): Buffer {
  const [data, packed, file] = [Buffer.from(content), deflateRawSync(content), Buffer.from(name)]
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(8, 8)
  local.writeUInt32LE(crc32(data), 14)
  local.writeUInt32LE(packed.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(file.length, 26)
  const listed = Buffer.alloc(46)
  listed.writeUInt32LE(0x02014b50, 0)
  listed.writeUInt16LE(8, 10)
  listed.writeUInt32LE(crc32(data), 16)
  listed.writeUInt32LE(packed.length, 20)
  listed.writeUInt32LE(data.length, 24)
  listed.writeUInt16LE(file.length, 28)
  const end = Buffer.alloc(22)
  const at = local.length + file.length + packed.length
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(listed.length + file.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([local, file, packed, listed, file, end])
}

interface Made {
  emulators: Emulators
  saved: () => SavedEmulators
  commands: Command[]
  end: (pid: number) => void
  options: EmulatorsOptions
}

async function make(patch: Partial<EmulatorsOptions> = {}, before: SavedEmulators = EMPTY, found: { kind: EmulatorKind; exe: string }[] = []): Promise<Made> {
  let saved = before
  const commands: Command[] = []
  const ends = new Map<number, () => void>()
  const options: EmulatorsOptions = {
    file: { load: async () => saved, save: async (next) => void (saved = structuredClone(next)) },
    folder: win32.join(root, 'app'),
    homes: { home: win32.join(root, 'home'), documents: win32.join(root, 'home', 'Documents'), local: win32.join(root, 'local'), roaming: win32.join(root, 'roaming') },
    find: async () => found,
    gameOpen: async () => false,
    isOn: () => true,
    library: () => [],
    chooseProgram: async () => undefined, chooseFolder: async () => undefined, chooseGame: async () => undefined, chooseExport: async () => undefined, chooseImport: async () => undefined, confirm: async () => true,
    openFolder: async () => undefined, showFile: () => undefined, openUri: async () => undefined, onChange: () => undefined,
    start: async (command) => {
      commands.push(command)
      const pid = 100 + commands.length
      return { pid, ended: new Promise((resolve) => ends.set(pid, resolve)) }
    },
    watch: () => ({ close: () => undefined }),
    ...patch
  }
  return { emulators: await Emulators.open(options), saved: () => saved, commands, end: (pid) => ends.get(pid)!(), options }
}

const settled = async ({ emulators }: Made): Promise<void> => vi.waitFor(() => expect(emulators.state?.looking).toBeUndefined())
const quiet = { cancel: async () => undefined, started: () => undefined }

async function withFolder(system: string, patch: Partial<EmulatorsOptions> = {}, found: { kind: EmulatorKind; exe: string }[] = []): Promise<Made> {
  const made = await make({ chooseFolder: async () => win32.join(root, 'games'), ...patch }, EMPTY, found)
  if (found.length > 0) {
    made.emulators.check(true)
    await settled(made)
  }
  const picked = await made.emulators.pick('folder')
  if (!picked.ok || !picked.picked) throw new Error('Not picked.')
  expect(await made.emulators.add(picked.picked.token, { what: 'folder', system, watch: true })).toEqual({ ok: true })
  await vi.waitFor(() => expect(made.emulators.state?.folders[0]?.lookedAt).toBeDefined())
  await settled(made)
  return made
}

describe('looking in a folder', () => {
  const look = (system: string) => scan({ path: win32.join(root, 'games'), system }, { systems: [], rest: async () => undefined })

  it('groups discs, hides the parts of a disc, and skips what is no game', async () => {
    await put('games/Example Quest (USA) (Disc 1).cue', 'FILE "Example Quest (USA) (Disc 1).bin" BINARY')
    await put('games/Example Quest (USA) (Disc 1).bin', '12345')
    await put('games/Example Quest (USA) (Disc 2).cue', 'FILE "Example Quest (USA) (Disc 2).bin" BINARY\n')
    await put('games/Example Quest (USA) (Disc 2).bin', '123')
    await put('games/Other/Other Game.chd')
    await put('games/Other/readme.txt')
    await put('games/scph5501.bin')
    await put('games/saves/Other Game.bin')
    const { games, unsure } = await look('ps1')
    expect(games.map(({ title, region, discs }) => [title, region, discs?.map(({ disc }) => disc)])).toEqual([['Example Quest', 'USA', [1, 2]], ['Other Game', undefined, undefined]])
    expect(games[0]!.bytes).toBe(8 + 2 * 'FILE "Example Quest (USA) (Disc 1).bin" BINARY'.length + 1)
    expect(unsure).toBe(0)
  })

  it('takes a list of discs as one game, but only where the system knows lists', async () => {
    await put('games/A.m3u', 'A (Disc 1).chd\nA (Disc 2).chd')
    await put('games/A (Disc 1).chd')
    await put('games/A (Disc 2).chd')
    expect((await look('ps1')).games.map(({ path, discs }) => [win32.basename(path), discs?.length])).toEqual([['A.m3u', 2]])
    expect((await look('ps2')).games.map(({ path, discs }) => [win32.basename(path), discs?.length])).toEqual([['A (Disc 1).chd', 2]])
  })

  it('sorts a mixed folder by the names of folders and by type', async () => {
    await put('games/PS2/One.iso')
    await put('games/gamecube/Two.iso')
    await put('games/Three.sfc')
    await put('games/Four.iso')
    const { games, unsure } = await look('mixed')
    expect(games.map(({ title, system }) => `${title} ${system}`).sort()).toEqual(['One ps2', 'Three snes', 'Two gamecube'])
    expect(unsure).toBe(1)
  })

  it('takes names from folders when a file name says nothing, and finds games that are folders', async () => {
    await put('games/Example Racer/game.iso')
    expect((await look('gamecube')).games.map(({ title }) => title)).toEqual(['Example Racer'])
    await put('games/BLES00000/PS3_GAME/USRDIR/EBOOT.BIN', '1234')
    const game = (await look('ps3')).games.find((one) => one.root)
    expect(game).toMatchObject({ title: 'BLES00000', root: win32.join(root, 'games', 'BLES00000'), bytes: 4 })
  })

  it('does not follow links, and looks into archives', async () => {
    await put('elsewhere/Hidden.sfc')
    await put('games/Real.zip', zip('Real.sfc', 'hello'))
    await put('games/Papers.zip', zip('letter.txt', 'hello'))
    await symlink(win32.join(root, 'elsewhere'), win32.join(root, 'games', 'link'), 'junction')
    expect((await look('snes')).games.map(({ title, archive }) => [title, archive])).toEqual([['Real', true]])
  })

  it('says when the folder is not there', async () => {
    expect(await look('snes')).toMatchObject({ problem: 'gone', games: [] })
  })
})

describe('games in the library', () => {
  it('have an id that older versions can read, and keep it when a file moves', async () => {
    await put('games/a/Example (USA).sfc')
    const made = await withFolder('snes')
    const [game] = made.emulators.games
    expect(game).toMatchObject({ store: 'emulator', title: 'Example', system: 'Super Nintendo', installed: true, access: 'local', kind: 'game', sizeBytes: 1 })
    expect(game!.id).toMatch(/^other:emu-[0-9a-f]{16}$/)
    await rm(win32.join(root, 'games', 'a'), { recursive: true })
    await put('games/b/Example (USA).sfc')
    await made.emulators.change({ kind: 'look', id: made.emulators.state!.folders[0]!.id })
    await vi.waitFor(() => expect(made.emulators.games[0]!.installPath).toBe(win32.join(root, 'games', 'b')))
    expect(made.emulators.games[0]!.id).toBe(game!.id)
  })

  it('tells the same title apart, and stays when the drive goes', async () => {
    await put('games/Example (USA).sfc')
    await put('games/Example (Europe).sfc')
    const made = await withFolder('snes')
    expect(made.emulators.games.map(({ title }) => title).sort()).toEqual(['Example (Europe)', 'Example (USA)'])
    await rm(win32.join(root, 'games'), { recursive: true })
    await made.emulators.refresh()
    expect(made.emulators.games.map(({ installed }) => installed)).toEqual([false, false])
    expect(made.emulators.state!.folders[0]!.problem).toBe('gone')
  })

  it('can be left out, renamed, and filled from the same game in the library', async () => {
    await put('games/Example (USA).sfc')
    const twin = { id: 'steam:1', store: 'steam', storeGameId: '1', title: 'EXAMPLE™', access: 'owned', installed: false, coverUrl: 'https://example.com/a.jpg', companies: ['Studio', 'House'] } as Game
    const made = await withFolder('snes', { library: () => [twin] })
    const { id } = made.emulators.games[0]!
    await made.emulators.change({ kind: 'fill', ids: [id] })
    expect(made.emulators.games[0]).toMatchObject({ title: 'Example', coverUrl: 'https://example.com/a.jpg', companies: ['Studio', 'House'] })
    await made.emulators.change({ kind: 'details', id, details: { title: 'My name' } })
    expect(made.emulators.games[0]!.title).toBe('My name')
    expect(made.emulators.games[0]!.coverUrl).toBeUndefined()
    await made.emulators.change({ kind: 'games', ids: [id], leftOut: true })
    expect(made.emulators.games).toEqual([])
    expect(made.emulators.state!.games).toHaveLength(1)
  })

  it('finds games with the same content', async () => {
    await put('games/One.sfc', 'same content')
    await put('games/Two.sfc', 'same content')
    await put('games/Three.sfc', 'not the same')
    const made = await withFolder('snes')
    await made.emulators.change({ kind: 'findCopies' })
    await vi.waitFor(() => expect(made.emulators.state!.copies).toHaveLength(1))
    expect(made.emulators.state!.copies![0]!.games).toHaveLength(2)
  })
})

describe('playing', () => {
  const program = async (): Promise<{ kind: EmulatorKind; exe: string }[]> => [{ kind: 'duckstation', exe: await put('emu/duckstation-qt.exe') }]

  it('does not start when a step before it says so', async () => {
    await put('games/Example.chd')
    const made = await withFolder('ps1', {}, await program())
    expect(await made.emulators.play(made.emulators.games[0]!.id, undefined, async () => ({ ...quiet, stop: { ok: false, error: 'Not started.' } }))).toEqual({ ok: false, error: 'Not started.' })
    expect(made.commands).toEqual([])
  })

  it('starts the first disc through a list, or the disc that the user chose', async () => {
    for (const disc of [1, 2]) await put(`games/Example (Disc ${disc}).chd`)
    const made = await withFolder('ps1', {}, await program())
    const { id } = made.emulators.games[0]!
    expect(await made.emulators.play(id, undefined, async () => quiet)).toMatchObject({ ok: true })
    const list = made.commands[0]!.args.at(-1)!
    expect(made.commands[0]!.args).toEqual(['-batch', '--', list])
    expect(await readFile(list, 'utf8')).toBe([1, 2].map((disc) => `${win32.join(root, 'games', `Example (Disc ${disc}).chd`)}\n`).join(''))
    await made.emulators.play(id, 2, async () => quiet)
    expect(made.commands[1]!.args.at(-1)).toBe(win32.join(root, 'games', 'Example (Disc 2).chd'))
  })

  it('says that a system file is missing, and knows a good one by its hash', async () => {
    await put('games/Example.chd')
    await put('emu/portable.txt')
    const made = await withFolder('ps1', {}, await program())
    expect(await made.emulators.play(made.emulators.games[0]!.id, undefined, async () => quiet)).toMatchObject({ ok: true, note: expect.stringContaining('still needs a system file') })
    expect(made.emulators.state!.emulators[0]!.needs[0]).toMatchObject({ system: 'ps1', state: 'missing' })
    await put('emu/bios/scph5501.bin', Buffer.alloc(512 * 1024, 1))
    await put('emu/bios/other.bin', Buffer.alloc(512 * 1024))
    made.emulators.check(true)
    await settled(made)
    expect(made.emulators.state!.emulators[0]!.needs[0]).toEqual({ system: 'ps1', state: 'ready', files: [{ name: 'scph5501.bin', state: 'wrong' }, { name: 'other.bin', state: 'there' }] })
  })

  it('refuses a file that is gone or that a link now leads elsewhere, and an emulator that is gone', async () => {
    await put('games/inside/Example.chd')
    await put('elsewhere/Example.chd')
    const made = await withFolder('ps1', {}, await program())
    const { id } = made.emulators.games[0]!
    await rm(win32.join(root, 'games', 'inside'), { recursive: true })
    expect(await made.emulators.play(id, undefined, async () => quiet)).toMatchObject({ ok: false, error: expect.stringContaining('no longer there') })
    await symlink(win32.join(root, 'elsewhere'), win32.join(root, 'games', 'inside'), 'junction')
    expect(await made.emulators.play(id, undefined, async () => quiet)).toMatchObject({ ok: false })
    await rm(win32.join(root, 'emu'), { recursive: true })
    await rm(win32.join(root, 'games', 'inside'))
    await put('games/inside/Example.chd')
    expect(await made.emulators.play(id, undefined, async () => quiet)).toMatchObject({ ok: false, error: expect.stringContaining('DuckStation is not there') })
    expect(made.commands).toEqual([])
  })

  it('says which saves belong to which game, for the backups', async () => {
    const emulator = await program()
    await put('emu/portable.txt')
    await put('emu/memcards/Example_1.mcd')
    await put('emu/memcards/Another_1.mcd')
    await put('games/Example.chd')
    await put('games/Example.srm')
    await put('games/Lonely.chd')
    const made = await withFolder('ps1', {}, emulator)
    const { games, shared } = await made.emulators.savePlaces(async () => undefined)
    expect(shared).toEqual([])
    const titles = new Map(made.emulators.games.map(({ id, title }) => [id, title]))
    expect(Object.fromEntries(games.map(({ id, folders }) => [titles.get(id), folders.map(({ names }) => names)]))).toEqual({ Example: [['Example_1.mcd'], ['Example.srm']], Lonely: [] })
  })

  it('unpacks an archive once into its own folder, and keeps saves that an emulator puts there', async () => {
    const archive = await put('games/Example.zip', zip('Example.pbp', 'hello'))
    const made = await withFolder('ps1', {}, await program())
    const { id } = made.emulators.games[0]!
    await made.emulators.play(id, undefined, async () => quiet)
    const file = made.commands[0]!.args.at(-1)!
    expect(file.startsWith(win32.join(root, 'app', 'unpacked'))).toBe(true)
    expect(await readFile(file, 'utf8')).toBe('hello')
    expect((await readFile(archive)).length).toBeGreaterThan(0)
    await writeFile(win32.join(win32.dirname(file), 'Example.sav'), 'save')
    made.end(101)
    await vi.waitFor(() => expect(made.saved().sessions).toEqual([]))
    expect(await made.emulators.change({ kind: 'clearUnpacked' })).toMatchObject({ ok: true, note: expect.stringContaining('saves') })
    expect(await readFile(win32.join(win32.dirname(file), 'Example.sav'), 'utf8')).toBe('save')
    await expect(readFile(file)).rejects.toThrow()
  })

  it('hands odd file names to a real program as one argument each', async () => {
    const names = ["-x It's (USA) [!] & calc %PATH%", 'Пример ^ $HOME `x`', '--help']
    for (const name of names) await put(`games/${name}.sfc`)
    const script = await put('own/print args.cjs', `require('fs').writeFileSync(require('path').join(__dirname, 'args.json'), JSON.stringify(process.argv.slice(2)))`)
    const made = await withFolder('snes', { chooseProgram: async () => process.execPath, start: startProgram })
    const picked = await made.emulators.pick('emulator')
    if (!picked.ok || !picked.picked) throw new Error('Not picked.')
    expect(await made.emulators.add(picked.picked.token, { what: 'emulator', name: 'Mine', systems: ['snes'], args: `"${script}" --game=%GAME% "two words" %GAME%` })).toEqual({ ok: true })
    for (const name of names) {
      const path = win32.join(root, 'games', `${name}.sfc`)
      const game = made.emulators.games.find(({ launch }) => launch!.file === path)!
      const pids: number[] = []
      expect(await made.emulators.play(game.id, undefined, async () => ({ ...quiet, started: (pid) => void pids.push(pid) }))).toEqual({ ok: true })
      await vi.waitFor(() => expect(made.saved().sessions).toEqual([]), { timeout: 10_000 })
      expect(pids).toHaveLength(1)
      expect(JSON.parse(await readFile(win32.join(root, 'own', 'args.json'), 'utf8'))).toEqual([`--game=${path}`, 'two words', path])
    }
  })
})

describe('which game is open', () => {
  it('counts only the game that this app started, also when an emulator runs twice', async () => {
    await put('games/One.chd')
    await put('games/Two.chd')
    const exe = await put('emu/duckstation-qt.exe')
    const made = await withFolder('ps1', {}, [{ kind: 'duckstation', exe }])
    const [one, two] = made.emulators.games
    let list: Process[] = [{ pid: 7, name: 'duckstation-qt.exe' }]
    const added = { id: 'other:1', store: 'other', installed: true, launch: { exe }, installPath: win32.dirname(exe) } as Game
    const running = new RunningGames({
      games: () => [added, ...made.emulators.games], onChange: () => undefined, emulated: made.emulators, steamApp: async () => 0,
      programs: { names: async () => list, list: async () => list }, findPrograms: async (game) => (game.id === 'other:1' ? ['duckstation-qt.exe'] : [])
    })
    // Started by hand, so it is the emulator and no game.
    expect(await running.check()).toEqual(['other:1'])
    await made.emulators.play(one!.id, undefined, async () => quiet)
    list = [{ pid: 101, name: 'duckstation-' }]
    expect(await running.check()).toEqual([one!.id])
    await made.emulators.play(two!.id, undefined, async () => quiet)
    list = [{ pid: 101, name: 'duckstation-' }, { pid: 102, name: 'duckstation-' }]
    expect(await running.check()).toEqual([one!.id, two!.id])
    expect([made.emulators.gameOf(101), made.emulators.gameOf(102), made.emulators.gameOf(7)]).toEqual([one!.id, two!.id, undefined])
    made.end(101)
    await vi.waitFor(() => expect(made.saved().sessions).toHaveLength(1))
    expect(await running.check()).toEqual([two!.id])

    const sent: number[][] = []
    let open: Process[] = [{ pid: 7, name: 'duckstation-qt.exe', path: exe }, { pid: 102, name: 'duckstation-qt.exe', path: exe }]
    const result = await closeGame(two!, false, {
      openHelper: () => ({ processes: async () => open, close: () => undefined }) as never,
      send: async (_, pids) => {
        sent.push(pids)
        open = open.filter(({ pid }) => !pids.includes(pid))
        return pids.length
      },
      findFiles: async () => made.emulators.filesOf(two!.id)
    })
    expect([result, sent]).toEqual([{ ok: true }, [[102]]])
  })

  it('forgets after a restart what is no longer open', async () => {
    await put('games/One.chd')
    const exe = await put('emu/duckstation-qt.exe')
    const first = await withFolder('ps1', {}, [{ kind: 'duckstation', exe }])
    const { id } = first.emulators.games[0]!
    await first.emulators.play(id, undefined, async () => quiet)
    const second = await make({}, structuredClone(first.saved()))
    const asked = Date.now() + 60_000
    expect(second.emulators.openGames([{ pid: 101, name: 'duckstation-qt.exe' }], asked)).toEqual([id])
    expect(second.emulators.openGames([{ pid: 101, name: 'notepad.exe' }], asked)).toEqual([])
  })

  it('matches nothing before the program has started', () => {
    const files = { folders: [], programs: ['duckstation-qt.exe'] }
    expect([0, 5, 6].map((pid) => belongsTo({ ...files, pid }, { pid: 5, name: 'duckstation-' }))).toEqual([false, true, false])
  })
})

describe('saved data and choices', () => {
  const emulator = { id: 'aaaaaaaaaaaa', kind: 'pcsx2', name: 'PCSX2', exe: 'C:\\e\\pcsx2-qt.exe' }
  const folder = { id: 'bbbbbbbbbbbb', path: 'D:\\PS2', system: 'ps2', watch: true }
  const game = { id: 'other:emu-0123456789abcdef', title: 'One', system: 'ps2', folder: folder.id, path: 'D:\\PS2\\One.iso', bytes: 5, addedAt: 1 }

  it('drops what does not fit and keeps the rest', () => {
    const read = parseEmulators({
      emulators: [emulator, { ...emulator, id: 'cccccccccccc', exe: '\\\\server\\x.exe' }, { ...emulator, id: 'dddddddddddd', exe: 'C:\\x.bat' }, 5],
      folders: [folder, { ...folder, id: 'x' }, { ...folder, id: 'eeeeeeeeeeee', path: 'D:\\a\\..\\b' }],
      games: [game, { ...game, id: 'steam:1' }, { ...game, id: 'other:emu-0000000000000000', path: 'relative.iso' }],
      choices: { [game.id]: { leftOut: true, details: { coverUrl: 'http://example.com/a.jpg', title: 'Mine' }, later: 1 }, 'steam:1': { leftOut: true } },
      plays: { ps2: emulator.id, nothing: emulator.id }
    })
    expect(read).toMatchObject({ emulators: [emulator], folders: [folder], games: [game], choices: { [game.id]: { leftOut: true, details: { title: 'Mine' } } }, plays: { ps2: emulator.id }, sessions: [] })
    expect(Object.keys(read!.choices)).toEqual([game.id])
    expect(parseEmulators([])).toBeUndefined()
    expect(parseEmulators(JSON.parse(JSON.stringify(read)))).toEqual(read)
  })

  it('exports and imports, after showing which programs the file would start', async () => {
    const path = win32.join(root, 'out.json')
    const made = await make({ chooseExport: async () => path }, { ...EMPTY, emulators: [emulator as never], folders: [folder] })
    expect(await made.emulators.change({ kind: 'export' })).toMatchObject({ ok: true })
    const confirm = vi.fn(async (_message: string, _detail: string) => false)
    const other = await make({ chooseImport: async () => path, confirm })
    expect(await other.emulators.change({ kind: 'import' })).toEqual({ ok: true })
    expect(confirm.mock.calls[0]![1]).toContain(emulator.exe)
    expect(other.saved().emulators).toEqual([])
    confirm.mockResolvedValue(true)
    await other.emulators.change({ kind: 'import' })
    expect(other.saved()).toMatchObject({ emulators: [emulator], folders: [folder] })
    await writeFile(path, '{"hello":1}')
    expect(await other.emulators.change({ kind: 'import' })).toMatchObject({ ok: false })
  })

  it('keeps folders apart, and never takes all of Windows', async () => {
    await put('games/One.iso')
    let next = win32.join(root, 'games', 'inner')
    const made = await withFolder('ps2')
    const pick = async (path: string) => {
      next = path
      return made.emulators.pick('folder')
    }
    made.options.chooseFolder = async () => next
    expect(await pick(win32.join(root, 'games'))).toMatchObject({ ok: false, error: expect.stringContaining('already') })
    expect(await pick(win32.join(root, 'games', 'inner'))).toMatchObject({ ok: false, error: expect.stringContaining('inside') })
    expect(await pick(root)).toMatchObject({ ok: false, error: expect.stringContaining('inside this folder') })
    expect(await pick('C:\\')).toMatchObject({ ok: false })
    expect(await pick('\\\\server\\games')).toMatchObject({ ok: false, error: expect.stringContaining('letter') })
  })

  it('waits while a game is open, and stops when the user says so', async () => {
    let open = true
    await put('games/One.iso')
    const sleeps: number[] = []
    const made = await make({ chooseFolder: async () => win32.join(root, 'games'), gameOpen: async () => open, sleep: async (ms) => {
      sleeps.push(ms)
      if (ms > 1000) open = false
      await new Promise((resolve) => setTimeout(resolve, 1))
    } }, { ...EMPTY, folders: [{ ...folder, path: win32.join(root, 'games') }] })
    for (let i = 0; i < 120; i++) await put(`games/Game ${i}.iso`)
    made.emulators.check(true)
    await settled(made)
    expect(sleeps).toContain(10_000)
    expect(made.emulators.games).toHaveLength(121)
    expect(await made.emulators.change({ kind: 'stop' })).toEqual({ ok: true })
  })
})

describe('what the page may ask for', () => {
  it('takes ids and choices, and no paths', () => {
    expect(readEmulatorChange({ kind: 'game', id: 'other:emu-0123456789abcdef', args: '  -x "%GAME%" ', notes: '' })).toEqual({ kind: 'game', id: 'other:emu-0123456789abcdef', args: '-x "%GAME%"' })
    expect(readEmulatorChange({ kind: 'addSystem', name: 'Amiga', types: ['.ADF', 'ipf'] })).toEqual({ kind: 'addSystem', name: 'Amiga', types: ['adf', 'ipf'] })
    expect(readPickedChoice({ what: 'folder', system: 'mixed', watch: true })).toEqual({ what: 'folder', system: 'mixed', watch: true })
    const bad: unknown[] = [
      { kind: 'emulator', id: 'aaaaaaaaaaaa', name: 'x', systems: ['ps2'], fullscreen: false, exe: 'C:\\x.exe' }, { kind: 'folder', id: '../x', system: 'ps2', watch: true }, { kind: 'game', id: 'steam:1' },
      { kind: 'addSystem', name: 'x', types: ['exe'] }, { kind: 'addSystem', name: 'x', types: ['a*b'] }, { kind: 'details', id: 'other:emu-0123456789abcdef', details: { coverUrl: 'file:///c:/x.png' } }, { kind: 'game', id: 'other:emu-0123456789abcdef', args: 'a\nb' }, { kind: 'what' }, null
    ]
    for (const change of bad) expect(() => readEmulatorChange(change), JSON.stringify(change)).toThrow()
    for (const link of [{ to: 'site', kind: 'yuzu' }, { to: 'site', url: 'https://example.com' }, { to: 'folder', id: 'C:\\' }, { to: 'save', id: 'other:emu-0123456789abcdef', save: -1 }]) expect(() => readEmulatorLink(link)).toThrow()
  })
})
