/** Tells whether frame generation is on, from how often the game renders and how often a frame comes out. */
import { Steady } from './steady'

/** Frames per second, as each source counts them. Undefined: it does not say. */
export interface Rates {
  /** What reached the screen, by PresentMon. */
  shown?: number
  /** What the game handed in, by RivaTuner. With some kinds of frame generation that includes the generated ones. */
  riva?: number
  /** Frames that the game rendered, from the kind of each frame, from the game's own word, or from Reflex. */
  rendered?: number
}

/**
 * Frame generation gives at least two frames for one, and up to six. Dropped frames only lower the ratio, and noise stays near 1.
 * Going on needs more than staying on.
 */
const ON = 1.7
const OFF = 1.4
const MOST = 6.5
/** PresentMon is up to half a second behind RivaTuner. When the frame rate falls to half, they differ for that long. */
const LASTS_MS = 1500

export class Generation {
  private readonly on = new Steady(false, LASTS_MS)
  private readonly rivaMisses = new Steady(false, LASTS_MS)
  private readonly made = new Steady(2, LASTS_MS)
  private activeAt = -Infinity

  get active(): boolean { return this.on.value }
  /** How many frames came out for each one of the game, if it generated any in the last `ms`. */
  together(ms: number, now: number): number { return now - this.activeAt <= ms ? this.made.value : 1 }
  /** RivaTuner counts only the game's own frames, so the frame rate must come from PresentMon. */
  get rivaCountsRendered(): boolean { return this.rivaMisses.value }

  look({ shown, riva, rendered }: Rates, now: number): void {
    const high = (ratio: number, before: boolean): boolean => ratio >= (before ? OFF : ON) && ratio <= MOST
    const missed = this.rivaMisses.look(shown !== undefined && riva !== undefined && high(shown / riva, this.rivaMisses.value), now)
    const out = Math.max(shown ?? 0, riva ?? 0)
    const real = rendered ?? (missed ? riva : undefined)
    const on = real !== undefined && high(out / real, this.on.value)
    this.on.look(on, now)
    if (on) this.made.look(Math.max(2, Math.round(out / real)), now)
    if (this.active) this.activeAt = now
  }
}
