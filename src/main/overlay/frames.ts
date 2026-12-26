/** Reads PresentMon's table of frames, for every program at once, and works out the numbers for one of them. */

export interface FrameStats {
  fps: number
  low: number
  frameTime: number
  gpuTime?: number
  cpuTime?: number
  latency?: number
  latencyEstimated?: boolean
}

interface Frame {
  /** When it was presented, in milliseconds since the start. */
  at: number
  between: number
  gpu: number
  cpu: number
  /** From NVIDIA's latency markers. NaN when the game sends none. */
  reported: number
  /** From the start of the frame to the screen. */
  estimated: number
}

interface Chain {
  pid: number
  program: string
  frames: Frame[]
  /** Frame times that `takeNew` has not given out yet. */
  fresh: number[]
  /** By the clock of this PC. */
  heardAt: number
}

/** The average is over the last second, and the 1% low over this long. */
const KEEP_MS = 10_000
const AVERAGE_MS = 1_000
/** No frame for this long: the game has stopped drawing. */
const GONE_MS = 2_000
const MAX_FRESH = 240

const NEEDED = ['Application', 'ProcessID', 'SwapChainAddress', 'TimeInMs', 'MsBetweenDisplayChange', 'MsUntilDisplayed', 'CPUStartTimeInMs', 'MsCPUBusy', 'MsGPUBusy'] as const

const average = (values: number[]): number | undefined => {
  const known = values.filter(Number.isFinite)
  return known.length === 0 ? undefined : known.reduce((sum, value) => sum + value, 0) / known.length
}

export class FrameReader {
  private columns?: Map<string, number>
  private readonly chains = new Map<string, Chain>()

  constructor(private readonly now: () => number = Date.now) {}

  /** One line of the table. The first one names the columns. */
  hear(line: string): void {
    const cells = line.trimEnd().split(',')
    if (!this.columns) {
      if (cells[0] !== 'Application') return
      const columns = new Map(cells.map((name, i) => [name, i]))
      if (NEEDED.every((name) => columns.has(name))) this.columns = columns
      return
    }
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
    if (!chain) this.chains.set(key, (chain = { pid, program: cells.slice(0, shift + 1).join(','), frames: [], fresh: [], heardAt: 0 }))
    chain.heardAt = this.now()
    chain.frames.push({
      at,
      between,
      gpu: number('MsGPUBusy'),
      cpu: number('MsCPUBusy'),
      reported: number('MsPCLatency'),
      estimated: at + number('MsUntilDisplayed') - number('CPUStartTimeInMs')
    })
    if (chain.fresh.push(between) > MAX_FRESH) chain.fresh.shift()
    if (at - chain.frames[0]!.at > KEEP_MS * 1.5) chain.frames = chain.frames.filter((frame) => at - frame.at <= KEEP_MS)
  }

  /** The program's name while it draws, otherwise undefined. */
  programOf(pid: number): string | undefined {
    return this.busiest(pid)?.program
  }

  stats(pid: number): FrameStats | undefined {
    const chain = this.busiest(pid)
    if (!chain) return undefined
    const end = chain.frames.at(-1)!.at
    const recent = chain.frames.filter(({ at }) => end - at <= AVERAGE_MS)
    const frameTime = average(recent.map(({ between }) => between))!
    const slowest = chain.frames.filter(({ at }) => end - at <= KEEP_MS).map(({ between }) => between).sort((a, b) => b - a)
    const reported = average(recent.map((frame) => frame.reported))
    const latency = reported ?? average(recent.map((frame) => frame.estimated))
    return {
      fps: 1000 / frameTime,
      // The frame time that one frame in a hundred is worse than.
      low: 1000 / slowest[Math.floor(slowest.length / 100)]!,
      frameTime,
      gpuTime: average(recent.map(({ gpu }) => gpu)),
      cpuTime: average(recent.map(({ cpu }) => cpu)),
      latency,
      ...(reported === undefined && latency !== undefined && { latencyEstimated: true })
    }
  }

  /** The frame times since the last call. */
  takeNew(pid: number): number[] {
    return this.busiest(pid)?.fresh.splice(0) ?? []
  }

  /** Forgets programs that have stopped drawing. */
  tidy(): void {
    for (const [key, { heardAt }] of this.chains) if (this.now() - heardAt > KEEP_MS) this.chains.delete(key)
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
