import { lstat, mkdir, open, realpath, rm, utimes } from 'node:fs/promises'
import { win32 } from 'node:path'
import { apply, CannotChange, ChangedMeanwhile, checkWay, keepCopy, lookAt, missingFolders, PART, removeEmpty } from '../mods/files'
import { keyOf } from '../mods/names'
import { samePath } from '../storage/steam-leftovers'
import type { Manifest, ManifestFile } from './backup'
import type { SaveEntry } from './collect'
import type { RestoreStep, RestoreWork } from './record'

/** Puts the files of a backup back. All of it happens or nothing, also when the PC loses power in between. */

/** Where the files of one place of the backup go on this PC, and what is there now. */
export interface Target {
  place: number
  folder: string
  present: SaveEntry[]
}

export interface FileChange {
  place: number
  path: string
  state: 'new' | 'replace' | 'same' | 'extra'
  /** From the backup. */
  file?: ManifestFile
  /** What is there now. */
  now?: { hash: string; mtime: number }
}

/** The nearest folder that is there. The saves can be gone with their folder. */
export async function anchorOf(folder: string): Promise<{ root: string; prefix: string }> {
  for (let root = folder; ; root = win32.dirname(root)) {
    const info = await lstat(root).catch(() => undefined)
    if (info) {
      if (!info.isDirectory() || !samePath(await realpath(root), root)) throw new CannotChange(`${root} leads to another place through a link, so the app does not touch it.`)
      return { root, prefix: win32.relative(root, folder) }
    }
    if (win32.dirname(root) === root) throw new CannotChange(`The drive ${folder.slice(0, 2)} is not there now.`)
  }
}

/** Compares a backup with what is there. Changes nothing. */
export async function compare(files: ManifestFile[], targets: Target[]): Promise<FileChange[]> {
  const changes: FileChange[] = []
  for (const { place, folder, present } of targets) {
    const { root, prefix } = await anchorOf(folder)
    const look = (path: string): ReturnType<typeof lookAt> => lookAt(root, win32.join(prefix, path))
    const own = files.filter((file) => file.place === place)
    for (const file of own) {
      const now = await look(file.path)
      changes.push({ place, path: file.path, file, state: !now ? 'new' : now.hash === file.hash ? 'same' : 'replace', ...(now && { now: { hash: now.hash, mtime: now.mtime } }) })
    }
    const names = new Set(own.map(({ path }) => keyOf(path)))
    for (const { path } of present.filter((one) => !names.has(keyOf(one.path)))) {
      const now = await look(path)
      if (now) changes.push({ place, path, state: 'extra', now: { hash: now.hash, mtime: now.mtime } })
    }
  }
  return changes
}

/** Unpacks what is needed and copies what will be replaced, both into the app's own folder `vault`. Changes no save. */
export async function prepare(changes: FileChange[], targets: Target[], removesExtras: boolean, vault: string, read: (file: ManifestFile, take: (chunk: Buffer) => Promise<void> | void) => Promise<void>, onDone: () => void): Promise<Pick<RestoreWork, 'roots' | 'steps' | 'folders'>> {
  const work: Pick<RestoreWork, 'roots' | 'steps' | 'folders'> = { roots: [], steps: [], folders: [] }
  for (const { place, folder } of targets) {
    const { root, prefix } = await anchorOf(folder)
    const at = work.roots.push(root) - 1
    const steps: RestoreStep[] = []
    for (const { path, state, file, now } of changes.filter((one) => one.place === place)) {
      if (state === 'same' || (state === 'extra' && !removesExtras)) continue
      const target = win32.join(prefix, path)
      const step: RestoreStep = { root: at, path: target }
      if (now) {
        step.before = await keepCopy(root, vault, target, `old\\${place + 1}\\${path}`, now.hash)
        step.was = now.mtime
      }
      if (file && state !== 'extra') {
        const copy = `new\\${place + 1}\\${path}`
        await unpackTo(win32.join(vault, copy), (take) => read(file, take))
        step.after = { hash: file.hash, bytes: file.bytes, at: copy }
        step.mtime = file.mtime
      }
      steps.push(step)
      onDone()
    }
    work.folders.push(...(await missingFolders(root, steps.filter(({ after }) => after).map(({ path }) => path))).map((path) => ({ root: at, path })))
    work.steps.push(...steps)
  }
  return work
}

async function unpackTo(path: string, read: (take: (chunk: Buffer) => Promise<void>) => Promise<void>): Promise<void> {
  await mkdir(win32.dirname(path), { recursive: true })
  const file = await open(path, 'wx')
  try {
    await read((chunk) => file.writeFile(chunk))
    await file.sync()
  } finally {
    await file.close()
  }
}

/** Games and Steam look at the time of a file. That it is right is good to have, and nothing depends on it. */
const setTime = (path: string, at: number | undefined): Promise<void> => (at === undefined ? Promise.resolve() : utimes(path, at / 1000, at / 1000).catch(() => undefined))

export async function run({ steps, roots }: RestoreWork, vault: string, onDone: () => void): Promise<void> {
  for (const { root, path, before, after, mtime } of steps) {
    await apply(roots[root]!, vault, path, before, after)
    if (after) await setTime(win32.join(roots[root]!, path), mtime)
    onDone()
  }
}

/** Puts everything back that `run` did, wherever it stopped. Can be done again. A file that something else has written since stays. */
export async function undo({ steps, roots, folders }: RestoreWork, vault: string): Promise<void> {
  for (const root of roots) if (!(await lstat(root).then((info) => info.isDirectory(), () => false))) throw new CannotChange(`${root} is not there now.`)
  for (const { root, path, before, after, was } of [...steps].reverse()) {
    const folder = roots[root]!
    await checkWay(folder, path)
    await rm(win32.join(folder, `${path}${PART}`), { force: true })
    try {
      await apply(folder, vault, path, after, before)
      if (before) await setTime(win32.join(folder, path), was)
    } catch (error) {
      if (!(error instanceof ChangedMeanwhile)) throw error
    }
  }
  for (const [at, root] of roots.entries()) await removeEmpty(root, folders.filter((one) => one.root === at).map(({ path }) => path))
}
