import { createHash, type Hash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rename, rm, rmdir } from 'node:fs/promises'
import { win32 } from 'node:path'
import { isMissing } from '../providers/system'
import { samePath } from '../storage/steam-leftovers'
import { antiCheatIn } from './anti-cheat'
import { foldersOf, nameOf, parentOf } from './names'

/** Changes files of a game one at a time. Each change can be done again, or the other way round, wherever the last try stopped. */

/** What a file holds, and where in the app's own folder a copy of it is. */
export interface Content {
  hash: string
  bytes: number
  at: string
}

/** One file of the game, from the folder of the game. Without `before` or `after`, there is no file then. */
export interface Step {
  path: string
  before?: Content
  after?: Content
}

/** The user can read why. */
export class CannotChange extends Error {}
/** The file is neither as it was nor as it should be, so something else has changed it. */
export class ChangedMeanwhile extends CannotChange {}

/** What the app is writing has this at the end of its name until it is complete. */
export const PART = '.game-library-part'

async function hashOf(source: AsyncIterable<Buffer>, hash: Hash = createHash('sha256')): Promise<string> {
  for await (const chunk of source) hash.update(chunk)
  return hash.digest('hex')
}
export const hashFile = (path: string): Promise<string> => hashOf(createReadStream(path, { highWaterMark: 1024 * 1024 }))

/** Copies a file, makes sure that it is on the disk, and gives the hash of what was written. */
export async function copyWithHash(from: string, to: string): Promise<{ hash: string; bytes: number }> {
  const target = await open(to, 'wx')
  const hash = createHash('sha256')
  let bytes = 0
  try {
    for await (const chunk of createReadStream(from, { highWaterMark: 1024 * 1024 })) {
      hash.update(chunk)
      bytes += chunk.length
      await target.writeFile(chunk)
    }
    await target.sync()
  } finally {
    await target.close()
  }
  return { hash: hash.digest('hex'), bytes }
}

/** Makes sure that a path in the game's folder is really there: no link or junction on the way, and no second name for something else. */
export async function checkWay(root: string, path: string): Promise<void> {
  const elsewhere = new CannotChange(`“${path}” leads to another place through a link, so the app does not touch it.`)
  let last = root
  for (const folder of foldersOf(path)) {
    const full = win32.join(root, folder)
    const info = await lstat(full).catch((error: unknown) => {
      if (isMissing(error)) return undefined
      throw error
    })
    if (!info) break
    if (info.isSymbolicLink()) throw elsewhere
    if (!info.isDirectory()) throw new CannotChange(`“${folder}” is a file in the game, and the mod needs a folder of that name.`)
    last = full
  }
  if (!samePath(await realpath(last), last)) throw elsewhere
}

/** What is there now, or undefined for nothing. */
export async function lookAt(root: string, path: string): Promise<{ hash: string; bytes: number; mtime: number } | undefined> {
  await checkWay(root, path)
  const full = win32.join(root, path)
  try {
    const info = await lstat(full)
    if (info.isDirectory()) throw new CannotChange(`“${path}” is a folder in the game, and the mod has a file of that name.`)
    if (!info.isFile() || !samePath(await realpath(full), full)) throw new CannotChange(`“${path}” leads to another place through a link, so the app does not touch it.`)
    return { hash: await hashFile(full), bytes: info.size, mtime: info.mtimeMs }
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }
}

const LOCKED = ['EPERM', 'EACCES', 'EBUSY']

/** Something can hold a new file for a moment, such as a virus scanner. */
async function patiently<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      if (attempt >= 5 || !LOCKED.includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt))
    }
  }
}

/** Takes one file from `from` to `to`. Does nothing when it is there already, and changes nothing that is not as it should be. */
export async function apply(root: string, vault: string, path: string, from: Content | undefined, to: Content | undefined): Promise<void> {
  const now = await lookAt(root, path)
  if (now?.hash === to?.hash) return
  if (now?.hash !== from?.hash) throw new ChangedMeanwhile(`“${path}” was changed by something else in the meantime.`)
  const target = win32.join(root, path)
  try {
    if (!to) return await patiently(() => rm(target))
    await mkdir(win32.dirname(target), { recursive: true })
    const part = `${target}${PART}`
    await rm(part, { force: true })
    try {
      const { hash } = await copyWithHash(win32.join(vault, to.at), part)
      if (hash !== to.hash) throw new CannotChange(`The app’s own copy of “${path}” is damaged.`)
      await checkWay(root, path)
      await patiently(() => rename(part, target))
    } catch (error) {
      await rm(part, { force: true }).catch(() => undefined)
      throw error
    }
  } catch (error) {
    throw inWords(error, path)
  }
}

function inWords(error: unknown, path: string): unknown {
  const { code } = error as NodeJS.ErrnoException
  if (code && LOCKED.includes(code)) return new CannotChange(`Windows did not let the app change “${nameOf(path)}”. Either a program is using it, or the folder of the game is protected.`)
  if (code === 'ENOSPC') return new CannotChange('The drive is full.')
  return error
}

/** Where a copy of a file of the game goes. */
export async function keepCopy(root: string, vault: string, path: string, at: string, expected: string): Promise<Content> {
  const target = win32.join(vault, at)
  await mkdir(win32.dirname(target), { recursive: true })
  const { hash, bytes } = await copyWithHash(win32.join(root, path), target).catch((error: unknown) => { throw inWords(error, path) })
  if (hash !== expected) throw new ChangedMeanwhile(`“${path}” is being changed right now.`)
  return { hash, bytes, at }
}

/** Whether a program runs from this folder. Windows lets nobody open a running program for writing. Nothing is written. */
export async function runsFrom(root: string): Promise<boolean> {
  const folders = ['']
  for (const folder of folders) {
    if (folders.length > 60_000) throw new Error('too many folders')
    for (const entry of await readdir(win32.join(root, folder), { withFileTypes: true })) {
      const path = win32.join(folder, entry.name)
      if (entry.isDirectory()) folders.push(path)
      else if (/\.exe$/i.test(entry.name) && !antiCheatIn(entry.name) && (await isBusy(win32.join(root, path)))) return true
    }
  }
  return false
}
const isBusy = (path: string): Promise<boolean> => open(path, 'r+').then((file) => file.close().then(() => false), (error: NodeJS.ErrnoException) => error.code === 'EBUSY')

/** Which folders have to be made for these files. */
export async function missingFolders(root: string, paths: string[]): Promise<string[]> {
  const known = new Map<string, boolean>()
  for (const path of paths) {
    for (const folder of foldersOf(path)) {
      if (known.has(folder)) continue
      const isThere = known.get(parentOf(folder)) !== false && (await lstat(win32.join(root, folder)).then(() => true, () => false))
      known.set(folder, isThere)
    }
  }
  return [...known].filter(([, isThere]) => !isThere).map(([folder]) => folder)
}

/** Removes folders that the app made, if nothing is in them. */
export async function removeEmpty(root: string, folders: string[]): Promise<void> {
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
    await checkWay(root, `${folder}\\x`).then(() => rmdir(win32.join(root, folder))).catch(() => undefined)
  }
}
