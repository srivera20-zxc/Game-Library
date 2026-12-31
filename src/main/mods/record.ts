import { CATEGORY_COLOURS, isModId, MOST_MOD_NOTE, type ModCategory, type ModLogEntry } from '../../shared/mods'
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

/** The file on Nexus Mods that a mod came from. */
export interface NexusSource {
  domain: string
  modId: number
  fileId: number
  version: string
  /** When the author uploaded it. */
  at: number
}

export interface SavedVersion {
  name: string
  file: string
  addedAt: number
  /** The folder with the app's copy, in the game's part of the app's folder. Its files are in there as they are in the game. */
  folder: string
  into: string
  files: ModFile[]
  /** Of the archive, as Nexus Mods uses it to find a file. */
  md5?: string
  nexus?: NexusSource
}

/** What the page of a mod on Nexus Mods says about it. */
export interface Learned {
  category?: string
  needs?: { modId: number; name: string }[]
  /** Versions of the game that it is made for, and those where it does not work. */
  made?: string[]
  broken?: string[]
}

export interface SavedMod extends SavedVersion {
  id: string
  on: boolean
  /** The version before the last update. */
  before?: SavedVersion
  learned?: Learned
  /** The user's own category. */
  category?: string
  notes?: string
  /** The oldest first. */
  log?: { at: number; what: ModLogEntry['what']; version?: string }[]
  /** A file on Nexus Mods that the user does not want as an update. */
  skip?: number
  /** No word about newer versions. */
  quiet?: true
  /** Something else put it into the game, and the app has its files only while it is off. It counts as a mod of the app nowhere. */
  foreign?: true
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

export interface SavedSet {
  id: string
  name: string
  mods: { id: string; on: boolean }[]
  /** Mods of an imported set that are not here yet. `at`: their place in the order. */
  wants?: { at: number; on: boolean; name: string; modId: number; fileId: number }[]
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
  sets: SavedSet[]
  categories?: ModCategory[]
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

export const isDomain = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(value)
/** The number of a game, mod or file on Nexus Mods. */
export const isNumber = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0
const isSource = (value: unknown): boolean => {
  const { domain, modId, fileId, version, at } = asObject(value)
  return isDomain(domain) && isNumber(modId) && isNumber(fileId) && typeof version === 'string' && version.length <= 100 && asCount(at) !== undefined
}
const isShort = (value: unknown, most: number): boolean => typeof value === 'string' && value.length <= most
const areShort = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.every((one) => isShort(one, 200)))
const isLearned = ({ category, needs, made, broken }: Record<string, unknown>): boolean =>
  (category === undefined || isShort(category, 200)) && (needs === undefined || isList(needs, ({ modId, name }) => isNumber(modId) && isShort(name, 200))) && areShort(made) && areShort(broken)
/** What came later, so none of it has to be there. */
const hasGoodExtras = ({ learned, category, notes, log, skip, quiet, foreign }: Record<string, unknown>): boolean =>
  (learned === undefined || isLearned(asObject(learned))) && (category === undefined || isModId(category)) && (notes === undefined || isShort(notes, MOST_MOD_NOTE))
  && (log === undefined || isList(log, ({ at, what, version }) => asCount(at) !== undefined && isShort(what, 20) && (version === undefined || isShort(version, 100))))
  && (skip === undefined || isNumber(skip)) && (quiet === undefined || quiet === true) && (foreign === undefined || foreign === true)
const isWant = ({ at, on, name, modId, fileId }: Record<string, unknown>): boolean => asCount(at) !== undefined && typeof on === 'boolean' && isShort(name, 200) && isNumber(modId) && isNumber(fileId)
const isVersion = (mod: Record<string, unknown>): boolean =>
  isText(mod.name) && isText(mod.file) && asCount(mod.addedAt) !== undefined && isSafePath(mod.folder) && (mod.into === '' || isSafePath(mod.into))
  && (mod.md5 === undefined || (typeof mod.md5 === 'string' && /^[0-9a-f]{32}$/.test(mod.md5))) && (mod.nexus === undefined || isSource(mod.nexus))
  && isList(mod.files, ({ path, bytes, hash }) => isSafePath(path) && isContent({ hash, bytes, at: path }))

function isGame({ title, root, folder, mods, placed, folders, sets, categories, work }: Record<string, unknown>): boolean {
  return isText(title) && isText(root) && /^[a-z]:\\/i.test(root) && isSafePath(folder) && !folder.includes('\\') && arePaths(folders)
    && isList(mods, (mod) => isModId(mod.id) && typeof mod.on === 'boolean' && isVersion(mod) && hasGoodExtras(mod) && (mod.before === undefined || isVersion(asObject(mod.before))))
    && isList(placed, (one) => isStep({ path: one.path, before: one.original, after: one.content }) && one.content !== undefined && isModId(one.mod) && typeof one.mtime === 'number')
    && isList(sets, (set) => isModId(set.id) && isText(set.name) && isList(set.mods, ({ id, on }) => isModId(id) && typeof on === 'boolean') && (set.wants === undefined || isList(set.wants, isWant)))
    && (categories === undefined || isList(categories, ({ id, name, colour }) => isModId(id) && isText(name) && (CATEGORY_COLOURS as readonly unknown[]).includes(colour)))
    && (work === undefined || (isList(asObject(work).steps, isStep) && arePaths(asObject(work).folders)))
}

export const parseSavedMods = (raw: unknown): SavedMods | undefined =>
  raw === asObject(raw) && Object.values(asObject(raw)).every((game) => isGame(asObject(game))) ? (raw as SavedMods) : undefined

export const contentOf = (mod: SavedMod, { path, hash, bytes }: ModFile): Content => ({ hash, bytes, at: `${mod.folder}\\${path}` })

/** Which mod each file comes from while these mods are on. */
export function winners(mods: SavedMod[]): Map<string, { path: string; mod: string; content: Content }> {
  return new Map(mods.filter(({ on }) => on).flatMap((mod) => mod.files.map((file) => [keyOf(file.path), { path: file.path, mod: mod.id, content: contentOf(mod, file) }] as const)))
}

/** The part of a mod that another version takes the place of. */
export const versionOf = ({ name, file, addedAt, folder, into, files, md5, nexus }: SavedVersion): SavedVersion => ({ name, file, addedAt, folder, into, files, ...(md5 && { md5 }), ...(nexus && { nexus }) })
/** The same mod with another version of its files. */
export function withVersion(mod: SavedMod, version: SavedVersion): SavedMod {
  const { md5: _, nexus: __, ...rest } = mod
  return { ...rest, ...version, before: versionOf(mod) }
}

const MOST_LOG = 60
export const logged = (mod: SavedMod, at: number, what: ModLogEntry['what']): SavedMod =>
  ({ ...mod, log: [...(mod.log ?? []), { at, what, ...(mod.nexus?.version && { version: mod.nexus.version }) }].slice(-MOST_LOG) })
