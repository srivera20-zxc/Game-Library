import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Run } from '../providers/system'
import { belongsTo, findGameFiles } from './game-files'
import { createProcessSource, parseQprocess, parseTasklist } from './processes'
import { parseHdrRecord } from './record'

const TASKLIST = ['"System","4","Services","0","144 K"', '"DeathStranding.exe","36244","Console","1","6,644,080 K"', '"My Game.exe","88","Console","1","9 K"'].join('\r\n')
const QPROCESS = [
  ' USERNAME              SESSIONNAME         ID    PID  IMAGE',
  ' (unknown)             services             0   7196  wallpaperser...',
  '>player                console              1  36244  deathstrandi...',
  '>player 2              console              1     88  my game.exe'
].join('\r\n')

describe('process lists', () => {
  it('reads both Windows tools', () => {
    expect(parseTasklist(TASKLIST)).toContainEqual({ pid: 36244, name: 'DeathStranding.exe' })
    expect(parseQprocess(QPROCESS)).toEqual([
      { pid: 7196, name: 'wallpaperser' },
      { pid: 36244, name: 'deathstrandi' },
      { pid: 88, name: 'my game.exe' }
    ])
  })

  it('does not mistake a new program for a closed one with the same number', async () => {
    const source = createProcessSource(async () => QPROCESS)
    const same = { pid: 36244, name: 'DeathStranding.exe' }
    expect(await source.alive([same, { pid: 88, name: 'Other.exe' }, { pid: 5, name: 'Gone.exe' }])).toEqual([same])
  })

  it('uses tasklist on PCs without qprocess', async () => {
    const run: Run = async (file) => {
      if (file === 'qprocess.exe') throw new Error('ENOENT')
      return TASKLIST
    }
    const known = { pid: 88, name: 'My Game.exe' }
    expect(await createProcessSource(run).alive([known])).toEqual([known])
  })

  it.each([
    ['    RunningAppID    REG_DWORD    0x0', false],
    ['    RunningAppID    REG_DWORD    0x2da', true],
    ['', false]
  ])('reads whether Steam has a game open: %s', async (output, open) => {
    expect(await createProcessSource(async () => output).steamGameOpen()).toBe(open)
  })

  it('reports an empty answer as a failure, not as an empty PC', async () => {
    await expect(createProcessSource(async () => '').alive([{ pid: 1, name: 'a.exe' }])).rejects.toThrow()
  })
})

describe('game files', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'hdr-'))
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  const add = async (path: string, content = ''): Promise<void> => {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), content)
  }

  it('finds the programs of a game, but not those that many products ship', async () => {
    await add('Start.exe')
    await add('Game/Binaries/Win64/Game-Win64-Shipping.exe')
    await add('crashpad_handler.exe')
    await add('_CommonRedist/vc_redist.x64.exe')
    await add('readme.txt')
    const files = await findGameFiles({ store: 'steam', installPath: root })
    expect(files.programs.sort()).toEqual(['Game-Win64-Shipping.exe', 'Start.exe'])
    expect(belongsTo(files, { pid: 1, name: 'start.exe' })).toBe(true)
    expect(belongsTo(files, { pid: 1, name: 'Start.exe', path: join(root, 'Start.exe') })).toBe(true)
    expect(belongsTo(files, { pid: 1, name: 'Start.exe', path: 'D:\\Other\\Start.exe' })).toBe(false)
    expect(belongsTo(files, { pid: 1, name: 'Start.exe', path: `${root}2\\Start.exe` })).toBe(false)
  })

  it('reads the program names of an Xbox game from its config, and knows its package folder', async () => {
    await add('MicrosoftGame.config', '<Game><ExecutableList><Executable Name="Bin\\Halo.exe" Id="Game"/></ExecutableList></Game>')
    const files = await findGameFiles({ store: 'xbox', installPath: root, launch: { packageFamilyName: 'Studio.Halo_8wekyb3d8bbwe' } })
    expect(files.programs).toEqual(['Halo.exe'])
    const at = (folder: string) => ({ pid: 1, name: 'x.exe', path: `C:\\Program Files\\WindowsApps\\${folder}\\x.exe` })
    expect(belongsTo(files, at('Studio.Halo_1.2.0.0_x64__8wekyb3d8bbwe'))).toBe(true)
    expect(belongsTo(files, at('Studio.Halo2_1.2.0.0_x64__8wekyb3d8bbwe'))).toBe(false)
  })

  it.each([undefined, 'C:\\', 'C:\\Windows\\System32', 'C:\\Program Files', '\\\\server\\share\\game'])('does not watch %s', async (installPath) => {
    expect((await findGameFiles({ store: 'steam', installPath })).programs).toEqual([])
  })
})

it('refuses a saved record of another shape', () => {
  expect(parseHdrRecord(null)).toBeNull()
  expect(parseHdrRecord({ displays: [], games: [], at: 1 })).toEqual({ displays: [], games: [], at: 1 })
  expect(parseHdrRecord({ displays: [{ id: 'tv' }], games: [], at: 1 })).toBeUndefined()
  expect(parseHdrRecord({ displays: [], games: [{}], at: 1 })).toBeUndefined()
})
