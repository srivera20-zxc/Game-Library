import { createHash } from 'node:crypto'
import { mkdir, open, rm, statfs } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Fetch } from '../providers/system'
import { NexusError } from './api'

/** No mod is this large. */
export const MOST_BYTES = 100 * 1024 ** 3
const SPARE_BYTES = 512 * 1024 * 1024
/** Without a single byte for this long, the download is over. */
const QUIET_MS = 60_000

/** The addresses in an answer of Nexus Mods, its preferred one first. Only secure ones, at the usual port, by name. */
export function addressesIn(answer: unknown): URL[] {
  return (Array.isArray(answer) ? answer : []).flatMap((one: unknown) => {
    const raw = (one as { URI?: unknown } | null)?.URI
    const url = typeof raw === 'string' && raw.length < 4000 ? URL.parse(raw) : null
    const isUsable = url?.protocol === 'https:' && !url.port && !url.username && !url.password && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) && !/\.(?:local|localhost|internal|lan|home|test)$/i.test(url.hostname)
    return isUsable ? [url] : []
  })
}

export interface DownloadOptions {
  fetch: Fetch
  userAgent: string
  urls: URL[]
  to: string
  /** As Nexus Mods says. */
  bytes?: number
  signal: AbortSignal
  onProgress(done: number, total: number | undefined): void
}

/** Follows a redirect only to a place that the answer named itself. The key of the user never goes along. */
async function ask({ fetch, urls, userAgent }: DownloadOptions, start: URL, signal: AbortSignal): Promise<Response> {
  const hosts = new Set(urls.map(({ host }) => host))
  let url = start
  for (let hops = 0; hops < 4; hops++) {
    const response = await fetch(url.href, { redirect: 'manual', headers: { 'User-Agent': userAgent, 'Accept-Encoding': 'identity' }, signal })
    if (response.status < 300 || response.status >= 400) return response
    await response.body?.cancel().catch(() => undefined)
    const next = URL.parse(response.headers.get('location') ?? '', url.href)
    if (!next || next.protocol !== 'https:' || !hosts.has(next.host)) throw new NexusError('The download leads to another site, so the app stopped it.')
    url = next
  }
  throw new NexusError('The download leads in circles, so the app stopped it.')
}

/** Loads a file and gives its checksum. Whatever goes wrong, nothing is left of it. */
export async function download(options: DownloadOptions): Promise<{ bytes: number; md5: string }> {
  const { urls, to, bytes, signal, onProgress } = options
  if (bytes !== undefined && bytes > MOST_BYTES) throw new NexusError('This file is larger than any mod should be.')
  await mkdir(dirname(to), { recursive: true })
  const space = await statfs(dirname(to)).catch(() => undefined)
  if (space && space.bsize * space.bavail < (bytes ?? 0) + SPARE_BYTES) throw new NexusError('There is not enough space on the drive of the app for this file.')
  let problem: unknown = new NexusError('Nexus Mods gave no address that the app can use.')
  for (const url of urls.slice(0, 3)) {
    try {
      return await load(options, url)
    } catch (error) {
      await rm(to, { force: true, maxRetries: 5, retryDelay: 50 }).catch(() => undefined)
      signal.throwIfAborted()
      problem = error
      // Another place cannot help against this.
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw new NexusError('The drive is full.')
      onProgress(0, bytes)
    }
  }
  throw problem instanceof NexusError ? problem : new NexusError('The download broke off. Try again.')
}

async function load(options: DownloadOptions, url: URL): Promise<{ bytes: number; md5: string }> {
  const { to, bytes, signal, onProgress } = options
  const quiet = new AbortController()
  let timer = setTimeout(() => quiet.abort(), QUIET_MS)
  const response = await ask(options, url, AbortSignal.any([signal, quiet.signal])).catch((error: unknown) => {
    clearTimeout(timer)
    throw error
  })
  const file = await open(to, 'wx').catch((error: unknown) => {
    clearTimeout(timer)
    throw error
  })
  try {
    if (!response.ok) throw new NexusError(response.status === 403 || response.status === 410 ? 'The link for this file is no longer good. Start again.' : `The download did not start (${response.status}). Try again later.`)
    const says = Number(response.headers.get('content-length')) || undefined
    const total = bytes ?? says
    if (total !== undefined && total > MOST_BYTES) throw new NexusError('This file is larger than any mod should be.')
    if (bytes !== undefined && says !== undefined && says !== bytes) throw new NexusError('The file is not as large as Nexus Mods says, so the app did not use it.')
    const most = total ?? MOST_BYTES
    const hash = createHash('md5')
    let done = 0
    onProgress(0, total)
    for await (const part of response.body ?? []) {
      clearTimeout(timer)
      timer = setTimeout(() => quiet.abort(), QUIET_MS)
      signal.throwIfAborted()
      done += part.byteLength
      if (done > most) throw new NexusError('The file is larger than Nexus Mods says, so the app did not use it.')
      hash.update(part)
      await file.writeFile(part)
      onProgress(done, total)
    }
    if (done === 0 || (total !== undefined && done !== total)) throw new NexusError('The download is not complete. Try again.')
    await file.sync()
    return { bytes: done, md5: hash.digest('hex') }
  } finally {
    clearTimeout(timer)
    await response.body?.cancel().catch(() => undefined)
    await file.close()
  }
}
