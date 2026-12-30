import type { OwnMod } from '../../shared/mods'
import { isModId } from '../../shared/mods'
import { asCount, asObject } from '../providers/system'
import type { Content, Step } from './files'
import { isSafePath, keyOf } from './names'

/** What the app has saved about mods. Everything here ends up in paths, so nothing is used that does not fit. */

export interface ModFile {
  /** From the folder of the game. */
  path: string
  bytes: number
  hash: string
}

export interface SavedMod {
  id: string
  name: string
  file: string
  addedAt: number
  on: boolean
  /** The folder with the app's copy, in the game's part of the app's folder. Its files are in there as they are in the game. */
  folder: string
  into: string
  files: ModFile[]
}

/** A file of a mod that is in the game now. */
export interface Placed {
  path: string
  mod: string
  content: Content
  /** What the game had there. Missing when there was nothing. */
  original?: Content
  /** When the file was last changed, to see at a glance whether something else has changed it. */
  mtime: number
}

export interface SavedGame {
  title: string
  /** The folder of the game, as it was at the last change. */
  root: string
  /** Its part of the app's folder. */
  folder: string
  /** The last one wins. */
  mods: SavedMod[]
  placed: Placed[]
  /** Folders in the game that the app made. */
  folders: string[]
  sets: { id: string; name: string; mods: { id: string; on: boolean }[] }[]
  /** Written before the first file is changed, and gone after the last. Whatever is still here was cut short. */
  work?: { steps: Step[]; folders: string[] }
}

/** By the id of the game. */
export type SavedMods = Record<string, SavedGame>

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 400
const isContent = (value: unknown): boolean => {
  const { hash, bytes, at } = asObject(value)
  return typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash) && asCount(bytes) !== undefined && isSafePath(at)
}
const isList = (value: unknown, check: (one: Record<string, unknown>) => boolean): boolean => Array.isArray(value) && value.every((one) => check(asObject(one)))
const isStep = ({ path, before, after }: Record<string, unknown>): boolean => isSafePath(path) && (before === undefined || isContent(before)) && (after === undefined || isContent(after))
const arePaths = (value: unknown): boolean => Array.isArray(value) && value.every(isSafePath)

function isGame({ title, root, folder, mods, placed, folders, sets, work }: Record<string, unknown>): boolean {
  return isText(title) && isText(root) && /^[a-z]:\\/i.test(root) && isSafePath(folder) && !folder.includes('\\') && arePaths(folders)
    && isList(mods, (mod) => isModId(mod.id) && isText(mod.name) && isText(mod.file) && asCount(mod.addedAt) !== undefined && typeof mod.on === 'boolean' && isSafePath(mod.folder) && (mod.into === '' || isSafePath(mod.into))
      && isList(mod.files, ({ path, bytes, hash }) => isSafePath(path) && isContent({ hash, bytes, at: path })))
    && isList(placed, (one) => isStep({ path: one.path, before: one.original, after: one.content }) && one.content !== undefined && isModId(one.mod) && typeof one.mtime === 'number')
    && isList(sets, (set) => isModId(set.id) && isText(set.name) && isList(set.mods, ({ id, on }) => isModId(id) && typeof on === 'boolean'))
    && (work === undefined || (isList(asObject(work).steps, isStep) && arePaths(asObject(work).folders)))
}

export const parseSavedMods = (raw: unknown): SavedMods | undefined =>
  raw === asObject(raw) && Object.values(asObject(raw)).every((game) => isGame(asObject(game))) ? (raw as SavedMods) : undefined

export const contentOf = (mod: SavedMod, { path, hash, bytes }: ModFile): Content => ({ hash, bytes, at: `${mod.folder}\\${path}` })

/** Which mod each file comes from while these mods are on. */
export function winners(mods: SavedMod[]): Map<string, { path: string; mod: string; content: Content }> {
  return new Map(mods.filter(({ on }) => on).flatMap((mod) => mod.files.map((file) => [keyOf(file.path), { path: file.path, mod: mod.id, content: contentOf(mod, file) }] as const)))
}

/** The other mods with some of the same files. */
export function sharesOf(mods: SavedMod[]): Map<string, OwnMod['shares']> {
  const files = mods.map((mod) => new Set(mod.files.map(({ path }) => keyOf(path))))
  return new Map(mods.map((mod, i) => [mod.id, mods.flatMap((other, j) => {
    const count = i === j ? 0 : [...files[i]!].filter((path) => files[j]!.has(path)).length
    return count === 0 ? [] : [{ name: other.name, files: count, wins: i > j, on: other.on }]
  })]))
}
