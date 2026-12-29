export interface PadsOptions {
  /** Asks Windows. */
  any(): Promise<boolean>
  /** Whether the window is in front. */
  isFront(): boolean
  onChange(): void
}

const QUIET_MS = 500

/**
 * Knows whether a game controller is connected.
 * Chromium looks for one 250 times a second as soon as the page listens, so the page only listens when there is one.
 * Asks again only after Windows said that a device came or went, and only once the window is in front. A game never pays for it.
 */
export class Pads {
  connected = false
  private stale = true
  private timer?: NodeJS.Timeout

  constructor(private readonly options: PadsOptions) {}

  /** Windows says this several times for one device. */
  devicesChanged(): void {
    this.stale = true
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.look(), QUIET_MS)
    this.timer.unref?.()
  }

  async look(): Promise<void> {
    if (!this.stale || !this.options.isFront()) return
    this.stale = false
    // Without an answer, a controller that works matters more than the work saved.
    const connected = await this.options.any().catch(() => true)
    // A newer question is on its way.
    if (this.stale || connected === this.connected) return
    this.connected = connected
    this.options.onChange()
  }
}
