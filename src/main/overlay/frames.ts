/** Works out the numbers of one program from its frames: from PresentMon's table, or from the times that RivaTuner shares. */
import { periodOf, type AllMetricOptions, type Metric } from '../../shared/overlay'
import type { RivaFrames } from './sources'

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
  /** By the clock of this PC. */
  heardAt: number
}

/** The longest that a user can choose for the 1% low. */
const KEEP_MS = 60_000
/** No frame for this long: the game has stopped drawing. */
const GONE_MS = 2_000

/** RivaTuner's come at once, so the same silence means more. */
const RIVA_GONE_MS = 1_000

const NEEDED = ['Application', 'ProcessID', 'SwapChainAddress', 'TimeInMs', 'MsBetweenDisplayChange', 'MsUntilDisplayed', 'CPUStartTimeInMs', 'MsCPUBusy', 'MsGPUBusy'] as const

/** The frame rate that one frame in a hundred is worse than. */
const lowOf = (times: number[]): number => 1000 / Float64Array.from(times).sort()[times.length - 1 - Math.floor(times.length / 100)]!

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
    if (!chain) this.chains.set(key, (chain = { pid, program: cells.slice(0, shift + 1).join(','), frames: [], heardAt: 0 }))
    chain.heardAt = this.now()
    chain.frames.push({
      at,
      between,
      gpu: number('MsGPUBusy'),
      cpu: number('MsCPUBusy'),
      reported: number('MsPCLatency'),
      estimated: at + number('MsUntilDisplayed') - number('CPUStartTimeInMs')
    })
    if (at - chain.frames[0]!.at > KEEP_MS * 1.5) chain.frames = chain.frames.filter((frame) => at - frame.at <= KEEP_MS)
  }

  /** The program's name while it draws, otherwise undefined. */
  programOf(pid: number): string | undefined {
    return this.busiest(pid)?.program
  }

  stats(pid: number, options?: AllMetricOptions): FrameStats | undefined {
    const chain = this.busiest(pid)
    if (!chain) return undefined
    const end = chain.frames.at(-1)!.at
    const recent = (metric: Metric): Frame[] => {
      const period = periodOf(metric, options)
      return chain.frames.filter(({ at }) => end - at <= period)
    }
    const between = (metric: Metric): number[] => recent(metric).map((frame) => frame.between)
    const forLatency = recent('latency')
    const reported = average(forLatency.map((frame) => frame.reported))
    const latency = reported ?? average(forLatency.map((frame) => frame.estimated))
    return {
      fps: 1000 / average(between('fps'))!,
      low: lowOf(between('low')),
      frameTime: average(between('frameTime'))!,
      gpuTime: average(recent('gpuTime').map(({ gpu }) => gpu)),
      cpuTime: average(recent('cpuTime').map(({ cpu }) => cpu)),
      latency,
      ...(reported === undefined && latency !== undefined && { latencyEstimated: true })
    }
  }

  /** Forgets programs that have stopped drawing. */
  tidy(): void {
    for (const [key, { heardAt }] of this.chains) if (this.now() - heardAt > GONE_MS) this.chains.delete(key)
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
    const known = this.fresh(pid)?.times ?? []
    this.games.set(pid, { program, times: newest([...known, ...times], KEEP_MS), heardAt: this.now() })
  }

  programOf(pid: number): string | undefined {
    return this.fresh(pid)?.program
  }

  stats(pid: number, options?: AllMetricOptions): Pick<FrameStats, 'fps' | 'low' | 'frameTime'> | undefined {
    const game = this.fresh(pid)
    if (!game) return undefined
    const recent = (metric: Metric): number[] => newest(game.times, periodOf(metric, options))
    return { fps: 1000 / average(recent('fps'))!, low: lowOf(recent('low')), frameTime: average(recent('frameTime'))! }
  }

  tidy(): void {
    for (const pid of this.games.keys()) if (!this.fresh(pid)) this.games.delete(pid)
  }

  private fresh(pid: number) {
    const game = this.games.get(pid)
    return game && this.now() - game.heardAt <= RIVA_GONE_MS ? game : undefined
  }
}
