import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { LeftoverKind } from '../../shared/storage'
import { parseSteamManifest } from '../providers/steam'
import { isMissing } from '../providers/system'
import { parseVdf, vdfObject, vdfText } from '../providers/vdf'

/**
 * Finds folders of Steam that no installed game uses. Only reads. A folder is listed only when Steam's own files are
 * complete and say so: anything in doubt is left out, and `problems` says what was not searched.
 */

export interface FoundLeftover {
  id: string
  kind: LeftoverKind
  /** The name of the folder. For shaders and downloads that is Steam's number of the game. */
  name: string
  path: string
  usedOn?: string
}

export interface SteamSearchResult {
  /** The roots of the libraries that Steam lists, also those that are not there now. */
  libraries: string[]
  searched: number
  found: FoundLeftover[]
  problems: string[]
}

interface Library {
  root: string
  steamApps: string
  /** Names in `common` that a game here uses, in lower case. */
  used: Set<string>
  /** Every manifest was read, so `used` is complete. */
  complete: boolean
}

/** Folders in `common` that Steam or the user keeps things in without a manifest. */
const KEPT = /^(?:steam controller configs|steamworks shared|steamworks common.*|steamvr.*|steam linux runtime.*|proton.*|[._$~].*)$/i
/** Steam gives these numbers to programs that the user added, and it has no manifest for those. */
const FIRST_ADDED = 0x80000000
const NOT_A_GAME = /^(?:0|7|228980)$/

const plain = (name: string): string => name.toLowerCase().replace(/[. ]+$/, '')
export const samePath = (a: string, b: string): boolean => win32.normalize(a).toLowerCase().replace(/\\+$/, '') === win32.normalize(b).toLowerCase().replace(/\\+$/, '')
/** Whether `path` is `folder` or in it. */
export const isInside = (path: string, folder: string): boolean => `${win32.normalize(path).toLowerCase()}\\`.startsWith(`${win32.normalize(folder).toLowerCase().replace(/\\+$/, '')}\\`)

const idOf = (kind: LeftoverKind, path: string): string => createHash('sha256').update(`${kind}|${path.toLowerCase()}`).digest('hex').slice(0, 20)

/** A real folder that lies directly under `parent`, with no link on the way to it. */
export async function isPlainFolder(parent: string, name: string): Promise<boolean> {
  const path = win32.join(parent, name)
  if (name !== win32.basename(path) || !samePath(win32.dirname(path), parent)) return false
  try {
    // A junction counts as a symbolic link here.
    return (await lstat(path)).isDirectory() && samePath(await realpath(path), path)
  } catch {
    return false
  }
}

/** The libraries in libraryfolders.vdf. `apps` is missing in files from old versions of Steam. */
export function readLibraryList(text: string): { root: string; apps?: string[] }[] {
  return Object.values(vdfObject(parseVdf(text).libraryfolders)).flatMap((entry) => {
    const path = typeof entry === 'string' ? entry : vdfText(entry?.path)
    if (!path || !/^[a-z]:[\\/]/i.test(path)) return []
    const apps = typeof entry === 'object' && typeof entry.apps === 'object' ? Object.keys(entry.apps) : undefined
    return [{ root: win32.normalize(path), ...(apps && { apps }) }]
  })
}

/** The folder in `common` that a manifest names. Old ones have a whole path, and a few a folder inside the folder. */
export function usedFolder(installDir: string): string | undefined {
  const inside = win32.normalize(installDir).split(/[\\/]+common[\\/]+/i).at(-1)!
  const first = inside.split(/[\\/]/).find((part) => part !== '' && part !== '.')
  return first && first !== '..' && !first.includes(':') ? plain(first) : undefined
}

/** `inUse`: folders and programs of games in the app, which can lie in Steam's folder without Steam knowing them. */
export async function findSteamLeftovers(steamRoot: string | undefined, inUse: string[]): Promise<SteamSearchResult> {
  const result: SteamSearchResult = { libraries: [], searched: 0, found: [], problems: [] }
  if (!steamRoot) return result
  let listed: ReturnType<typeof readLibraryList>
  try {
    listed = readLibraryList(await readFile(win32.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), 'utf8'))
  } catch {
    result.problems.push('Steam’s list of its library folders could not be read, so nothing was searched.')
    return result
  }
  const roots = [...new Map([{ root: win32.normalize(steamRoot) }, ...listed].map(({ root }) => [root.toLowerCase().replace(/\\+$/, ''), root])).values()]
  result.libraries = roots
  /** Every game that Steam has installed or is installing, in any library. */
  const installed = new Set(listed.flatMap(({ apps = [] }) => apps))
  /** Whether `installed` is complete. */
  let known = true
  const libraries: Library[] = []

  for (const root of roots) {
    const steamApps = win32.join(root, 'steamapps')
    const drive = root.slice(0, 2).toUpperCase()
    let files: string[]
    try {
      files = await readdir(steamApps)
    } catch (error) {
      if (!listed.some((one) => samePath(one.root, root) && one.apps)) known = false
      result.problems.push(isMissing(error) ? `The Steam library on ${drive} is not there now, so it was not searched.` : `The Steam library on ${drive} cannot be read, so it was not searched.`)
      continue
    }
    const library: Library = { root, steamApps, used: new Set(), complete: true }
    const manifests = new Set(files.filter((file) => /^appmanifest_\d+\.acf$/i.test(file)).map((file) => file.toLowerCase()))
    for (const file of files) {
      const id = /^appmanifest_(\d+)\./i.exec(file)?.[1]
      if (!id) continue
      installed.add(id)
      if (!manifests.has(file.toLowerCase())) {
        // Steam writes a new copy beside the old one. Without the old one, what it says is not known yet.
        if (!manifests.has(`appmanifest_${id}.acf`)) library.complete = false
        continue
      }
      try {
        const manifest = parseSteamManifest(await readFile(win32.join(steamApps, file), 'utf8'))
        const folder = usedFolder(manifest.installDir)
        installed.add(manifest.appId)
        if (folder) library.used.add(folder)
        else library.complete = false
      } catch {
        library.complete = false
      }
    }
    if (!samePath(await realpath(steamApps).catch(() => ''), steamApps)) {
      result.problems.push(`The Steam library on ${drive} is reached through a link, so it was not searched.`)
      continue
    }
    if (!library.complete) result.problems.push(`One of Steam’s files about its games on ${drive} could not be read. Folders of games there are not listed, because one of them could be in use.`)
    libraries.push(library)
  }
  if (!known) result.problems.push('Shader caches and downloads are not listed, because Steam does not say which games are in the library that is not there.')

  const add = async (kind: LeftoverKind, library: Library, parent: string, wanted: (name: string) => boolean): Promise<void> => {
    let entries
    try {
      if (!samePath(await realpath(parent), parent)) {
        result.problems.push(`${parent} is a link to another place, so it was not searched.`)
        return
      }
      entries = await readdir(parent, { withFileTypes: true })
    } catch (error) {
      if (!isMissing(error)) result.problems.push(`${parent} cannot be read, so it was not searched.`)
      return
    }
    for (const { name } of entries.filter((entry) => entry.isDirectory())) {
      const path = win32.join(parent, name)
      if (!wanted(name) || inUse.some((used) => isInside(used, path)) || !(await isPlainFolder(parent, name))) continue
      const other = kind === 'folder' ? libraries.find((one) => one !== library && one.used.has(plain(name))) : undefined
      result.found.push({ id: idOf(kind, path), kind, name, path, ...(other && { usedOn: other.root[0]!.toUpperCase() }) })
    }
  }
  const isGone = (name: string): boolean => /^[1-9]\d{0,9}$/.test(name) && Number(name) < FIRST_ADDED && !NOT_A_GAME.test(name) && !installed.has(name)
  for (const library of libraries) {
    result.searched++
    if (library.complete) await add('folder', library, win32.join(library.steamApps, 'common'), (name) => !KEPT.test(name) && !library.used.has(plain(name)))
    if (!known) continue
    await add('shaders', library, win32.join(library.steamApps, 'shadercache'), isGone)
    await add('download', library, win32.join(library.steamApps, 'downloading'), isGone)
  }
  return result
}
