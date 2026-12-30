import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Homes } from './homes'
import { Saves } from './saves'
import { ID, SAVES, setUp } from './testing'
import { pathOf, readTyped } from './typed'

/** Everything that was asked of the disk. */
const disk = vi.hoisted(() => ({ asked: [] as string[] }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return Object.fromEntries(Object.entries(real).map(([name, one]) => [name, typeof one !== 'function' ? one : (...args: unknown[]) => {
    disk.asked.push(String(args[0]))
    return (one as (...all: unknown[]) => unknown)(...args)
  }]))
})
beforeEach(() => void (disk.asked = []))

const homes: Homes = { AppData: 'C:\\Users\\Me\\AppData\\Roaming', LocalAppData: 'C:\\Users\\Me\\AppData\\Local', LocalLow: 'C:\\Users\\Me\\AppData\\LocalLow', ProgramData: 'C:\\ProgramData', UserProfile: 'C:\\Users\\Me', Documents: 'D:\\My Documents' }
const read = (text: string) => pathOf(readTyped(text), homes)

const REFUSED: Record<string, string[]> = {
  'a server': ['\\\\server\\share\\saves', '//server/share', '\\/server\\share', '"\\\\server\\share"', '  \\\\server\\c$', '\\\\127.0.0.1\\c$\\x', '\u202a\\\\server\\share', '/\\server/share'],
  'a device or a path of Windows itself': ['\\\\?\\C:\\Games', '\\\\?\\UNC\\server\\share', '//?/C:/Games', '\\\\.\\PhysicalDrive0', '\\\\.\\pipe\\x', '\\??\\C:\\Games', '\\Device\\Mup\\server\\share', 'C:\\Games\\NUL', 'C:\\con\\x', 'D:\\x\\COM1.txt', 'C:\\lpt1', 'CON', 'NUL:'],
  'a stream': ['C:\\Games\\a.sav:hidden', 'C:\\Games::$INDEX_ALLOCATION', 'C:\\Games\\x:y\\z'],
  'signs that are no letters': ['C:\\Games\\a\u0000b', 'C:\\Games\nC:\\More', 'C:\\Games\\\tx', 'C:\\a\u001bb', 'C:\\Games\\a?', 'C:\\Games\\*', 'C:\\a|b', 'C:\\<x>', 'C:\\a"b'],
  'a way up': ['C:\\Games\\..\\Windows', 'C:/Games/../..', '..\\x', '%AppData%\\..\\Local', 'C:\\..'],
  'half a path': ['', '   ', '""', 'Games', '\\Games', '/Games', 'C:Games', '.\\x', '~\\x', 'file:///C:/Games', 'https://server/x', 'CC:\\x', '1:\\x', 'shell:AppData'],
  'too much': ['C:\\' + 'x'.repeat(500), 'C:\\' + 'x\\'.repeat(100), 'C:\\' + 'x'.repeat(256), '\\'.repeat(5000)],
  'a name that the app does not know': ['%PATH%', '%TEMP%\\x', '%OneDrive%\\x', '%SystemRoot%\\x', '%ProgramFiles(x86)%\\Steam', '%AppData%x', '%%\\x', 'C:\\%AppData%\\x', 'C:\\Games\\%USERNAME%\\x', '%AppData%\\%USERNAME%', '%UserDomain%', '%constructor%\\x'],
  'a name at a bad place': ['%AppData%\\a:b', '%AppData%\\NUL', '%UserProfile%\\..\\Public', '%AppData%\\\\server\\..\\x']
}

describe('refuses before anything touches the disk', () => {
  it.each(Object.entries(REFUSED))('%s', async (_, all) => {
    const homesOf = vi.fn(async (): Promise<Homes> => ({}))
    const { saves, options, backUp, world } = await setUp({ [`${SAVES}/one.sav`]: 'one' })
    const id = await backUp()
    // The game is not here, so this PC does not know where the saves go.
    world.games = []
    const other = await Saves.open({ ...options, homes: homesOf })
    await other.check().then(() => vi.waitFor(() => expect(other['sweeping']).toBeUndefined()))
    const planned = await other.planRestore(id)
    const token = planned.ok ? planned.plan!.token : ''
    expect(planned).toMatchObject({ ok: true, plan: { places: [{ state: 'ask' }] } })
    await saves.close()
    homesOf.mockClear()
    disk.asked = []
    for (const text of all) {
      expect(() => readTyped(text), text).toThrow()
      for (const answer of [await saves.pickPlace(ID, { path: text }), await other.pickFolder(text), await other.pickRestorePlace(token, 0, text)]) expect([text, answer]).toEqual([text, { ok: false, error: expect.stringMatching(/^[^\x00-\x1f]{5,250}$/) }])
    }
    expect(disk.asked).toEqual([])
    expect(homesOf).not.toHaveBeenCalled()
  })
})

it('reads what Explorer and wikis give', () => {
  for (const text of ['D:\\Games\\Boat Saves', '"D:\\Games\\Boat Saves"', 'd:/Games/Boat Saves/', '  D:\\Games\\Boat Saves\\  ', '" D:\\Games\\\\Boat Saves\\"', '\u202aD:\\Games\\Boat Saves', 'D:\\Games\\.\\Boat Saves\r\n']) expect([text, read(text)]).toEqual([text, 'D:\\Games\\Boat Saves'])
  expect(['D:', 'd:\\', 'D:/'].map(read)).toEqual(['D:\\', 'D:\\', 'D:\\'])
  const known: [string, string][] = [
    ['%APPDATA%\\Boat', 'C:\\Users\\Me\\AppData\\Roaming\\Boat'], ['%appdata%/Boat/', 'C:\\Users\\Me\\AppData\\Roaming\\Boat'], ['"%LOCALAPPDATA%\\Boat"', 'C:\\Users\\Me\\AppData\\Local\\Boat'],
    ['%LOCALAPPDATA%Low\\Maker\\Boat', 'C:\\Users\\Me\\AppData\\LocalLow\\Maker\\Boat'], ['%LocalLow%\\Maker', 'C:\\Users\\Me\\AppData\\LocalLow\\Maker'], ['%USERPROFILE%\\Saved Games\\Boat', 'C:\\Users\\Me\\Saved Games\\Boat'],
    ['C:\\Users\\%USERNAME%\\Boat', 'C:\\Users\\Me\\Boat'], ['%PROGRAMDATA%\\Boat', 'C:\\ProgramData\\Boat'], ['%Documents%\\Boat', 'D:\\My Documents\\Boat'], ['%USERPROFILE%', 'C:\\Users\\Me']
  ]
  for (const [text, path] of known) expect([text, read(text)]).toEqual([text, path])
  expect(read('D:\\Games\\100% Orange Juice\\save')).toBe('D:\\Games\\100% Orange Juice\\save')
  // This PC has no such folder, and what the environment says does not count.
  vi.stubEnv('SAVED GAMES', 'C:\\Elsewhere')
  expect(() => read('%Saved Games%\\x')).toThrow('does not have the folder')
  vi.unstubAllEnvs()
})

it('adds a typed folder or file with the same rules as a picked one', async () => {
  const { saves, root, home, game, world } = await setUp({ [`${SAVES}/one.sav`]: 'one', 'home/Documents/Odd Place/slot.dat': 'x', 'home/AppData/Roaming/Boat/a.sav': 'a', 'Other/progress.sav': 'p', 'home/AppData/Local/Google/Chrome/x': '' })
  const type = (path: string) => saves.pickPlace(ID, { path })
  expect(await type(`"${join(home, 'Documents/Odd Place')}\\"`)).toMatchObject({ ok: true, note: expect.stringContaining('1 file') })
  expect(await type('%APPDATA%/Boat')).toMatchObject({ ok: true })
  expect(await type(join(root, 'Other/progress.sav').replaceAll('\\', '/'))).toMatchObject({ ok: true })
  expect(await type('%Documents%\\Odd Place')).toEqual({ ok: false, error: 'This place is in the list already.' })
  await saves.check(ID)
  expect(game().places.filter(({ from }) => from === 'own').map(({ path, is }) => [path, is])).toEqual([[join(home, 'Documents/Odd Place'), 'folder'], [join(home, 'AppData/Roaming/Boat'), 'folder'], [join(root, 'Other/progress.sav'), 'file']])

  for (const path of [home, '%Documents%', '%UserProfile%', 'C:\\', join(home, 'AppData/Local/Google/Chrome'), join(root, 'app')]) {
    world.folder = path.startsWith('%') ? undefined : path
    if (world.folder) await mkdir(path, { recursive: true }).catch(() => undefined)
    const typed = await type(path)
    expect([path, typed]).toEqual([path, { ok: false, error: expect.any(String) }])
    if (world.folder) expect(await saves.pickPlace(ID, 'folder')).toEqual(typed)
  }
  expect(await type('C:\\')).toMatchObject({ error: expect.stringContaining('whole drive') })
  expect(await type(join(root, 'Nowhere/x'))).toEqual({ ok: false, error: `There is no ${join(root, 'Nowhere\\x')} on this PC.` })
  expect(await type(join(root, 'Other/progress.sav/x'))).toMatchObject({ ok: false, error: expect.stringContaining('There is no') })
  const free = [...'QWXYZ'].find((letter) => !existsSync(`${letter}:\\`))
  if (free) expect(await type(`${free}:\\Saves`)).toEqual({ ok: false, error: `The drive ${free}: is not there now.` })
})

it('takes a typed folder for backups with the same rules as a picked one', async () => {
  const { saves, root, home } = await setUp({ [`${SAVES}/one.sav`]: 'one', 'Cloud/other.txt': '', 'Empty/x/y': '' })
  for (const [path, why] of [[join(root, 'Games/Boat Game'), 'in a game'], [join(root, SAVES), 'of Windows or of a program'], ['%AppData%', 'of Windows or of a program'], [join(root, 'Cloud/other.txt'), 'This is a file'], [join(root, 'Cloud/new'), 'There is no']] as const) expect(await saves.pickFolder(path)).toMatchObject({ ok: false, error: expect.stringContaining(why) })
  expect(await saves.pickFolder(`${join(root, 'Cloud')}\\`)).toMatchObject({ ok: true })
  expect(saves.state.folder.path).toBe(join(root, 'Cloud/Game Library Saves'))
  expect(await saves.pickFolder('%UserProfile%')).toMatchObject({ ok: true })
  expect(saves.state.folder.path).toBe(join(home, 'Game Library Saves'))
  await saves.close()
})

it('restores into a typed folder, and only with the plan that was shown', async () => {
  const { backUp, fileOf } = await setUp()
  const id = await backUp()
  const there = await setUp({ 'home/Documents/y': '', 'home/Documents/Boat/x.txt': '' })
  there.world.backup = await fileOf(id)
  await there.saves.addFile()
  const planned = await there.saves.planRestore(id)
  const token = planned.ok ? planned.plan!.token : ''
  for (const bad of ['%UserProfile%', '%Documents%', there.options.usual, '%Documents%\\y', '%Documents%\\new']) expect(await there.saves.pickRestorePlace(token, 0, bad)).toMatchObject({ ok: false })
  expect(await there.saves.pickRestorePlace('000000000000', 0, '%Documents%\\Boat')).toEqual({ ok: false, error: 'Open the backup again.' })
  const chosen = await there.saves.pickRestorePlace(token, 0, '"%Documents%/Boat/"')
  expect(chosen).toMatchObject({ ok: true, plan: { places: [{ state: 'ready', to: join(there.home, 'Documents/Boat') }] } })
  // The old plan is over.
  expect(await there.saves.restore(token, 'keep')).toMatchObject({ ok: false })
  await writeFile(join(there.home, 'Documents/Boat/one.sav'), 'came in between')
  expect(await there.saves.restore(chosen.ok ? chosen.plan!.token : '', 'keep')).toMatchObject({ ok: false, error: expect.stringContaining('changed since you looked') })
})
