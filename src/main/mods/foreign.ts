import type { Stats } from 'node:fs'
import { lstat, mkdir, readdir, rm } from 'node:fs/promises'
import { win32 } from 'node:path'
import { antiCheatIn } from './anti-cheat'
import { CannotChange, checkWay, copyWithHash, inWords } from './files'
import { checkPath, folderName, foldersOf, isLicenceFile, keyOf } from './names'
import type { FoundEntry } from './places'
import type { ModFile, Placed, SavedMod } from './record'

/** Mods that something else put into a game. The app makes a copy of each file first, and from then on they go out and in like its own. */

const MOST_FILES = 30_000

/** Every file of it. Refuses whatever could belong to something else. */
export async function filesOf(root: string, { mod, paths, isFolder }: FoundEntry): Promise<{ path: string; info: Stats }[]> {
  if (mod.why) throw new CannotChange(mod.why)
  const files: { path: string; info: Stats }[] = []
  const folders = isFolder ? [...paths] : []
  const add = async (path: string): Promise<void> => {
    const info = await lstat(win32.join(root, path))
    const checked = checkPath(path)
    if ('problem' in checked || checked.path !== path) throw new CannotChange(`“${path}” has a name that the app cannot use.`)
    if (!info.isFile()) throw new CannotChange(`“${path}” leads to another place through a link, so the app does not touch it.`)
    // Mod managers put links to their own files into games.
    if (info.nlink > 1) throw new CannotChange(`“${path}” is also in another place, as mod managers do it. Change this mod in the app that put it there.`)
    if (antiCheatIn(win32.basename(path)) || isLicenceFile(path)) throw new CannotChange(`“${path}” does not look like a file of a mod, so the app does not touch it.`)
    files.push({ path, info })
    if (files.length > MOST_FILES) throw new CannotChange('This mod has too many files.')
  }
  if (!isFolder) for (const path of paths) await add(path)
  for (const folder of folders) {
    await checkWay(root, `${folder}\\x`)
    for (const entry of await readdir(win32.join(root, folder), { withFileTypes: true })) {
      const path = win32.join(folder, entry.name)
      if (entry.isDirectory()) folders.push(path)
      else await add(path)
    }
  }
  if (files.length === 0) throw new CannotChange('There are no files in this folder.')
  return files
}

/** Copies every file into the app's folder. The game does not change. Gives the mod as the app has it, on, and where its files are. */
export async function copyFound(root: string, vault: string, entry: FoundEntry, files: { path: string; info: Stats }[], id: string, now: number, onDone: (done: number) => void): Promise<{ mod: SavedMod; placed: Placed[]; folders: string[] }> {
  const { mod, isFolder } = entry
  const folder = `mods\\${folderName(mod.name, id)}`
  const list: ModFile[] = []
  const placed: Placed[] = []
  try {
    for (const { path, info } of files) {
      const at = `${folder}\\${path}`
      const target = win32.join(vault, at)
      await mkdir(win32.dirname(target), { recursive: true })
      await checkWay(root, path)
      const { hash, bytes } = await copyWithHash(win32.join(root, path), target).catch((error: unknown) => { throw inWords(error, path) })
      const after = await lstat(win32.join(root, path))
      if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || bytes !== info.size) throw new CannotChange(`“${path}” is being changed right now.`)
      list.push({ path, hash, bytes })
      placed.push({ path, mod: id, content: { hash, bytes, at }, mtime: after.mtimeMs })
      onDone(list.length)
    }
  } catch (error) {
    await rm(win32.join(vault, folder), { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  const above = keyOf(entry.paths[0]!)
  // The folder that mods go to is not part of the mod.
  const folders = isFolder ? [...new Set(files.flatMap(({ path }) => foldersOf(path)))].filter((one) => keyOf(one) === above || keyOf(one).startsWith(`${above}\\`)) : []
  return { mod: { id, name: mod.name.slice(0, 80), file: win32.basename(entry.paths[0]!), addedAt: now, folder, into: mod.from, files: list, on: true }, placed, folders }
}
