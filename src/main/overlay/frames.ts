/** The frames of each program: from PresentMon's table, and from the times that RivaTuner shares. */
import type { ReflexFrame, RivaFrames } from './sources'

interface Frame {
  /** When it was presented, in milliseconds since the start. */
  at: number
  /** Since the frame before it reached the screen. */
  between: number
  /** From AMD's or Intel's driver, not from the game. */
  generated: boolean
  /** What follows is NaN when PresentMon does not say. */
  gpu: number
  cpu: number
  /** From the start of the frame to the screen, by the game's own word. */
  reported: number
  /** From the start of the frame to the screen, as seen from outside. */
  estimated: number
  /** From handing in the frame to the screen. */
  untilShown: number
  /** Since the game began the frame before it. */
  simulation: number
}
type Part = Exclude<keyof Frame, 'at' | 'generated'>

interface Chain {
  pid: number
  program: string
  frames: Frame[]
  /** By the clock of this PC. */
  heardAt: number
}

/** The longest that a user can choose for the 1% low. */
const KEEP_MS = 60_000
/** No frame for this long: the game has stopped drawing. */
const GONE_MS = 2_000
/** RivaTuner's come at once, so the same silence means more. */
const RIVA_GONE_MS = 1_000
/** The longest that a user can choose for the latency. */
const KEEP_REFLEX_MS = 5_000

const NEEDED = ['Application', 'ProcessID', 'SwapChainAddress', 'TimeInMs', 'MsBetweenDisplayChange', 'MsUntilDisplayed', 'CPUStartTimeInMs', 'MsCPUBusy', 'MsGPUBusy'] as const
/** What PresentMon calls frames of the game itself. Anything else is a kind of frame generation. */
const OWN_FRAMES = [undefined, 'Application', 'Unknown', 'NA']

export function average(values: readonly number[]): number | undefined {
  let sum = 0
  let count = 0
  for (const value of values) {
    if (!Number.isFinite(value)) continue
    sum += value
    count++
  }
  return count === 0 ? undefined : sum / count
}

export const rateOf = (times: readonly number[]): number | undefined => {
  const time = average(times)
  return time && 1000 / time
}

/**
 * The frame rate that one frame in a hundred is worse than.
 * `together`: how many frames come out for each one of the game. Generated frames arrive in a burst with a real one, so
 * alone, the wait before each burst would count as a slow frame, and the result would be the game's own frame rate.
 */
export function lowOf(times: readonly number[], together = 1): number | undefined {
  if (times.length === 0) return undefined
  const size = Math.min(together, times.length)
  const waits = new Float64Array(times.length - size + 1)
  let sum = 0
  times.forEach((time, i) => {
    sum += time - (i >= size ? times[i - size]! : 0)
    if (i >= size - 1) waits[i - size + 1] = sum / size
  })
  return 1000 / waits.sort()[waits.length - 1 - Math.floor(waits.length / 100)]!
}

export class FrameReader {
  private columns?: Map<string, number>
  private readonly chains = new Map<string, Chain>()

  constructor(private readonly now: () => number = Date.now) {}

  /** One line of the table. The first one names the columns, and comes again when PresentMon has started again. */
  hear(line: string): void {
    const cells = line.trimEnd().split(',')
    if (cells[0] === 'Application' && cells[1] === 'ProcessID') {
      const columns = new Map(cells.map((name, i) => [name, i]))
      this.columns = NEEDED.every((name) => columns.has(name)) ? columns : undefined
      this.chains.clear()
      return
    }
    if (!this.columns) return
    // A program's own name can hold a comma, so count from the end.
    const shift = cells.length - this.columns.size
    if (shift < 0) return
    const cell = (name: string): string | undefined => {
      const at = this.columns!.get(name)
      return at === undefined ? undefined : cells[at === 0 ? 0 : at + shift]
    }
    const number = (name: string): number => Number.parseFloat(cell(name) ?? '')
    const between = number('MsBetweenDisplayChange')
    const at = number('TimeInMs')
    const pid = number('ProcessID')
    if (!(between > 0) || !Number.isFinite(at) || !Number.isInteger(pid)) return

    const key = `${pid} ${cell('SwapChainAddress')}`
    let chain = this.chains.get(key)
    if (!chain) this.chains.set(key, (chain = { pid, program: cells.slice(0, shift + 1).join(','), frames: [], heardAt: 0 }))
    chain.heardAt = this.now()
    const generated = !OWN_FRAMES.includes(cell('FrameType'))
    const untilShown = number('MsUntilDisplayed')
    // PresentMon gives a generated frame no work of its own.
    const own = (value: number): number => (generated ? NaN : value)
    const some = (value: number): number => (value > 0 ? value : NaN)
    const reported = some(number('MsPCLatency'))
    // PresentMon counts every picture of one frame from the last picture of the frame before.
    const before = chain.frames.at(-1)
    const sinceLast = before?.at === at && untilShown > before.untilShown ? untilShown - before.untilShown : between
    chain.frames.push({
      at,
      between: sinceLast,
      generated,
      gpu: own(number('MsGPUBusy')),
      cpu: own(number('MsCPUBusy')),
      reported: Number.isFinite(reported) ? reported : number('MsInstrumentedLatency'),
      estimated: own(at + untilShown - number('CPUStartTimeInMs')),
      untilShown,
      simulation: own(some(number('MsBetweenSimulationStart')))
    })
    if (at - chain.frames[0]!.at > KEEP_MS * 1.5) chain.frames = chain.frames.filter((frame) => at - frame.at <= KEEP_MS)
  }

  /** The program's name while it draws, otherwise undefined. */
  programOf(pid: number): string | undefined {
    return this.busiest(pid)?.program
  }

  /** One part of the frames of the last milliseconds. Empty when the program does not draw. */
  recent(pid: number, part: Part, ms: number): number[] {
    return this.last(pid, ms).map((frame) => frame[part])
  }

  /** How many frames reach the screen for each one of the game. Undefined without word of generated ones. */
  generatedRatio(pid: number, ms: number): number | undefined {
    const frames = this.last(pid, ms)
    const own = frames.filter(({ generated }) => !generated).length
    return own === 0 || own === frames.length ? undefined : frames.length / own
  }

  /** Forgets programs that stopped drawing long ago. A game that only froze goes on with its 1% low. */
  tidy(): void {
    for (const [key, { heardAt }] of this.chains) if (this.now() - heardAt > KEEP_MS) this.chains.delete(key)
  }

  private last(pid: number, ms: number): Frame[] {
    const frames = this.busiest(pid)?.frames
    if (!frames) return []
    const end = frames.at(-1)!.at
    return frames.slice(frames.findLastIndex(({ at }) => end - at > ms) + 1)
  }

  /** A program can draw in several places. The one with the most frames is the game itself. */
  private busiest(pid: number): Chain | undefined {
    let best: Chain | undefined
    for (const chain of this.chains.values()) {
      if (chain.pid !== pid || this.now() - chain.heardAt > GONE_MS) continue
      if (!best || chain.frames.length > best.frames.length) best = chain
    }
    return best
  }
}

/** The newest times that together last this long. At least one. */
function newest(times: number[], ms: number): number[] {
  let from = times.length
  for (let sum = 0; from > 0 && sum < ms; ) sum += times[--from]!
  return times.slice(from)
}

/** Only frame times: RivaTuner says nothing here about latency or the work in a frame. */
export class RivaReader {
  private readonly games = new Map<number, { program: string; times: number[]; heardAt: number }>()

  constructor(private readonly now: () => number = Date.now) {}

  hear({ pid, program, times }: RivaFrames): void {
    if (times.length === 0) return
    let game = this.games.get(pid)
    if (!game) this.games.set(pid, (game = { program, times: [], heardAt: 0 }))
    game.times.push(...times)
    game.heardAt = this.now()
    // Not at every call, because that would copy a minute of frames ten times a second.
    if (game.times.length > 20_000) game.times = newest(game.times, KEEP_MS)
  }

  programOf(pid: number): string | undefined {
    return this.fresh(pid)?.program
  }

  recent(pid: number, ms: number): number[] {
    const times = this.fresh(pid)?.times
    return times ? newest(times, ms) : []
  }

  tidy(): void {
    for (const [pid, { heardAt }] of this.games) if (this.now() - heardAt > KEEP_MS) this.games.delete(pid)
  }

  private fresh(pid: number) {
    const game = this.games.get(pid)
    return game && this.now() - game.heardAt <= RIVA_GONE_MS ? game : undefined
  }
}

/** What NVIDIA Reflex says about a sample of the game's own frames. Never holds one for a program that stopped. */
export class ReflexReader {
  private pid?: number
  private frames: { at: number; frame: ReflexFrame }[] = []

  constructor(private readonly now: () => number = Date.now) {}

  hear(frame: ReflexFrame): void {
    if (frame.pid !== this.pid) this.frames = []
    this.pid = frame.pid
    const now = this.now()
    this.frames.push({ at: now, frame })
    if (now - this.frames[0]!.at > 2 * KEEP_REFLEX_MS) this.frames = this.frames.filter(({ at }) => now - at <= KEEP_REFLEX_MS)
  }

  average(pid: number, part: 'toPresent' | 'toGpuEnd' | 'frameTime', ms: number): number | undefined {
    return average(this.recent(pid, ms).map((frame) => frame[part] ?? NaN))
  }

  /** The game says when the input of its frames came. */
  knowsInput(pid: number, ms: number): boolean {
    return this.recent(pid, ms).some(({ input }) => input)
  }

  private recent(pid: number, ms: number): ReflexFrame[] {
    const now = this.now()
    const newestAt = this.frames.at(-1)?.at
    if (pid !== this.pid || newestAt === undefined || now - newestAt > RIVA_GONE_MS) return []
    return this.frames.filter(({ at }) => newestAt - at <= ms).map(({ frame }) => frame)
  }
}
