import { asCount, asObject, HttpStatusError, type System } from '../providers/system'

const HOUR_MS = 60 * 60 * 1000
const TIMEOUT_MS = 15_000
const MAX_BYTES = 4 * 1024 * 1024
/** Older answers are gone from the disk, also when nothing newer came. */
const KEEP_MS = 7 * 24 * HOUR_MS
const MOST_ANSWERS = 60
/** When a service asks for a break without saying how long. */
const USUAL_BREAK_MS = 10 * 60_000

/** Answers as the services gave them, by address. They are read again each time, so a damaged one does no harm. */
export type SavedAnswers = Record<string, { at: number; body: unknown }>

export function parseSavedAnswers(raw: unknown): SavedAnswers | undefined {
  return raw === asObject(raw) && Object.values(asObject(raw)).every((value) => asCount(asObject(value).at) !== undefined) ? (raw as SavedAnswers) : undefined
}

/** The message is for the user. */
export class ServiceError extends Error {
  constructor(message: string, /** What the service answered, when it turned the question down. */ readonly status?: number) {
    super(message)
  }
}

interface How {
  as?: 'json' | 'text'
  /** For this service only. A redirect is never followed, so they go nowhere else. */
  headers?: Record<string, string>
}

export interface Answer {
  body: unknown
  at: number
  /** Why this is not newer. */
  old?: string
}

export interface ServicesOptions {
  system: Pick<System, 'fetch' | 'sleep'>
  /** Nothing about the user or the PC belongs in it. */
  userAgent: string
  cache: { load(): Promise<SavedAnswers>; save(answers: SavedAnswers): Promise<void> }
  online(): boolean
  now(): number
}

/** What waits for one service. */
interface Line {
  busy: boolean
  waiting: { run: () => Promise<void>; later: boolean }[]
}

/** Asks public services for prices, one request at a time for each, and keeps the answers. */
export class Services {
  private saved?: Promise<SavedAnswers>
  private readonly asking = new Map<string, Promise<Answer>>()
  private readonly lines = new Map<string, Line>()
  /** Until when a service wants to be left alone. */
  private readonly breaks = new Map<string, number>()

  constructor(private readonly options: ServicesOptions) {}

  /** `name`: for messages. Rejects with a ServiceError when there is no answer, not even an old one. */
  get(name: string, url: string, { hours, pauseMs = 0, as = 'json' }: { hours: number; pauseMs?: number; as?: 'json' | 'text' }): Promise<Answer> {
    const running = this.asking.get(url)
    if (running) return running
    const asked = this.answer(name, url, hours * HOUR_MS, pauseMs, as).finally(() => this.asking.delete(url))
    this.asking.set(url, asked)
    return asked
  }

  private async answer(name: string, url: string, maxAge: number, pauseMs: number, as: 'json' | 'text'): Promise<Answer> {
    this.saved ??= this.options.cache.load().catch(() => ({}))
    const saved = await this.saved
    const known = saved[url]
    const age = known ? this.options.now() - known.at : Infinity
    // A negative age means the clock was set back.
    if (known && age >= 0 && age < maxAge) return known
    try {
      const body = await this.ask(name, url, pauseMs, false, { as })
      const answer = { at: this.options.now(), body }
      saved[url] = answer
      this.tidy(saved)
      // Failing to save only means asking again after a restart.
      void this.options.cache.save(saved).catch(() => undefined)
      return answer
    } catch (error) {
      if (known && age >= 0 && age < KEEP_MS) return { ...known, old: (error as ServiceError).message }
      throw error
    }
  }

  /** Asks without keeping the answer. `later`: nobody waits for it, so everything else goes first. Rejects with a ServiceError. */
  async ask(name: string, url: string, pauseMs = 0, later = false, how: How = {}): Promise<unknown> {
    try {
      return await this.inTurn(name, pauseMs, later, () => this.request(name, url, how))
    } catch (error) {
      if (error instanceof ServiceError) throw error
      throw new ServiceError(this.options.online() ? `${name} did not answer. Try again later.` : 'This PC is not connected to the internet.', error instanceof HttpStatusError ? error.status : undefined)
    }
  }

  private inTurn<T>(name: string, pauseMs: number, later: boolean, work: () => Promise<T>): Promise<T> {
    const line = this.lines.get(name) ?? { busy: false, waiting: [] }
    this.lines.set(name, line)
    return new Promise<T>((resolve, reject) => {
      line.waiting.push({ later, run: () => work().then(resolve, reject).then(() => this.options.system.sleep(pauseMs)) })
      if (!line.busy) void this.workOff(line)
    })
  }

  private async workOff(line: Line): Promise<void> {
    line.busy = true
    while (line.waiting.length > 0) {
      const urgent = line.waiting.findIndex(({ later }) => !later)
      const [next] = line.waiting.splice(Math.max(0, urgent), 1)
      await next!.run()
    }
    line.busy = false
  }

  private async request(name: string, url: string, { as, headers }: How): Promise<unknown> {
    const left = (this.breaks.get(name) ?? 0) - this.options.now()
    if (left > 0) throw busy(name, left)
    // A redirect could lead to another company.
    const response = await this.options.system.fetch(url, { redirect: 'error', headers: { ...headers, 'User-Agent': this.options.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (response.ok) return as === 'text' ? readText(response) : JSON.parse(await readText(response))
    await response.body?.cancel()
    if (response.status !== 429) throw new HttpStatusError(response.status)
    const pause = (Number(response.headers.get('retry-after')) || 0) * 1000 || USUAL_BREAK_MS
    this.breaks.set(name, this.options.now() + pause)
    throw busy(name, pause)
  }

  private tidy(saved: SavedAnswers): void {
    const newest = Object.entries(saved).sort(([, a], [, b]) => b.at - a.at)
    for (const [index, [url, { at }]] of newest.entries()) if (index >= MOST_ANSWERS || this.options.now() - at > KEEP_MS) delete saved[url]
  }
}

function busy(name: string, ms: number): ServiceError {
  const minutes = Math.ceil(ms / 60_000)
  return new ServiceError(`${name} asked for a break after many requests. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`)
}

async function readText(response: Response): Promise<string> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.byteLength
    // Leaving the loop also ends the download.
    if (size > MAX_BYTES) throw new Error('The answer is too large.')
    parts.push(part)
  }
  return Buffer.concat(parts).toString('utf8')
}
