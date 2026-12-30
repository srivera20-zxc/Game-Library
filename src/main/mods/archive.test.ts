import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { makeFiles } from '../providers/testing'
import { readTarList, unpackArchive } from './archive'
import { checkEntries } from './limits'
import { checkPath } from './names'
import { makeZip, type ZipFile } from './test-zip'

async function unpack(files: ZipFile[] | Buffer, name = 'mod.zip') {
  const root = await makeFiles({})
  await writeFile(join(root, name), Buffer.isBuffer(files) ? files : makeZip(files))
  const result = await unpackArchive(join(root, name), join(root, 'work')).catch((error: Error) => error.message)
  return { root, result, names: typeof result === 'string' ? result : result.files.map(({ path }) => path), written: await readdir(join(root, 'work/files'), { recursive: true }).catch(() => []) }
}

it('unpacks a .zip and gives its files', async () => {
  const { root, names, result } = await unpack([{ name: 'Mod/' }, { name: 'Mod/a.txt', text: 'one'.repeat(999) }, { name: 'Mod/sub/ünï 日本.txt', text: 'two', stored: true }, { name: 'Mod/empty.txt' }])
  expect(names).toEqual(['Mod\\a.txt', 'Mod\\empty.txt', 'Mod\\sub\\ünï 日本.txt'])
  expect(await readFile(join(root, 'work/files/Mod/a.txt'), 'utf8')).toBe('one'.repeat(999))
  expect(result).toMatchObject({ files: [{ bytes: 2997 }, { bytes: 0 }, { bytes: 3, hash: '3fc4ccfe745870e2c0d99f71f30ff0656c8dedd41cc1d7d3d376b0dbe685e2f3' }] })
})

it('refuses names that lead somewhere else or that Windows reads in another way', async () => {
  for (const name of ['../evil.txt', 'a/../../evil.txt', '..\\evil.txt', '/evil.txt', '\\\\server\\share\\x', 'C:/evil.txt', 'c:evil.txt', 'a.txt:hidden', 'a/CON', 'nul.txt', 'com1.log', 'LPT9', 'COM¹.txt', 'a./b.txt', 'a /b.txt', 'end.', 'what?.txt', 'line\nbreak', '\0', `${'a/'.repeat(50)}b`, 'x'.repeat(300)]) {
    expect(checkPath(name), name).toHaveProperty('problem')
    const { names, written } = await unpack([{ name: 'good.txt', text: 'x' }, { name, text: 'x' }])
    expect(names, name).toEqual(expect.any(String))
    // Nothing at all is written once one name is bad.
    expect(written, name).toEqual([])
  }
  expect(checkPath('./a//b.txt')).toEqual({ path: 'a\\b.txt' })
  expect(checkPath('console.txt')).toEqual({ path: 'console.txt' })
})

it('refuses links, passwords, two files with one name and content that is not as the list says', async () => {
  const bad: [ZipFile[], RegExp][] = [
    [[{ name: 'link', text: 'C:\\Windows', says: { system: 3, attributes: 0xa1ff0000 } }], /link to another place/],
    [[{ name: 'link', says: { attributes: 0x400 } }], /link to another place/],
    [[{ name: 'pipe', says: { system: 3, attributes: 0x11ff0000 } }], /not a file/],
    [[{ name: 'a', says: { flags: 1 } }], /password/],
    [[{ name: 'a', says: { method: 14 } }], /cannot read/],
    [[{ name: 'a.txt', text: '1' }, { name: 'A.TXT', text: '2' }], /twice/],
    [[{ name: 'a', text: '1' }, { name: 'a/b', text: '2' }], /same name/],
    [[{ name: 'a', text: 'x'.repeat(5000), says: { bytes: 10 } }], /damaged/],
    [[{ name: 'a', text: 'abc', says: { bytes: 10 } }], /damaged/],
    [[{ name: 'a', text: 'abc', says: { crc: 1 } }], /damaged/],
    [[{ name: 'only/' }], /no files/],
    [[{ name: 'EasyAntiCheat/settings.json', text: '{}' }], /anti-cheat/],
    [[{ name: 'steam_api64.dll', text: 'x' }], /check a game/]
  ]
  for (const [files, why] of bad) expect((await unpack(files)).result, why.source).toMatch(why)
})

it('refuses what is no archive, a damaged one and .rar', async () => {
  const zip = makeZip([{ name: 'a.txt', text: 'hello' }])
  expect((await unpack(Buffer.from('not an archive'))).result).toMatch(/damaged/)
  expect((await unpack(Buffer.alloc(0))).result).toMatch(/damaged/)
  expect((await unpack(zip.subarray(0, zip.length - 5))).result).toMatch(/damaged/)
  expect((await unpack(zip.subarray(10))).result).toMatch(/damaged/)
  expect((await unpack(zip, 'mod.7z')).result).toMatch(/not a \.7z/)
  expect((await unpack(zip, 'mod.rar')).result).toMatch(/\.rar/)
  expect((await unpack(zip, 'mod.exe')).result).toMatch(/Choose a \.zip/)
})

it('refuses archives that unpack to far too much, before unpacking', () => {
  const entry = (bytes: number) => [{ name: 'a', bytes, isFolder: false }]
  expect(() => checkEntries(entry(2 * 1024 ** 3), 1024 ** 2)).toThrow(/far more/)
  expect(() => checkEntries(entry(100 * 1024 ** 3), 90 * 1024 ** 3)).toThrow(/far more/)
  expect(checkEntries(entry(2 * 1024 ** 3), 1024 ** 3).size).toBe(1)
  expect(() => checkEntries(Array.from({ length: 30_001 }, (_, i) => ({ name: `${i}`, bytes: 1, isFolder: false })), 1e6)).toThrow(/30,000/)
})

it('reads the list of tar.exe, and refuses a link in it', () => {
  expect(readTarList('drwxrwxrwx  0 0      0           0 Dec 26 11:02 Mod/\r\n-rw-rw-rw-  0 0      0        1234 Dec 26  2024 Mod/a b.txt\r\n')).toEqual([{ name: 'Mod/', bytes: 0, isFolder: true }, { name: 'Mod/a b.txt', bytes: 1234, isFolder: false }])
  expect(() => readTarList('lrwxrwxrwx  0 0 0 0 Dec 26 11:02 x -> C:/Windows')).toThrow(/link/)
  expect(() => readTarList('something else')).toThrow(/could not list/)
})

const TAR = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/tar.exe')
it.runIf(existsSync(TAR))('unpacks a .7z with what Windows has', async () => {
  const root = await makeFiles({ 'in/Mod/a.txt': 'one', 'in/Mod/sub/b.dll': 'two' })
  execFileSync(TAR, ['--format', '7zip', '-cf', '../mod.7z', 'Mod'], { cwd: join(root, 'in') })
  await mkdir(join(root, 'work'))
  const { files } = await unpackArchive(join(root, 'mod.7z'), join(root, 'work'))
  expect(files.map(({ path, bytes }) => [path, bytes])).toEqual([['Mod\\a.txt', 3], ['Mod\\sub\\b.dll', 3]])
  await writeFile(join(root, 'bad.7z'), (await readFile(join(root, 'mod.7z'))).subarray(0, 60))
  await expect(unpackArchive(join(root, 'bad.7z'), join(root, 'work2'))).rejects.toThrow(/Windows could not unpack/)
})
