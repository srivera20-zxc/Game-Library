import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, open, rm, type FileHandle } from 'node:fs/promises'
import { win32 } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { FROM_TEXT, MOST_LABEL, MOST_NOTE, SAVE_KINDS, type BackupPlace, type PlaceFrom, type PlaceIs, type SaveKind } from '../../shared/saves'
import { isGameId } from '../ids'
import { BadArchive } from '../mods/limits'
import { foldersOf, isSafePath, keyOf } from '../mods/names'
import { listZip, packedOf, readEntry, type ZipEntry } from '../mods/zip'
import { asCount, asObject } from '../providers/system'
import { MOST_BYTES, MOST_FILES, type SaveEntry } from './collect'
import { isNeverCopied } from './rules'
import { ZipWriter } from './zip-writer'

/**
 * One backup is one .zip file. A list inside it says which game it is of, when it was made and what each file has to be.
 * Others can write to the folder with backups, so nothing in one is trusted, and it never says where to put something.
 */

/** The user can read why. */
export class BadBackup extends Error {}
/** The file changed while it was read. */
class Moved extends Error {}

const MARK = 'game-library-saves'
const LIST = 'game-library-backup.json'
export const REG_FILE = 'registry.reg'
/** Windows says of a smaller file that it takes no space, also when it is there. See `isAway`. */
const SMALLEST = 4096
const MOST_LIST_BYTES = 16 * 1024 * 1024
const MOST_PLACES = 50
const MOST_PACKED = 4 * 1024 ** 3 - 1
const TRIES = 3

export interface BackupHead {
  id: string
  game: { id: string; title: string; system?: string }
  at: number
  kind: SaveKind
  note?: string
}
export interface ManifestPlace {
  key: string
  label: string
  is: PlaceIs
  from: PlaceFrom
}
export interface ManifestFile extends SaveEntry {
  place: number
  hash: string
}
export interface Manifest extends BackupHead {
  places: ManifestPlace[]
  files: ManifestFile[]
  missed: string[]
  left: number
}

/** The same for the same saves, whenever they were copied. */
export function digestOf({ places, files }: Pick<Manifest, 'places' | 'files'>): string {
  return createHash('sha256').update(files.map(({ place, path, hash }) => `${places[place]!.key}|${path}|${hash}`).sort().join('\n')).digest('hex')
}

// Writing

export interface Source extends ManifestPlace {
  root: string
  entries: SaveEntry[]
  /** For what does not come from files. */
  text?: string
}

/** Copies the files of all places into a new file at `to`. `rest`: called often; stops everything when it rejects. */
export async function writeBackup(to: string, head: BackupHead, sources: Source[], already: { missed: string[]; left: number }, onDone: (files: number) => void, rest: () => Promise<void>): Promise<Manifest> {
  const manifest: Manifest = { ...head, places: sources.map(({ key, label, is, from }) => ({ key, label, is, from })), files: [], missed: [...already.missed], left: already.left }
  await writeNew(to, async (zip) => {
    let done = 0
    for (const [place, { root, entries, text }] of sources.entries()) {
      if (text !== undefined) {
        const [content, mtime] = [Buffer.from(text), head.at]
        manifest.files.push({ place, path: REG_FILE, mtime, ...(await zip.add(nameIn(place, REG_FILE), [content], mtime)) })
      }
      for (const { path } of entries) {
        await rest()
        const copied = await copyIn(zip, nameIn(place, path), win32.join(root, path), rest)
        if (copied) manifest.files.push({ place, path, ...copied })
        else manifest.missed.push(path)
        onDone(++done)
      }
    }
    if (manifest.files.length === 0) throw new BadBackup('None of the files could be read. Close the programs that use them, and try again.')
    await addList(zip, { format: MARK, version: 1, ...manifest }, head.at)
  })
  return manifest
}

/** Leaves nothing behind when `write` fails. */
async function writeNew(to: string, write: (zip: ZipWriter) => Promise<void>): Promise<void> {
  await mkdir(win32.dirname(to), { recursive: true })
  const file = await open(to, 'wx')
  let isDone = false
  try {
    const zip = new ZipWriter(file)
    await write(zip)
    await zip.finish()
    isDone = true
  } finally {
    await file.close()
    if (!isDone) await rm(to, { force: true }).catch(() => undefined)
  }
}

async function addList(zip: ZipWriter, list: object, at: number): Promise<void> {
  const text = Buffer.from(JSON.stringify(list, undefined, 1))
  await zip.add(LIST, [text, Buffer.alloc(Math.max(0, SMALLEST - text.length), 0x20)], at, false)
}

/**
 * Writes the backup at `from` with this note, or without one, into a new file at `to`, and reads all of that before it counts.
 * Finds each file as a restore does and copies it as it is packed, so it does not matter which program wrote the .zip file.
 */
export async function writeWithNote(from: string, to: string, note: string | undefined, onDone: () => void, rest: () => Promise<void>): Promise<Manifest> {
  const before = await openBackup(from, async ({ file, size, list, manifest, entryOf }) => {
    async function* packed(entry: ZipEntry): AsyncGenerator<Buffer> {
      for await (const chunk of packedOf(file, size, entry)) {
        await rest()
        yield chunk
      }
    }
    await writeNew(to, async (zip) => {
      for (const one of manifest.files) {
        const entry = entryOf(one)
        await zip.copy(nameIn(one.place, one.path), packed(entry), entry, one.mtime)
        onDone()
      }
      await addList(zip, withNote(list, note), manifest.at)
    })
    return manifest
  })
  const after = await checkBackup(to, rest, onDone)
  if (!isDeepStrictEqual(after, withNote(before, note))) throw damaged()
  return after
}

function withNote<T extends { note?: unknown }>({ note: _, ...others }: T, note: string | undefined): object {
  return { ...others, ...(note && { note }) }
}

const nameIn = (place: number, path: string): string => `files/${place + 1}/${path.replaceAll('\\', '/')}`

/** undefined when the file is gone, locked, or keeps changing. */
async function copyIn(zip: ZipWriter, name: string, from: string, rest: () => Promise<void>): Promise<{ bytes: number; mtime: number; hash: string } | undefined> {
  for (let attempt = 1; ; attempt++) {
    try {
      const before = await lstat(from)
      if (!before.isFile() || before.size > MOST_BYTES) return undefined
      async function* chunks(): AsyncGenerator<Buffer> {
        for await (const chunk of createReadStream(from, { highWaterMark: 1024 * 1024 })) {
          await rest()
          yield chunk
        }
        const after = await lstat(from)
        if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Moved()
      }
      const { bytes, hash } = await zip.add(name, chunks(), before.mtimeMs)
      if (bytes !== before.size) throw new Moved()
      return { bytes, hash, mtime: Math.round(before.mtimeMs) }
    } catch (error) {
      // Anything without a code of Windows is a reason to stop, such as a game that was opened.
      if (!(error instanceof Moved) && !(error as NodeJS.ErrnoException).code) throw error
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw error
      if (attempt === TRIES) return undefined
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt))
    }
  }
}

// Reading

const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value !== '' && value.length <= most && !/[\x00-\x1f]/.test(value)
const damaged = (): BadBackup => new BadBackup('This backup is damaged or not complete.')

export function parseManifest(raw: unknown): Manifest {
  const one = asObject(raw)
  if (one.format !== MARK) throw new BadBackup('This file is not a backup from Game Library.')
  if (one.version !== 1) throw new BadBackup('This backup was made by a newer version of Game Library. Update the app to use it.')
  const { id, at, kind, note, places, files, missed, left } = one
  const game = asObject(one.game)
  const isPlace = (place: Record<string, unknown>): boolean => isText(place.key, 400) && isText(place.label, MOST_LABEL * 2) && ['folder', 'file', 'files', 'registry'].includes(place.is as string) && Object.hasOwn(FROM_TEXT, String(place.from))
  if (typeof id !== 'string' || !/^[0-9a-f]{12}$/.test(id) || !isGameId(game.id) || !isText(game.title, 300) || (game.system !== undefined && !isText(game.system, 100))) throw damaged()
  if (!isTime(at) || !SAVE_KINDS.includes(kind as SaveKind) || (note !== undefined && !isText(note, MOST_NOTE)) || asCount(left) === undefined) throw damaged()
  if (!Array.isArray(places) || places.length === 0 || places.length > MOST_PLACES || !places.every((place) => isPlace(asObject(place)))) throw damaged()
  if (!Array.isArray(missed) || missed.length > MOST_FILES || !missed.every((path) => typeof path === 'string' && path.length <= 1000)) throw damaged()
  if (!Array.isArray(files) || files.length === 0 || files.length > MOST_FILES + 1) throw damaged()
  const [names, folders] = [new Set<string>(), new Set<string>()]
  let bytes = 0
  for (const file of files.map(asObject)) {
    const place = asObject(places[file.place as number])
    if (!isSafePath(file.path) || asCount(file.bytes) === undefined || !Number.isInteger(file.bytes) || !isTime(file.mtime) || typeof file.hash !== 'string' || !/^[0-9a-f]{64}$/.test(file.hash) || !place.key) throw damaged()
    if (place.is === 'registry' ? file.path !== REG_FILE : isNeverCopied(file.path)) throw new BadBackup(`This backup holds “${file.path}”, which is no save. The app does not use it.`)
    const name = keyOf(`${file.place as number}\\${file.path}`)
    if (names.has(name)) throw damaged()
    names.add(name)
    for (const folder of foldersOf(name)) folders.add(folder)
    bytes += file.bytes as number
  }
  if ([...names].some((name) => folders.has(name)) || bytes > MOST_BYTES * 1.1) throw damaged()
  return {
    id, at: at as number, kind: kind as SaveKind, ...(note !== undefined && { note: note as string }),
    game: { id: game.id, title: game.title, ...(game.system !== undefined && { system: game.system as string }) },
    places: places.map((place) => ({ key: place.key, label: place.label.slice(0, MOST_LABEL), is: place.is, from: place.from })),
    files: files.map((file) => ({ place: file.place, path: file.path, bytes: file.bytes, mtime: file.mtime, hash: file.hash })),
    missed: missed as string[], left: left as number
  }
}
const isTime = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 8.64e15

interface Opened {
  file: FileHandle
  size: number
  /** As it is in the file. Can have more than this version of the app knows. */
  list: Record<string, unknown>
  manifest: Manifest
  entryOf(file: ManifestFile): ZipEntry
}

/** Opens a backup and holds its files to the list in it, before anything is unpacked. */
export const withBackup = <T>(path: string, use: (manifest: Manifest, read: (file: ManifestFile, take: (chunk: Buffer) => Promise<void> | void) => Promise<void>) => Promise<T>): Promise<T> =>
  openBackup(path, ({ file, size, manifest, entryOf }) => use(manifest, async (one, take) => {
    const hash = createHash('sha256')
    await readEntry(file, size, entryOf(one), (chunk) => {
      hash.update(chunk)
      return take(chunk)
    })
    if (hash.digest('hex') !== one.hash) throw damaged()
  }))

async function openBackup<T>(path: string, use: (opened: Opened) => Promise<T>): Promise<T> {
  const info = await lstat(path)
  if (!info.isFile()) throw new BadBackup('This is not a file.')
  if (info.size > MOST_PACKED) throw damaged()
  const file = await open(path, 'r')
  try {
    const entries = await listZip(file, info.size)
    const byName = new Map(entries.map((entry) => [entry.name, entry]))
    const entry = byName.get(LIST)
    if (!entry) throw new BadBackup('This file is not a backup from Game Library.')
    if (entry.bytes > MOST_LIST_BYTES || byName.size !== entries.length) throw damaged()
    const list = parse(await wholeOf(file, info.size, entry))
    const manifest = parseManifest(list)
    if (entries.length !== manifest.files.length + 1 || manifest.files.some((one) => byName.get(nameIn(one.place, one.path))?.bytes !== one.bytes)) throw damaged()
    return await use({ file, size: info.size, list: asObject(list), manifest, entryOf: (one) => byName.get(nameIn(one.place, one.path))! })
  } catch (error) {
    throw error instanceof BadArchive ? damaged() : error
  } finally {
    await file.close()
  }
}

async function wholeOf(file: FileHandle, size: number, entry: ZipEntry): Promise<string> {
  const parts: Buffer[] = []
  await readEntry(file, size, entry, (chunk) => void parts.push(chunk))
  return Buffer.concat(parts).toString('utf8')
}
function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw damaged()
  }
}

export const readManifest = (path: string): Promise<Manifest> => withBackup(path, async (manifest) => manifest)

/** Reads every file in it. */
export const checkBackup = (path: string, rest: () => Promise<void> = async () => undefined, onDone: () => void = () => undefined): Promise<Manifest> =>
  withBackup(path, async (manifest, read) => {
    for (const file of manifest.files) {
      await rest()
      await read(file, () => undefined)
      onDone()
    }
    return manifest
  })

export const partsOf = ({ places, files }: Pick<Manifest, 'places' | 'files'>): BackupPlace[] =>
  places.map(({ key, label, is, from }, i) => {
    const own = files.filter(({ place }) => place === i)
    return { label, is, from, was: key, files: own.length, bytes: own.reduce((sum, { bytes }) => sum + bytes, 0) }
  })

// Names

const KIND_WORDS: Record<SaveKind, string> = { hand: 'by hand', auto: 'automatic', before: 'before restore' }
const NAME = /^(\d{4})-(\d\d)-(\d\d) (\d\d)\.(\d\d)\.(\d\d) (by hand|automatic|before restore)( kept)? ([0-9a-f]{12})\.zip$/
const two = (value: number): string => String(value).padStart(2, '0')

/** Says enough to list a backup without reading it, which would make a cloud app fetch it. */
export function fileNameOf({ id, at, kind }: Pick<BackupHead, 'id' | 'at' | 'kind'>, isPinned: boolean): string {
  const when = new Date(at)
  return `${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())} ${two(when.getHours())}.${two(when.getMinutes())}.${two(when.getSeconds())} ${KIND_WORDS[kind]}${isPinned ? ' kept' : ''} ${id}.zip`
}

export function readFileName(name: string): (Pick<BackupHead, 'id' | 'at' | 'kind'> & { pinned: boolean }) | undefined {
  const [, year, month, day, hour, minute, second, words, kept, id] = NAME.exec(name) ?? []
  if (!id) return undefined
  const at = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)).getTime()
  return Number.isNaN(at) ? undefined : { id, at, kind: SAVE_KINDS.find((kind) => KIND_WORDS[kind] === words)!, pinned: kept !== undefined }
}

/** Whether only the name of a file is on this PC. Windows says that it takes no space, because a cloud app keeps the rest. */
export const isAway = ({ size, blocks }: { size: number; blocks: number }): boolean => size >= SMALLEST && blocks === 0
