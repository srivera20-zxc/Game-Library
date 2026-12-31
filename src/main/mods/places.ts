import { createHash } from 'node:crypto'
import { lstat, readdir } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { FoundMod, ModPlace } from '../../shared/mods'
import { keyOf, nameOf } from './names'

const SHARED_FOLDER = 'Several mods can have files in this folder, so the app cannot tell which belong together.'
/** Folders of a game that mods usually go to, and what counts as one mod in each. `files`: which files do. Folders always count, unless `only`. `why`: what is there cannot be told apart for sure, so the app only shows it. */
const FOLDERS: { path: string; files: RegExp; only?: true; why?: string }[] = [
  { path: 'BepInEx\\plugins', files: /\.dll$/i },
  { path: 'BepInEx\\patchers', files: /\.dll$/i },
  { path: 'Mods', files: /\.(?:dll|pak|zip|jar|vpk|package)$/i },
  { path: 'QMods', files: /^$/ },
  { path: 'reframework\\plugins', files: /\.dll$/i },
  { path: 'reframework\\autorun', files: /\.lua$/i },
  { path: 'r6\\scripts', files: /\.reds$/i },
  { path: 'red4ext\\plugins', files: /\.dll$/i },
  { path: 'archive\\pc\\mod', files: /\.archive$/i, only: true },
  { path: 'bin\\x64\\plugins\\cyber_engine_tweaks\\mods', files: /^$/ },
  { path: 'nativePC', files: /^$/, why: SHARED_FOLDER },
  // Creations that Bethesda sells start with cc.
  { path: 'Data', files: /^(?!cc).*\.(?:esp|esl)$/i, only: true, why: 'Its other files can be anywhere in the Data folder, so the app cannot tell which belong to it. Turn the plugin itself on and off under Plugin order.' }
]
/** Under `Content\Paks` in games made with Unreal Engine. */
const PAKS = ['~mods', 'LogicMods', 'Mods']
const PAK = /\.pak$/i
const PAK_FILES = /\.(?:pak|ucas|utoc)$/i
/** Words in place of the first letter: files that only say something about a mod. */
const ABOUT = /^(?:readme|license|licence|changelog|credits|icon|preview|manifest)[^\\]*\.(?:txt|md|png|jpg|jpeg|json|rtf|pdf)$/i

export const idOf = (words: string): string => createHash('sha256').update(words.toLowerCase()).digest('hex').slice(0, 12)

export interface Folders {
  /** The folders in the folder of the game, by lower-case name. */
  top: Map<string, string>
  /** The folders of FOLDERS that this game has. */
  mods: string[]
  /** `Project\Content\Paks`, for a game made with Unreal Engine. */
  paks?: string
}

const isFolder = (path: string): Promise<boolean> => lstat(path).then((info) => info.isDirectory(), () => false)

export async function readFolders(root: string): Promise<Folders> {
  const top = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map(({ name }) => name)
  const mods: string[] = []
  for (const { path } of FOLDERS) if (await isFolder(win32.join(root, path))) mods.push(path)
  let paks: string | undefined
  for (const name of ['', ...top]) {
    const path = win32.join(name, 'Content', 'Paks')
    if (name.toLowerCase() !== 'engine' && (await isFolder(win32.join(root, path)))) paks ??= path
  }
  return { top: new Map(top.map((name) => [name.toLowerCase(), name])), mods, ...(paks && { paks }) }
}

/** A mod that something else put there, and what on the disk it is. */
export interface FoundEntry {
  mod: FoundMod
  /** The files or the one folder, from the folder of the game. */
  paths: string[]
  isFolder: boolean
}

/** The folders that hold mods and nothing else of the game. */
export const modFolders = (folders: Folders): string[] => [...FOLDERS.filter(({ path, why }) => !why && folders.mods.includes(path)).map(({ path }) => path), ...(folders.paks ? PAKS.map((name) => win32.join(folders.paks!, name)) : [])]

/** Mods that something else put there. `ours`: whether this app put everything there that has this path or is in it. `manager`: another program that looks after mods here. */
export async function findMods(root: string, folders: Folders, ours: (path: string) => boolean, manager?: string): Promise<FoundEntry[]> {
  const places: typeof FOLDERS = [
    ...FOLDERS.filter(({ path }) => folders.mods.includes(path)),
    ...(folders.paks ? PAKS.map((name) => ({ path: win32.join(folders.paks!, name), files: PAK })) : [])
  ]
  const found: FoundEntry[] = []
  for (const { path, files, only, why } of places) {
    const entries = await readdir(win32.join(root, path), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const off = /\.disabled$/i.test(entry.name)
      const name = off ? entry.name.slice(0, -'.disabled'.length) : entry.name
      const counts = entry.isDirectory() ? !only : entry.isFile() && files.test(name)
      const full = win32.join(path, entry.name)
      if (!counts || ours(full)) continue
      const plain = entry.isFile() ? name.replace(/\.\w+$/, '') : name
      // Newer games of the Unreal Engine have three files for one mod.
      const parts = entry.isFile() && files === PAK ? entries.filter((one) => one.isFile() && /\.(?:pak|ucas|utoc|sig)$/i.test(one.name) && keyOf(one.name.replace(/\.\w+$/, '')) === keyOf(plain)).map((one) => win32.join(path, one.name)) : [full]
      const sizes = entry.isFile() ? await Promise.all(parts.map((one) => lstat(win32.join(root, one)).then(({ size }) => size, () => 0))) : undefined
      const reason = why ?? (off ? 'Something else turned it off by changing its name. Turn it on in the same way.' : manager && `${manager} looks after the mods in this game. Change this one there.`)
      found.push({ mod: { id: idOf(full), name: plain, from: path, ...(sizes && { bytes: sizes.reduce((a, b) => a + b, 0) }), ...(off && { off }), ...(reason && { why: reason }) }, paths: parts, isFolder: entry.isDirectory() })
    }
  }
  return found.sort((a, b) => a.mod.name.localeCompare(b.mod.name, 'en', { sensitivity: 'base' }))
}

/** Folders that say where the rest of an archive goes, because they are the same in every game that uses them. */
const KNOWN_TOPS = ['bepinex', 'melonloader', 'reframework', 'r6', 'red4ext', 'nativepc', 'qmods', 'archive', 'engine']
const BETHESDA = /^(?:meshes|textures|interface|sound|music|strings|skse|f4se|sfse|nvse|obse|seq|video|materials|geometries)$|\.(?:esp|esm|esl|bsa|ba2)$/i
const OWN_NAME = /(?:^|\\)(?:manifest\.json|modinfo\.(?:xml|json)|about\\about\.xml|mod\.json)$/i

/** The one folder that everything in the archive is in. */
export function outerOf(paths: string[]): string | undefined {
  const first = paths[0]?.split('\\')
  return first && first.length > 1 && paths.every((path) => path.startsWith(`${first[0]}\\`)) ? first[0] : undefined
}
export const withoutOuter = (path: string, outer: string | undefined): string => (outer && path.startsWith(`${outer}\\`) ? path.slice(outer.length + 1) : path)

export interface Suggestion {
  places: ModPlace[]
  place: string
  strip: boolean
}

/** Works out where an archive most likely goes. `name`: a folder for it, where every mod has its own. `isExact`: the mod itself says where its files go, so no folder around them is left out. */
export function suggest(paths: string[], folders: Folders, name: string, isExact = false): Suggestion {
  const outer = isExact ? undefined : outerOf(paths)
  const inner = paths.map((path) => withoutOuter(path, outer))
  const isTop = (path: string): boolean => path.includes('\\') && (KNOWN_TOPS.includes(keyOf(path.split('\\')[0]!)) || folders.top.has(keyOf(path.split('\\')[0]!)))
  const files = inner.filter((path) => !ABOUT.test(path))
  const has = (folder: string): boolean => folders.mods.includes(folder)
  const guess = (): { into: string; strip: boolean } => {
    // Its folders are those of the game, with one around them or without.
    if (paths.some(isTop)) return { into: '', strip: false }
    if (folders.top.has('data') && outer && BETHESDA.test(outer)) return { into: 'Data', strip: false }
    if (outer && inner.some(isTop)) return { into: '', strip: true }
    if (folders.paks && files.length > 0 && files.every((path) => PAK_FILES.test(path))) return { into: win32.join(folders.paks, '~mods'), strip: outer !== undefined }
    if (folders.top.has('data') && files.some((path) => BETHESDA.test(path.split('\\')[0]!))) return { into: 'Data', strip: outer !== undefined }
    if (has('Mods') && (paths.some((path) => OWN_NAME.test(path)) || files.every((path) => /\.dll$/i.test(path)))) return { into: outer || paths.length === 1 ? 'Mods' : `Mods\\${name}`, strip: false }
    if (has('BepInEx\\plugins') && files.some((path) => /\.dll$/i.test(path))) return { into: 'BepInEx\\plugins', strip: false }
    return { into: '', strip: outer !== undefined }
  }
  const { into, strip } = guess()
  const others = ['', ...folders.mods.filter((path) => path !== 'Data' || folders.top.has('data')), ...(folders.paks ? [win32.join(folders.paks, '~mods')] : [])]
  const places = [...new Map([into, ...others].map((path) => [idOf(path), path])).entries()].map(([id, path]): ModPlace => ({ id, into: path, ...(path === into && { suggested: true as const }) }))
  return { places, place: idOf(into), strip }
}

/** A name for people, from that of the file: `Better_Boats-1234-1-0-1699999999.zip` is Better Boats. */
export function modName(file: string): string {
  const plain = nameOf(file).replace(/\.\w+$/, '').replace(/(?:-\d+)+$/, '').replace(/[_+]+/g, ' ').replace(/\s+/g, ' ').trim()
  return (plain || 'Mod').slice(0, 80)
}
