import { mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { makeFiles as makeTemporary } from '../providers/testing'
import { findSteamLeftovers, isPlainFolder, readLibraryList, usedFolder } from './steam-leftovers'

/** Windows can name the temporary folder in a short way, which counts as a link. */
const makeFiles = async (files: Record<string, string>) => realpath(await makeTemporary(files))
const manifest = (id: number, folder: string, flags = 4) => `"AppState" { "appid" "${id}" "name" "Game ${id}" "installdir" "${folder.replaceAll('\\', '\\\\')}" "StateFlags" "${flags}" }`
const libraries = (...all: [root: string, ...apps: number[]][]) =>
  `"libraryfolders" { ${all.map(([root, ...apps], i) => `"${i}" { "path" "${root.replaceAll('\\', '\\\\')}" "apps" { ${apps.map((id) => `"${id}" "1"`).join(' ')} } }`).join(' ')} }`

/** A Steam with one library, whose list of libraries names the real folder. */
async function makeSteam(files: Record<string, string>, more: [root: string, ...apps: number[]][] = []): Promise<string> {
  const root = await makeFiles(files)
  const list = join(root, 'steamapps', 'libraryfolders.vdf')
  await mkdir(join(root, 'steamapps'), { recursive: true })
  await writeFile(list, libraries([root], ...more))
  return root
}
const names = async (root: string, inUse: string[] = []) => (await findSteamLeftovers(root, inUse)).found.map(({ kind, name }) => `${kind} ${name}`).sort()

it('lists folders that no manifest names, and what Steam keeps for games that are gone', async () => {
  const root = await makeSteam({
    'steamapps/appmanifest_10.acf': manifest(10, 'Quiet Harbour'),
    // Still being installed, and waiting for an update.
    'steamapps/appmanifest_20.acf': manifest(20, 'night train', 1026),
    'steamapps/common/Quiet Harbour/a.exe': 'x',
    'steamapps/common/Night Train/a.exe': 'x',
    'steamapps/common/Old Game/save.dat': 'x',
    'steamapps/common/readme.txt': 'not a folder',
    'steamapps/shadercache/10/a': 'x',
    'steamapps/shadercache/30/a': 'x',
    'steamapps/downloading/20/a': 'x',
    'steamapps/downloading/40/a': 'x',
    'steamapps/downloading/state_40_40.patch': 'x'
  })
  expect(await names(root)).toEqual(['download 40', 'folder Old Game', 'shaders 30'])
})

it('leaves out what it cannot be sure of', async () => {
  const root = await makeSteam({
    'steamapps/appmanifest_10.acf': manifest(10, 'Quiet Harbour'),
    'steamapps/common/Steam Controller Configs/1/a.vdf': 'x',
    'steamapps/common/Steamworks Shared/a': 'x',
    'steamapps/common/_backup/a': 'x',
    'steamapps/common/Added Game/bin/game.exe': 'x',
    // A program that the user added to Steam, and names that are no number of a game.
    'steamapps/shadercache/2789567361/a': 'x',
    'steamapps/shadercache/0/a': 'x',
    'steamapps/shadercache/notes/a': 'x'
  })
  expect(await names(root, [join(root, 'steamapps/common/added game/bin/game.exe')])).toEqual([])
})

it('lists no folders when a manifest cannot be read, because one of them could be its game', async () => {
  for (const [file, text] of [['appmanifest_10.acf', '"AppState" { "appid" "10" "installdir" "Quiet'], ['appmanifest_10.acf', '"AppState" { "appid" "10" }'], ['appmanifest_10.acf', manifest(10, '..')], ['appmanifest_10.acf.tmp', manifest(10, 'Quiet Harbour')]] as const) {
    const root = await makeSteam({ [`steamapps/${file}`]: text, 'steamapps/common/Quiet Harbour/a': 'x', 'steamapps/shadercache/10/a': 'x', 'steamapps/shadercache/30/a': 'x' })
    const { found, problems } = await findSteamLeftovers(root, [])
    expect(found.map(({ name }) => name)).toEqual(['30'])
    expect(problems).toEqual([expect.stringContaining('could not be read')])
  }
})

it('searches nothing without the list of libraries, and nothing without Steam', async () => {
  const root = await makeFiles({ 'steamapps/common/Old Game/a': 'x', 'steamapps/libraryfolders.vdf': '"libraryfolders" {' })
  expect(await findSteamLeftovers(root, [])).toMatchObject({ found: [], searched: 0, problems: [expect.stringContaining('could not be read')] })
  expect(await findSteamLeftovers(undefined, [])).toEqual({ found: [], searched: 0, problems: [], libraries: [] })
})

it('knows the games of a library that is not there now, or lists no caches', async () => {
  const files = { 'steamapps/shadercache/30/a': 'x', 'steamapps/shadercache/50/a': 'x', 'steamapps/common/Old Game/a': 'x' }
  const gone = join(await makeFiles({}), 'gone')
  const root = await makeSteam(files, [[gone, 50]])
  const { found, problems } = await findSteamLeftovers(root, [])
  expect(found.map(({ name }) => name)).toEqual(['Old Game', '30'])
  expect(problems).toEqual([expect.stringContaining('is not there now')])

  await writeFile(join(root, 'steamapps/libraryfolders.vdf'), `"LibraryFolders" { "TimeNextStatsReport" "1" "1" "${gone.replaceAll('\\', '\\\\')}" }`)
  expect(await names(root)).toEqual(['folder Old Game'])
})

it('says where Steam uses another copy', async () => {
  const other = await makeFiles({ 'steamapps/appmanifest_10.acf': manifest(10, 'Quiet Harbour'), 'steamapps/common/Quiet Harbour/a': 'x' })
  const root = await makeSteam({ 'steamapps/common/Quiet Harbour/a': 'x' }, [[other, 10]])
  expect((await findSteamLeftovers(root, [])).found).toMatchObject([{ name: 'Quiet Harbour', usedOn: other[0]!.toUpperCase(), path: join(root, 'steamapps/common/Quiet Harbour') }])
})

it('never follows or lists a link', async () => {
  const elsewhere = await makeFiles({ 'Holiday Photos/a.jpg': 'x' })
  const root = await makeSteam({ 'steamapps/common/Old Game/a': 'x', 'steamapps/shadercache/30/a': 'x' })
  const common = join(root, 'steamapps/common')
  await symlink(join(elsewhere, 'Holiday Photos'), join(common, 'Linked'), 'junction')
  expect(await names(root)).toEqual(['folder Old Game', 'shaders 30'])
  expect(await isPlainFolder(common, 'Linked')).toBe(false)
  expect(await isPlainFolder(common, 'Old Game')).toBe(true)
  for (const name of ['..', '.', '', '..\\common', 'Old Game\\..\\Old Game', 'Gone']) expect(await isPlainFolder(common, name), name).toBe(false)

  // The whole folder is somewhere else now, among things that are not Steam's.
  await rm(common, { recursive: true })
  await symlink(elsewhere, common, 'junction')
  const { found, problems } = await findSteamLeftovers(root, [])
  expect(found.map(({ name }) => name)).toEqual(['30'])
  expect(problems).toEqual([expect.stringContaining('is a link')])
})

it('reads odd folder names in manifests', () => {
  expect(['Half-Life 2\\hl2', 'D:\\Steam\\steamapps\\common\\Portal', '.\\Portal', 'Portal ', 'Portal/', '', '..\\x', 'C:'].map(usedFolder)).toEqual(['half-life 2', 'portal', 'portal', 'portal', 'portal', undefined, undefined, undefined])
  expect(readLibraryList('"LibraryFolders" { "TimeNextStatsReport" "123" "1" "E:\\\\Games" "2" { "path" "\\\\\\\\server\\\\x" } }')).toEqual([{ root: 'E:\\Games' }])
})
