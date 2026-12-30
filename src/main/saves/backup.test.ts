import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { makeZip, type ZipFile } from '../mods/test-zip'
import { makeFiles } from '../providers/testing'
import { checkBackup, digestOf, fileNameOf, readFileName, writeBackup, writeWithNote, type Source } from './backup'
import { cleanReg, isUserKey } from './registry'
import { ignores, isNeverCopied, whyNotPlace } from './rules'
import { createHash } from 'node:crypto'

const head = { id: 'aaaaaaaaaaaa', game: { id: 'gog:1', title: 'Boat Game' }, at: 1_700_000_000_000, kind: 'hand' as const }
const place = { key: '%AppData%\\Boat', label: 'Saves', is: 'folder' as const, from: 'name' as const }
const rest = async () => {}
const hashOf = (text: string) => createHash('sha256').update(text).digest('hex')

/** A backup as somebody else could make it. */
async function hostile(change: (list: Record<string, any>) => void, more: ZipFile[] = [], file: Partial<ZipFile> = {}) {
  const list: Record<string, any> = { format: 'game-library-saves', version: 1, ...head, places: [place], files: [{ place: 0, path: 'one.sav', bytes: 3, mtime: 1, hash: hashOf('one') }], missed: [], left: 0 }
  change(list)
  const root = await makeFiles({ 'x.zip': makeZip([{ name: 'files/1/one.sav', text: 'one', ...file }, ...more, { name: 'game-library-backup.json', text: JSON.stringify(list), stored: true }]) })
  return checkBackup(join(root, 'x.zip')).then(() => 'fine', (error: Error) => error.message)
}

it('writes a file that Windows can open, and reads the same out of it', async () => {
  const big = 'ä'.repeat(3_000_000)
  const root = await makeFiles({ 's/one.sav': 'one', 's/deep/ünï.sav': big, 's/empty': '' })
  const source: Source = { ...place, root: join(root, 's'), entries: [{ path: 'one.sav', bytes: 3, mtime: 1 }, { path: 'deep\\ünï.sav', bytes: 6_000_000, mtime: 1 }, { path: 'empty', bytes: 0, mtime: 1 }, { path: 'gone.sav', bytes: 1, mtime: 1 }] }
  const made = await writeBackup(join(root, 'b.zip'), head, [source], { missed: [], left: 2 }, () => {}, rest)
  expect(made).toMatchObject({ missed: ['gone.sav'], left: 2, files: [{ path: 'one.sav', hash: hashOf('one') }, { path: 'deep\\ünï.sav', bytes: 6_000_000 }, { path: 'empty', bytes: 0 }] })
  expect(await checkBackup(join(root, 'b.zip'))).toEqual(made)
  expect(digestOf(made)).toBe(digestOf({ ...made, files: [...made.files].reverse() }))
  // tar comes with Windows and knows nothing of this app.
  expect(execFileSync(join(process.env.SystemRoot!, 'System32/tar.exe'), ['-xOf', join(root, 'b.zip'), 'files/1/one.sav']).toString()).toBe('one')
  expect((await readFile(join(root, 'b.zip'))).length).toBeGreaterThan(4096)
})

it('stops, and leaves no half of a backup, when a game opens', async () => {
  const root = await makeFiles({ 's/one.sav': 'one' })
  const stop = async () => { throw new Error('a game') }
  await expect(writeBackup(join(root, 'b.zip'), head, [{ ...place, root: join(root, 's'), entries: [{ path: 'one.sav', bytes: 3, mtime: 1 }] }], { missed: [], left: 0 }, () => {}, stop)).rejects.toThrow('a game')
  await expect(readFile(join(root, 'b.zip'))).rejects.toThrow()
})

it('changes the note in a file of another program, and nothing else in it', async () => {
  const list = { format: 'game-library-saves', version: 1, later: { a: 1 }, ...head, note: 'old', places: [place], files: ['one.sav', 'deep\\ünï.sav'].map((path, i) => ({ place: 0, path, bytes: 3, mtime: 1_600_000_000_000, hash: hashOf(i ? 'two' : 'one') })), missed: ['x'], left: 4 }
  // The list comes first, and one file is not packed. This app never writes it that way.
  const files: ZipFile[] = [{ name: 'game-library-backup.json', text: JSON.stringify(list) }, { name: 'files/1/deep/ünï.sav', text: 'two' }, { name: 'files/1/one.sav', text: 'one', stored: true }]
  const root = await makeFiles({ 'x.zip': makeZip(files), 'bad.zip': makeZip(files.map((one) => (one.text === 'two' ? { ...one, text: 'six' } : one))), 'more.zip': makeZip([...files, { name: 'more.txt', text: 'more' }]) })
  const before = await checkBackup(join(root, 'x.zip'))
  const after = await writeWithNote(join(root, 'x.zip'), join(root, 'y.zip'), 'new', () => {}, rest)
  expect(after).toEqual({ ...before, note: 'new' })
  expect(await checkBackup(join(root, 'y.zip'))).toEqual(after)
  const tar = (...args: string[]) => execFileSync(join(process.env.SystemRoot!, 'System32/tar.exe'), args).toString()
  expect(tar('-xOf', join(root, 'y.zip'), 'files/1/one.sav', 'files/1/deep/*')).toMatch(/^(?:onetwo|twoone)$/)
  // Also what only a later version of the app knows.
  expect(JSON.parse(tar('-xOf', join(root, 'y.zip'), 'game-library-backup.json'))).toEqual({ ...list, note: 'new' })
  expect(await writeWithNote(join(root, 'y.zip'), join(root, 'z.zip'), undefined, () => {}, rest)).not.toHaveProperty('note')

  for (const name of ['bad.zip', 'more.zip']) await expect(writeWithNote(join(root, name), join(root, 'no.zip'), 'new', () => {}, rest)).rejects.toThrow('damaged')
})

it('refuses backups that somebody made to do harm', async () => {
  expect(await hostile(() => {})).toBe('fine')
  const damaged = 'This backup is damaged or not complete.'
  for (const path of ['..\\one.sav', 'C:\\one.sav', '\\\\pc\\one.sav', 'one.sav:hidden', 'NUL', 'a/one.sav', 'one.sav.']) expect(await hostile((list) => { list.files[0].path = path })).toBe(damaged)
  expect(await hostile((list) => { list.files[0].path = 'version.dll' }, [], { name: 'files/1/version.dll' })).toContain('is no save')
  expect(await hostile((list) => { list.files[0].path = 'loginusers.vdf' }, [], { name: 'files/1/loginusers.vdf' })).toContain('is no save')
  expect(await hostile((list) => { list.files[0].hash = hashOf('two') })).toBe(damaged)
  expect(await hostile((list) => { list.files[0].place = 5 })).toBe(damaged)
  expect(await hostile((list) => { list.files[0].bytes = 3e12 })).toBe(damaged)
  expect(await hostile((list) => { list.game.id = '../../x' })).toBe(damaged)
  // More in the file than its list says, twice the same name, and one that is a file and a folder.
  expect(await hostile(() => {}, [{ name: 'files/1/more.sav', text: 'x' }])).toBe(damaged)
  expect(await hostile((list) => { list.files.push({ ...list.files[0], path: 'ONE.sav' }) }, [{ name: 'files/1/ONE.sav', text: 'one' }])).toBe(damaged)
  expect(await hostile((list) => { list.files.push({ ...list.files[0], path: 'one.sav\\x' }) }, [{ name: 'files/1/one.sav/x', text: 'one' }])).toBe(damaged)
  // Unpacks to more than it says, and a link.
  expect(await hostile(() => {}, [], { text: 'one'.repeat(1000), says: { bytes: 3 } })).toBe(damaged)
  expect(await hostile(() => {}, [], { says: { system: 3, attributes: 0xa000 * 0x10000 } })).toBe(damaged)
  expect(await hostile((list) => { list.version = 2 })).toContain('newer version')
  const root = await makeFiles({ 'x.zip': 'PK' })
  await writeFile(join(root, 'y.zip'), Buffer.alloc(9000))
  for (const name of ['x.zip', 'y.zip']) await expect(checkBackup(join(root, name))).rejects.toThrow(damaged)
})

it('says in the name of a file when it was made, how, and if it stays', () => {
  for (const pinned of [true, false]) expect(readFileName(fileNameOf(head, pinned))).toEqual({ id: head.id, at: head.at, kind: 'hand', pinned })
  expect(readFileName('2026-12-30 10.00.00 by hand aaaaaaaaaaaa.zip.game-library-part')).toBeUndefined()
  expect(readFileName('photo.zip')).toBeUndefined()
})

it('leaves out what is no save, and only that', () => {
  for (const path of ['Slot 1\\save.dat', 'config.ini', 'Profile\\user.settings', 'cookieclicker.sav', 'World\\level.dat', 'collected tokens.sav', 'cached world.sav', 'Logbook.json', 'steam_autosave.sav']) expect([path, isNeverCopied(path)]).toEqual([path, false])
  for (const path of ['refresh_token.json', 'session token.txt', 'credentials.json', 'user.pem', 'GPUCache\\data_0', 'a\\IndexedDB\\x', 'webcache_4430\\x', 'ssfn1234', 'Player.log.1', 'steam_api64.dll', 'EBWebView\\x']) expect([path, isNeverCopied(path)]).toEqual([path, true])
  const out = ignores(['*.bak', 'Screenshots', 'maps/old?', '**a*b*c*d*e*f*g'])
  expect(['x.BAK', 'a\\screenshots\\1.png', 'maps\\old1\\x', 'maps\\older\\x', 'one.sav'].map(out)).toEqual([true, true, true, false, false])
  // Would take hours with a regular expression.
  expect(ignores(['*a'.repeat(40) + 'b'])('a'.repeat(400))).toBe(false)
})

it('takes no place that holds everything, and none of other programs', () => {
  const guarded = { roots: ['C:\\Users\\me', 'C:\\Users\\me\\AppData\\Local', 'C:\\Users\\me\\Documents'], closed: ['C:\\Windows', 'D:\\Steam\\userdata'] }
  for (const path of ['C:\\', 'C:\\Users', 'C:\\Users\\me', 'C:\\Users\\me\\AppData', 'C:\\Windows\\x', 'D:\\Steam', 'D:\\Steam\\userdata\\1', '\\\\pc\\x', 'C:\\Users\\me\\AppData\\Local\\Google\\Chrome']) expect([path, whyNotPlace(path, guarded)]).toEqual([path, expect.any(String)])
  for (const path of ['C:\\Users\\me\\Documents\\Boat', 'D:\\Games\\Boat\\saves', 'C:\\Users\\me\\AppData\\Local\\Boat']) expect(whyNotPlace(path, guarded)).toBeUndefined()
})

it('copies from the registry only what can be saves', () => {
  const text = '\uFEFFWindows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\Software\\Maker\\Boat]\r\n"unity.player_session_count_h1"=hex:31,00\r\n"level_h1"=dword:00000003\r\n"best_h2"=hex:31,32,\\\r\n  33,00\r\n"authToken_h3"=hex:31\r\n"note_h4"=hex:65,79,4a,68,62,47,63,69,4f,69,4a,49,55,7a,49,31,2e,65,79,4a,7a,64,57,49\r\n\r\n'
  expect(cleanReg(text)?.split('\r\n').filter((line) => line.startsWith('"'))).toEqual(['"level_h1"=dword:00000003', '"best_h2"=hex:31,32,33,00'])
  expect(cleanReg('[HKEY_CURRENT_USER\\Software\\Maker\\Boat]\r\n"Screenmanager Resolution_h1"=dword:1\r\n')).toBeUndefined()
  expect(['HKCU\\Software\\Maker\\Boat', 'HKCU\\Software\\Maker', 'HKLM\\Software\\a\\b', 'HKCU\\Software\\a\\b" /y'].map(isUserKey)).toEqual([true, false, false, false])
})
