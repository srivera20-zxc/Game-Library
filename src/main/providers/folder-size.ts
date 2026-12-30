import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { asCount, asObject } from './system'

/** Files that changed more recently than this may still be downloading. */
const SETTLE_MS = 10 * 60 * 1000
/** A short rest after this many files keeps the disk and the app free for other work. */
const FILES_PER_STEP = 200
const REST_MS = 15

interface FolderSize {
  bytes: number
  /** What was installed when this was measured. */
  version: string
  /** False when files were still changing, so the size is shown but measured again later. */
  settled: boolean
}

/** By lower-case path. */
export type SavedSizes = Record<string, FolderSize>

export interface SizeCache {
  load(): Promise<SavedSizes>
  save(sizes: SavedSizes): Promise<void>
}

export function parseSavedSizes(raw: unknown): SavedSizes | undefined {
  const ok = Object.values(asObject(raw)).every((value) => {
    const { bytes, version, settled } = asObject(value)
    return asCount(bytes) !== undefined && typeof version === 'string' && typeof settled === 'boolean'
  })
  return ok && raw === asObject(raw) ? (raw as SavedSizes) : undefined
}

/** Adds up a folder without following links, one file at a time. `longest`: of the paths inside it, in characters. Throws when any part cannot be read. */
export async function measureFolder(
  root: string,
  rest: () => Promise<void> = async () => undefined
): Promise<{ bytes: number; changedAt: number; longest: number }> {
  const folders = [root]
  let bytes = 0
  let changedAt = 0
  let longest = 0
  let seen = 0
  for (const folder of folders) {
    for (const name of await readdir(folder)) {
      const path = join(folder, name)
      // lstat describes a link or junction itself, which is then neither a file nor a folder.
      const info = await lstat(path)
      longest = Math.max(longest, path.length - root.length)
      if (info.isDirectory()) folders.push(path)
      else if (info.isFile()) {
        bytes += info.size
        // Unlike the modified time, installers cannot set this one to the date the game was built.
        changedAt = Math.max(changedAt, info.ctimeMs)
      }
      if (++seen % FILES_PER_STEP === 0) await rest()
    }
  }
  return { bytes, changedAt, longest }
}

export interface FolderSizesOptions {
  /** Keeps sizes across restarts. */
  cache?: SizeCache
  /** Called when the queue is done and a size is new or different. */
  onChange?(): void
  now?(): number
}

/** Answers with sizes it already knows, and measures the rest in the background, one folder at a time. */
export class FolderSizes {
  private sizes?: Promise<SavedSizes>
  /** When each folder was last tried. Infinity while it waits or is being measured. */
  private readonly tried = new Map<string, { version: string; at: number }>()
  private queue: Promise<void> = Promise.resolve()
  private waiting = 0
  private changed = false

  constructor(private readonly options: FolderSizesOptions) {}

  /** `version` is anything that differs once the install changes. */
  async get(path: string, version: string): Promise<number | undefined> {
    this.sizes ??= Promise.resolve(this.options.cache?.load() ?? {}).catch(() => ({}))
    const sizes = await this.sizes
    const key = path.toLowerCase()
    const known = sizes[key]
    const last = this.tried.get(key)
    const recent = last?.version === version && this.now() - last.at < SETTLE_MS
    if (!(known?.settled && known.version === version) && !recent) {
      this.tried.set(key, { version, at: Infinity })
      this.waiting++
      this.queue = this.queue.then(() => this.measure(path, version, sizes))
    }
    // After an update, the old size is a better answer than none until the new one is known.
    return known?.bytes
  }

  private async measure(path: string, version: string, sizes: SavedSizes): Promise<void> {
    const key = path.toLowerCase()
    const before = sizes[key]?.bytes
    try {
      const { bytes, changedAt } = await measureFolder(path, () => new Promise((resolve) => setTimeout(resolve, REST_MS)))
      sizes[key] = { bytes, version, settled: this.now() - changedAt >= SETTLE_MS }
    } catch {
      delete sizes[key]
    }
    this.tried.set(key, { version, at: this.now() })
    if (sizes[key]?.bytes !== before) this.changed = true
    // Failing to save only means measuring again after a restart.
    await this.options.cache?.save(sizes).catch(() => undefined)
    if (--this.waiting > 0 || !this.changed) return
    this.changed = false
    this.options.onChange?.()
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }
}
