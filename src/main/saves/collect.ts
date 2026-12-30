import { createHash } from 'node:crypto'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { SavePlace } from '../../shared/saves'
import { isSafePath } from '../mods/names'
import { isMissing } from '../providers/system'
import { samePath } from '../storage/steam-leftovers'
import type { Found } from './finder'
import { isNeverCopied } from './rules'

/** Lists the files of a place for saves. Reads no file. */

export interface SaveEntry {
  /** From the folder of the place. */
  path: string
  bytes: number
  mtime: number
}

export interface Collected {
  /** The folder that the paths of the entries start from. */
  root: string
  entries: SaveEntry[]
  bytes: number
  /** How many files stay out on purpose. */
  left: number
  /** Files and folders that could not be looked at. */
  missed: string[]
  problem?: NonNullable<SavePlace['problem']>
}

/** A backup never holds more. */
export const MOST_FILES = 20_000
export const MOST_BYTES = 2 * 1024 ** 3
/** For places that were only guessed. */
const LARGE_FILES = 5_000
const LARGE_BYTES = 300 * 1024 * 1024
const DEEPEST = 20

/** `rest`: called often, to stop or wait. */
export async function collect({ path, is, names, from }: Pick<Found, 'path' | 'is' | 'names' | 'from'>, ignored: (path: string) => boolean, rest: () => Promise<void> = async () => undefined): Promise<Collected> {
  const isOne = is === 'file'
  const root = isOne ? win32.dirname(path) : path
  const result: Collected = { root, entries: [], bytes: 0, left: 0, missed: [] }
  if (is === 'registry') return result
  try {
    if (!samePath(await realpath(root), root)) return { ...result, problem: 'link' }
    if (!isOne && !(await lstat(root)).isDirectory()) return { ...result, problem: 'missing' }
  } catch (error) {
    return { ...result, problem: isMissing(error) ? 'missing' : 'unreadable' }
  }
  const add = async (inner: string): Promise<void> => {
    if (isNeverCopied(inner) || ignored(inner)) return void result.left++
    try {
      const info = await lstat(win32.join(root, inner))
      if (!info.isFile()) return void result.left++
      if (!isSafePath(inner)) return void result.missed.push(inner)
      result.entries.push({ path: inner, bytes: info.size, mtime: Math.round(info.mtimeMs) })
      result.bytes += info.size
    } catch (error) {
      if (!isMissing(error)) result.missed.push(inner)
    }
  }
  const isFull = (): boolean => result.entries.length > MOST_FILES || result.bytes > MOST_BYTES

  if (is !== 'folder') {
    for (const inner of isOne ? [win32.basename(path)] : (names ?? [])) await add(inner)
    if (isOne && result.entries.length === 0 && result.missed.length === 0) result.problem = 'missing'
  } else {
    const folders = ['']
    for (const folder of folders) {
      await rest()
      let list
      try {
        list = await readdir(win32.join(root, folder), { withFileTypes: true })
      } catch (error) {
        if (folder === '') return { ...result, problem: 'unreadable' }
        if (!isMissing(error)) result.missed.push(folder)
        continue
      }
      for (const entry of list) {
        const inner = win32.join(folder, entry.name)
        if (entry.isDirectory()) {
          if (isNeverCopied(`${inner}\\x`) || ignored(inner)) result.left++
          else if (inner.split('\\').length > DEEPEST) result.missed.push(inner)
          else folders.push(inner)
        } else await add(inner)
        if (isFull()) return { ...result, problem: 'most' }
      }
    }
  }
  if (isFull()) result.problem = 'most'
  else if (from === 'name' && (result.entries.length > LARGE_FILES || result.bytes > LARGE_BYTES)) result.problem = 'large'
  return result
}

/** Changes when a file comes, goes or is written. */
export function printOf(places: { key: string; collected: Pick<Collected, 'entries'> }[], more: string[] = []): string {
  const lines = places.flatMap(({ key, collected }) => collected.entries.map(({ path, bytes, mtime }) => `${key}|${path}|${bytes}|${mtime}`))
  return createHash('sha256').update([...lines, ...more].sort().join('\n')).digest('hex').slice(0, 32)
}
