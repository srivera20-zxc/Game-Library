import { randomBytes } from 'node:crypto'
import { MOST_QUEUED, type NexusQueued, type QueueItem } from '../../shared/nexus'
import { NexusError } from './api'

/** The page of the mod has more than one main file, so the user has to look. */
export class NeedsChoice extends NexusError {}
/** Nothing starts now, whatever it is. */
export class Later extends NexusError {}

export interface QueueOptions {
  /** A download of this game is under way, or waits for a click on the site. */
  isBusy(gameId: string): boolean
  /** Gives true for a mod that is here already. */
  isHere(item: NexusQueued): boolean
  start(item: NexusQueued): Promise<void>
  onChange(): void
}

/**
 * Gets several mods one after another. The next one starts only when the one before it is here.
 * It opens at most one page of the site at a time, and somebody still has to click there where the site asks for that.
 */
export class NexusQueue {
  items: NexusQueued[] = []
  paused?: string
  private running = false

  constructor(private readonly options: QueueOptions) {}

  add(gameId: string, items: QueueItem[]): number {
    const known = new Set(this.items.filter((one) => one.gameId === gameId).map(({ modId, fileId }) => `${modId} ${fileId}`))
    const fresh = items.filter(({ modId, fileId }) => !known.has(`${modId} ${fileId}`) && known.add(`${modId} ${fileId}`)).map((item) => ({ ...item, id: randomBytes(6).toString('hex'), gameId })).filter((item) => !this.options.isHere(item))
    if (this.items.length + fresh.length > MOST_QUEUED) throw new NexusError(`Up to ${MOST_QUEUED} mods can wait at once.`)
    this.items = [...this.items, ...fresh]
    this.paused = undefined
    return fresh.length
  }

  remove(gameId: string, id?: string): void {
    this.items = this.items.filter((one) => one.gameId !== gameId || (id !== undefined && one.id !== id))
    if (this.items.length === 0) this.paused = undefined
  }

  /** Tries the ones again that did not start. */
  retry(id?: string): void {
    this.paused = undefined
    this.items = this.items.map((one) => { if (id !== undefined && one.id !== id) return one; const { problem: _, choose: __, ...rest } = one; return rest })
  }

  /** Starts the next ones, one for each game. */
  async advance(): Promise<void> {
    if (this.running || this.paused) return
    this.running = true
    try {
      for (;;) {
        const here = this.items.filter((one) => this.options.isHere(one))
        if (here.length > 0) this.items = this.items.filter((one) => !here.includes(one))
        const next = this.items.find((one) => !one.problem && !this.options.isBusy(one.gameId))
        if (!next) break
        try {
          await this.options.start(next)
          this.items = this.items.filter(({ id }) => id !== next.id)
        } catch (error) {
          const words = error instanceof NexusError ? error.message : 'That did not work. Try again.'
          if (error instanceof Later || (error instanceof NexusError && error.status === 429)) {
            this.paused = words
            break
          }
          this.items = this.items.map((one) => (one.id === next.id ? { ...one, problem: words, ...(error instanceof NeedsChoice && { choose: true as const }) } : one))
        }
        this.options.onChange()
      }
    } finally {
      this.running = false
      this.options.onChange()
    }
  }
}
