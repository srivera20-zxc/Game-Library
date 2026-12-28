import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { AppUpdate, Result } from '../shared/types'
import { describeError } from './errors'
type Fields = Record<string, unknown>
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

const REPOSITORY = 'srivera20-zxc/Game-Library'
const LATEST = `https://api.github.com/repos/${REPOSITORY}/releases/latest`
const FIRST_CHECK_MS = 30_000
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000
/** Without news for this long, the connection is gone. */
const STALLED_MS = 60_000
const MOST_BYTES = 500 * 2 ** 20

export interface Release {
  version: string
  changes: string[]
  url: string
  size: number
  sha256: string
}

/** The next part is compared only when those before it are equal. */
export function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((text) => text.split('.').map(Number)) as [number[], number[]]
  const i = a.findIndex((part, at) => part !== b[at])
  return i >= 0 && a[i]! > (b[i] ?? 0)
}

/** What GitHub says about a release. Undefined when it is not one that this app can install. */
export function parseRelease(raw: unknown): Release | undefined {
  if (!isObject(raw) || typeof raw.tag_name !== 'string' || raw.draft === true || raw.prerelease === true || !Array.isArray(raw.assets)) return undefined
  const version = /^v(\d{1,5}\.\d{1,5}\.\d{1,5})$/.exec(raw.tag_name)?.[1]
  if (!version) return undefined
  const name = `Game-Library-Setup-${version}.exe`
  const asset: unknown = raw.assets.find((one: unknown) => isObject(one) && one.name === name)
  if (!isObject(asset) || typeof asset.size !== 'number' || typeof asset.digest !== 'string') return undefined
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset.digest)?.[1]
  if (!sha256 || !Number.isInteger(asset.size) || asset.size <= 0 || asset.size > MOST_BYTES) return undefined
  // The address is made here, so that an answer cannot send the app elsewhere.
  return { version, changes: readChanges(raw.body), url: `https://github.com/${REPOSITORY}/releases/download/v${version}/${name}`, size: asset.size, sha256 }
}

/** The points of the first list in the notes, as plain text. */
function readChanges(body: unknown): string[] {
  if (typeof body !== 'string') return []
  const lines = body.slice(0, 20_000).split(/\r?\n/)
  const first = lines.findIndex((line) => line.startsWith('- '))
  if (first < 0) return []
  const after = lines.slice(first)
  const end = after.findIndex((line) => !line.startsWith('- '))
  return after.slice(0, end < 0 ? undefined : end).slice(0, 20).map((line) => line.slice(2).replace(/\*\*|`/g, '').trim().slice(0, 400)).filter(Boolean)
}

export interface UpdaterOptions {
  version: string
  /** For the installer. Everything in it is deleted before each download. */
  folder: string
  /** The user wants it to look by itself. */
  isOn(): boolean
  /** Closes the app and starts the installer. */
  install(path: string): void
  fetch?: typeof fetch
}

/** Finds new versions on GitHub, and gets one when the user asks for it. */
export class Updater {
  onChange: () => void = () => {}
  private found?: Release
  private progress?: number
  private problem?: string
  private timers: NodeJS.Timeout[] = []
  private readonly leaving = new AbortController()

  constructor(private readonly options: UpdaterOptions) {}

  get state(): AppUpdate | undefined {
    const { found, progress, problem } = this
    return found && { version: found.version, changes: found.changes, ...(progress !== undefined && { progress }), ...(problem && { problem }) }
  }

  start(): void {
    const look = (): void => { if (this.options.isOn()) void this.check() }
    this.timers = [setTimeout(() => {
      // Left by the update that installed this version.
      if (this.progress === undefined) void rm(this.options.folder, { recursive: true, force: true }).catch(() => undefined)
      look()
    }, FIRST_CHECK_MS), setInterval(look, CHECK_EVERY_MS)]
  }

  close(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.leaving.abort()
  }

  async check(): Promise<Result> {
    if (this.progress !== undefined) return { ok: true }
    try {
      const response = await this.fetch(LATEST, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.any([this.leaving.signal, AbortSignal.timeout(15_000)]) })
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
      const release = parseRelease(await response.json())
      if (this.progress !== undefined) return { ok: true }
      const next = release && isNewer(release.version, this.options.version) ? release : undefined
      if (next?.sha256 !== this.found?.sha256) {
        this.found = next
        this.problem = undefined
        this.onChange()
      }
      return { ok: true, note: next ? `Version ${next.version} is available.` : 'You have the newest version.' }
    } catch (error) {
      if (!this.leaving.signal.aborted) console.error(`Looking for an update failed: ${describeError(error)}`)
      return { ok: false, error: 'Could not look for updates. Check your internet connection and try again.' }
    }
  }

  /** Gets the installer, compares it with what GitHub says it is, and starts it. */
  async update(): Promise<Result> {
    const release = this.found
    if (!release) return { ok: false, error: 'There is no update.' }
    if (this.progress !== undefined) return { ok: true }
    this.progress = 0
    this.problem = undefined
    this.onChange()
    try {
      const path = await this.download(release)
      this.options.install(path)
      return { ok: true }
    } catch (error) {
      if (!this.leaving.signal.aborted) console.error(`The update failed: ${describeError(error)}`)
      this.progress = undefined
      this.problem = error instanceof WrongFile ? 'The download was damaged, so it was not installed. Try again.' : 'The download did not finish. Try again.'
      this.onChange()
      return { ok: false, error: this.problem }
    }
  }

  private async download({ url, version, size, sha256 }: Release): Promise<string> {
    const { folder } = this.options
    await rm(folder, { recursive: true, force: true })
    await mkdir(folder, { recursive: true })
    const path = join(folder, `Game-Library-Setup-${version}.exe`)
    const stalled = new AbortController()
    let timer = setTimeout(() => stalled.abort(), STALLED_MS)
    const signal = AbortSignal.any([this.leaving.signal, stalled.signal])
    try {
      const response = await this.fetch(url, { signal })
      if (!response.ok || !response.body) throw new Error(`GitHub answered ${response.status}`)
      const hash = createHash('sha256')
      let got = 0
      const watch = new Transform({
        transform: (part: Buffer, _encoding, done) => {
          clearTimeout(timer)
          timer = setTimeout(() => stalled.abort(), STALLED_MS)
          got += part.length
          if (got > size) return done(new WrongFile())
          hash.update(part)
          this.report(got / size)
          done(null, part)
        }
      })
      await pipeline(response.body, watch, createWriteStream(path), { signal })
      if (got !== size || hash.digest('hex') !== sha256) throw new WrongFile()
      return path
    } catch (error) {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined)
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  /** In whole percents, because each change sends the whole library to the interface. */
  private report(part: number): void {
    const progress = Math.floor(part * 100) / 100
    if (progress === this.progress) return
    this.progress = progress
    this.onChange()
  }

  private get fetch(): typeof fetch {
    return this.options.fetch ?? fetch
  }
}

class WrongFile extends Error {}
