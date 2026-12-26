import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { win32 } from 'node:path'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
/** Runs a Windows program from System32 without a shell and resolves with its output. */
export type Run = (file: string, args: string[]) => Promise<string>

export interface System {
  fetch: Fetch
  run: Run
  sleep(ms: number): Promise<void>
}

export const realSystem: System = {
  fetch: (url, init) => fetch(url, init),
  run: (file, args) =>
    new Promise((resolve, reject) => {
      const path = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', file)
      const options = { encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 } as const
      execFile(path, args, options, (error, stdout) => (error ? reject(error) : resolve(stdout)))
    }),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
}

/** Reads one text value. Omit `name` for the default value. A missing key or value gives undefined. */
export async function readRegistry(run: Run, key: string, name?: string): Promise<string | undefined> {
  let output: string
  try {
    output = await run('reg.exe', ['query', key, ...(name === undefined ? ['/ve'] : ['/v', name])])
  } catch (error) {
    // reg.exe exits with 1 when the key or value does not exist.
    if ((error as { code?: unknown }).code === 1) return undefined
    throw new Error('The Windows registry could not be read.')
  }
  return /\sREG_(?:(?:EXPAND_)?SZ|DWORD)[ \t]+(.*?)\s*$/m.exec(output)?.[1] || undefined
}

/** Whether Steam counts a game as open, no matter who started it. Wallpaper Engine does not count. Takes about 0.02 seconds. */
export const steamGameOpen = async (run: Run): Promise<boolean> => (await openSteamApp(run)) > 0

/** Steam's number of the open game, or 0. */
export async function openSteamApp(run: Run): Promise<number> {
  const id = await readRegistry(run, 'HKCU\\Software\\Valve\\Steam', 'RunningAppID').catch(() => undefined)
  return Number(id ?? 0) || 0
}

/** The importer must not look right now, and asks for a rescan later. Not a failure: the last list stays. */
export class NotNow extends Error {}

export class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`The store answered with status ${status}.`)
  }
}

export async function fetchJson(
  system: System,
  url: string,
  { attempts, timeoutMs, init }: { attempts: number; timeoutMs: number; init?: RequestInit }
): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      init?.signal?.throwIfAborted()
      const timeout = AbortSignal.timeout(timeoutMs)
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout
      const response = await system.fetch(url, { ...init, signal })
      if (!response.ok) throw new HttpStatusError(response.status)
      return await response.json()
    } catch (error) {
      const permanent = error instanceof HttpStatusError && error.status < 500 && error.status !== 429
      if (permanent || attempt >= attempts) throw error
      await system.sleep(500 * 2 ** (attempt - 1))
    }
  }
}

/** Maps in order with at most `limit` calls in flight. */
export async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  const queue = items.entries()
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) results[index] = await work(item)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

export function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))
}

/** Accepts https and protocol-relative links, and nothing else. */
export function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const url = value.startsWith('//') ? `https:${value}` : value
  return /^https:\/\//i.test(url) && URL.canParse(url) ? url : undefined
}

export function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

export async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  )
}

export async function existing(paths: string[]): Promise<string[]> {
  const found = await Promise.all(paths.map(exists))
  return paths.filter((_, index) => found[index])
}

export type Json = Record<string, unknown>

/** Outside data: anything that is not an object reads as an empty one. */
export function asObject(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {}
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function asText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

export function asCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}
