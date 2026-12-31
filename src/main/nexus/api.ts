import type { NexusState } from '../../shared/nexus'
import { asObject, asText, type System } from '../providers/system'

/**
 * Asks Nexus Mods, with one request at a time.
 * Lists, searches and pages of mods come from version 2, https://graphql.nexusmods.com, which needs no key, so they are asked without one.
 * Version 1, https://app.swaggerhub.com/apis-docs/NexusMods/nexus-mods_public_api_params_in_form_data/1.0, checks the key, and gives links for downloads, trending mods and changes.
 */
const HOST = 'https://api.nexusmods.com'
const NAME = 'Nexus Mods'
const TIMEOUT_MS = 20_000
const MAX_BYTES = 8 * 1024 * 1024
const PAUSE_MS = 150
const MOST_ANSWERS = 150
const USUAL_BREAK_MS = 5 * 60_000

/** The message is for the user, and never has an address or a key in it. */
export class NexusError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
  }
}

export interface ApiOptions {
  system: Pick<System, 'fetch' | 'sleep'>
  version: string
  online(): boolean
  now(): number
  /** The numbers of requests that are left have changed. */
  onLimits(): void
}

const clock = (at: number): string => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

export class NexusApi {
  limits: NonNullable<NexusState['limits']> = {}
  private readonly answers = new Map<string, { at: number; body: unknown }>()
  private readonly asking = new Map<string, Promise<unknown>>()
  private line: Promise<unknown> = Promise.resolve()
  /** Until when Nexus Mods wants to be left alone, with a key or without one. */
  private readonly breaks = new Map<'key' | 'open', number>()

  constructor(private readonly options: ApiOptions) {}

  /** Forgets what was asked with a key. */
  forget(): void {
    for (const id of this.answers.keys()) if (id.startsWith('/v1/')) this.answers.delete(id)
    this.breaks.delete('key')
    this.limits = {}
  }

  /** A question in GraphQL, without a key. */
  query(text: string, variables: Record<string, unknown>, minutes: number): Promise<Record<string, unknown>> {
    const body = JSON.stringify({ query: text, variables })
    return this.kept(body, minutes, async () => {
      const answer = asObject(await this.request('/v2/graphql', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } }))
      if (Object.keys(asObject(answer.data)).length === 0) throw new NexusError('Nexus Mods could not answer this. It may have changed how it works.')
      return answer.data
    }) as Promise<Record<string, unknown>>
  }

  /** `minutes`: how long an answer stays good. 0 asks again each time and keeps nothing. */
  get(path: string, key: string, minutes: number): Promise<unknown> {
    return this.kept(path, minutes, () => this.request(path, {}, key))
  }

  private async kept(id: string, minutes: number, ask: () => Promise<unknown>): Promise<unknown> {
    const known = this.answers.get(id)
    const age = known ? this.options.now() - known.at : Infinity
    if (known && age >= 0 && age < minutes * 60_000) return known.body
    const running = this.asking.get(id)
    if (running) return running
    const turn = this.line.catch(() => undefined).then(ask)
    this.line = turn.then(() => this.options.system.sleep(PAUSE_MS), () => this.options.system.sleep(PAUSE_MS))
    const asked = turn.then((body) => {
      if (minutes > 0) {
        this.answers.delete(id)
        this.answers.set(id, { at: this.options.now(), body })
        for (const old of this.answers.keys()) if (this.answers.size > MOST_ANSWERS) this.answers.delete(old)
      }
      return body
    }).finally(() => this.asking.delete(id))
    this.asking.set(id, asked)
    return asked
  }

  private async request(path: string, init: RequestInit, key?: string): Promise<unknown> {
    const kind = key === undefined ? 'open' : 'key'
    const until = this.breaks.get(kind) ?? 0
    if (until > this.options.now()) throw this.used(kind, until)
    const { version, system } = this.options
    let response: Response
    try {
      response = await system.fetch(`${HOST}${path}`, {
        ...init,
        // A redirect could take the key to somebody else.
        redirect: 'error',
        headers: { ...init.headers, Accept: 'application/json', 'User-Agent': `GameLibrary/${version}`, 'Application-Name': 'Game Library', 'Application-Version': version, ...(key !== undefined && { apikey: key }) },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
    } catch {
      throw new NexusError(this.options.online() ? 'Nexus Mods did not answer. Try again later.' : 'This PC is not connected to the internet.')
    }
    if (key !== undefined) this.count(response.headers)
    if (response.ok) {
      try {
        return JSON.parse(await readText(response))
      } catch {
        throw new NexusError('Nexus Mods gave an answer that the app cannot read. Try again later.')
      }
    }
    await response.body?.cancel().catch(() => undefined)
    if (response.status !== 429) throw new NexusError(`Nexus Mods did not answer this (${response.status}). Try again later.`, response.status)
    const pause = (Number(response.headers.get('retry-after')) || 0) * 1000
    const reset = Date.parse(this.limits.hour?.resetAt ?? '')
    const end = pause > 0 ? this.options.now() + pause : kind === 'key' && this.limits.hour?.left === 0 && reset > this.options.now() ? reset : this.options.now() + USUAL_BREAK_MS
    this.breaks.set(kind, end)
    throw this.used(kind, end)
  }

  private used(kind: 'key' | 'open', until: number): NexusError {
    const isUsed = kind === 'key' && this.limits.hour?.left === 0
    return new NexusError(isUsed ? `Your requests to ${NAME} are used up for now. It lets every account ask only so often. You get new ones at ${clock(until)}.` : `${NAME} asked for a break after many requests. Try again at ${clock(until)}.`, 429)
  }

  private count(headers: Headers): void {
    const read = (name: string): { left: number; resetAt?: string } | undefined => {
      const left = headers.get(`x-rl-${name}-remaining`)
      if (left === null || !/^\d{1,9}$/.test(left)) return undefined
      // One of them comes as `2019-02-02 00:00:00 +0000`.
      const reset = Date.parse((asText(headers.get(`x-rl-${name}-reset`)) ?? '').replace(/^(\S+) (\S+) ([+-]\d\d)(\d\d)$/, '$1T$2$3:$4'))
      return { left: Number(left), ...(!Number.isNaN(reset) && { resetAt: new Date(reset).toISOString() }) }
    }
    const [hour, day] = [read('hourly'), read('daily')]
    if (!hour && !day) return
    this.limits = { ...(hour && { hour }), ...(day && { day }) }
    this.options.onLimits()
  }
}

async function readText(response: Response): Promise<string> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.byteLength
    if (size > MAX_BYTES) throw new Error('too large')
    parts.push(part)
  }
  return Buffer.concat(parts).toString('utf8')
}
