/** Everything that the overlay has heard, and the best number for each metric from it. */
import type { Metric } from '../../shared/overlay'
import type { LiveSources, SourceName } from '../../shared/sources'
import { average, FrameReader, lowOf, rateOf, ReflexReader, RivaReader } from './frames'
import { Generation, type Rates } from './generation'
import { Health, type RunState } from './health'
import { PcMeter, type GpuReading, type News } from './sources'

type GpuSource = 'nvidia' | 'afterburner' | 'windows'
const GPU_ORDER: GpuSource[] = ['nvidia', 'afterburner', 'windows']
/** What the graphics card's own sources tell. */
export const GPU_METRICS = ['gpu', 'gpuTemp', 'gpuPower', 'gpuClock', 'gpuFan', 'gpuMemory'] as const satisfies Metric[]
/** What only PresentMon can tell, at least in some games. */
export const RECORDED_METRICS = ['latency', 'real', 'gpuTime', 'cpuTime'] as const satisfies Metric[]
/** The sources speak twice a second. */
const GPU_FRESH_MS = 3000
const GPU_LATE_MS = 5000
/** The helper says it once a second. */
const HEAT_FRESH_MS = 5000
/** Windows counts the work of the processor in steps that are too coarse for less. */
const LOAD_MS = 400
/** Long enough to compare two sources that are not equally fast. */
const COMPARE_MS = 1000

export class Measurements {
  helper: RunState = 'starting'
  presentmon: RunState = 'starting'
  private readonly frames: FrameReader
  private readonly riva: RivaReader
  private readonly reflex: ReflexReader
  private readonly pc: PcMeter
  private load?: ReturnType<PcMeter['look']>
  private loadAt: number
  private readonly gpu = new Map<GpuSource, { reading: GpuReading; at: number }>()
  private gpuSince: number
  private heat?: { value?: number; from: SourceName | 'none'; at: number }
  private generation = new Generation()
  private generationOf?: number
  private startedAt = new Map<number, number>()
  private readonly health = new Health()

  constructor(private readonly now: () => number = Date.now, pc = new PcMeter()) {
    this.frames = new FrameReader(now)
    this.riva = new RivaReader(now)
    this.reflex = new ReflexReader(now)
    this.pc = pc
    this.load = pc.look()
    this.loadAt = this.gpuSince = now()
  }

  get sources(): LiveSources { return this.health.sources }

  hearFrame(line: string): void { this.frames.hear(line) }

  hear(news: News): void {
    if (news.kind === 'riva') this.riva.hear(news.frames)
    else if (news.kind === 'reflex') this.reflex.hear(news.frame)
    else if (news.kind === 'heat') this.heat = { value: news.value, from: news.source ?? 'none', at: this.now() }
    else if (news.kind === 'program' && news.startedAt !== undefined) this.startedAt.set(news.pid, news.startedAt)
    else if (news.kind === 'gpu') this.hearGpu(news.source, news.reading)
  }

  hearGpu(source: GpuSource, reading: GpuReading): void {
    this.gpu.set(source, { reading, at: this.now() })
  }

  /** The game is on another card, or the last numbers are old. */
  forgetGpu(): void {
    this.gpu.clear()
    this.gpuSince = this.now()
  }

  hears(source: GpuSource): boolean {
    const heard = this.gpu.get(source)
    return heard !== undefined && this.now() - heard.at <= GPU_FRESH_MS
  }

  /** Only of a program that RivaTuner is in, because the overlay can show in no other. */
  programOf(pid: number): string | undefined {
    return this.riva.programOf(pid)
  }

  /** Call twice a second. `shown`: the metrics that the user sees. `unseen`: RivaTuner is not in the game in front. */
  look(pid: number | undefined, shown: ReadonlySet<Metric>, unseen = false): void {
    const now = this.now()
    this.frames.tidy()
    this.riva.tidy()
    if (now - this.loadAt >= LOAD_MS && (shown.has('cpu') || shown.has('cpuCore') || shown.has('memory'))) {
      this.load = this.pc.look()
      this.loadAt = now
    }
    if (pid !== this.generationOf) this.generation = new Generation()
    this.generationOf = pid
    if (pid !== undefined) this.generation.look(this.rates(pid), now)
    const latency = pid === undefined ? undefined : this.latency(pid, COMPARE_MS)
    this.health.look({
      helper: this.helper,
      presentmon: this.presentmon,
      game: pid !== undefined,
      unseen,
      frames: pid === undefined ? undefined : this.fromRiva(pid) ? 'rivatuner' : this.frames.programOf(pid) === undefined ? undefined : 'presentmon',
      latency: latency?.from,
      latencyShort: latency?.short,
      gpu: GPU_ORDER.find((source) => this.hears(source)),
      gpuLate: pid !== undefined && GPU_METRICS.some((metric) => shown.has(metric)) && now - this.gpuSince > GPU_LATE_MS,
      heat: this.freshHeat?.from
    }, now)
  }

  /** Works out one number, of the last `ms` where it has a period. */
  value(metric: Metric, pid: number | undefined, ms: number): number | undefined {
    const gpu = (part: keyof GpuReading): number | undefined => {
      for (const source of GPU_ORDER) {
        const value = this.hears(source) ? this.gpu.get(source)!.reading[part] : undefined
        if (value !== undefined) return value
      }
      return undefined
    }
    switch (metric) {
      case 'gpu': return gpu('use')
      case 'gpuTemp': return gpu('temperature')
      case 'gpuPower': return gpu('power')
      case 'gpuClock': return gpu('clock')
      case 'gpuFan': return gpu('fan')
      case 'gpuMemory': {
        const memory = gpu('memoryMb')
        return memory === undefined ? undefined : memory / 1024
      }
      case 'cpu': return this.load?.cpu
      case 'cpuCore': return this.load?.cpuCore
      case 'memory': return this.load?.memory
      case 'cpuTemp': return this.freshHeat?.value
      case 'time': return this.now()
    }
    if (pid === undefined) return undefined
    if (metric === 'session') {
      const started = this.startedAt.get(pid)
      return started === undefined ? undefined : Math.max(0, this.now() - started)
    }
    switch (metric) {
      case 'fps': return rateOf(this.times(pid, ms))
      case 'low': return lowOf(this.times(pid, ms), this.generation.together(ms, this.now()))
      case 'frameTime': return average(this.times(pid, ms))
      case 'gpuTime': return average(this.frames.recent(pid, 'gpu', ms))
      case 'cpuTime': return average(this.frames.recent(pid, 'cpu', ms))
      case 'latency': return this.latency(pid, ms)?.value
      case 'real': return this.generation.active ? this.rendered(pid, Math.max(ms, COMPARE_MS)) ?? (this.generation.rivaCountsRendered ? rateOf(this.riva.recent(pid, ms)) : undefined) : undefined
    }
  }

  private get freshHeat() {
    return this.heat && this.now() - this.heat.at <= HEAT_FRESH_MS ? this.heat : undefined
  }

  get generating(): boolean { return this.generation.active }

  /** The way to the screen is guessed, at least in part. */
  latencyEstimated(pid: number, ms: number): boolean {
    const { from, short } = this.latency(pid, ms) ?? {}
    // Frame generation also holds each real frame back, and Reflex does not say for how long.
    return from === 'estimate' || short === true || (from === 'reflex' && this.generation.active)
  }

  private fromRiva(pid: number): boolean {
    return this.riva.programOf(pid) !== undefined && !(this.generation.rivaCountsRendered && this.frames.programOf(pid) !== undefined)
  }

  /** Of the frames that reach the screen. RivaTuner's come at once, PresentMon's about half a second late. */
  private times(pid: number, ms: number): number[] {
    return this.fromRiva(pid) ? this.riva.recent(pid, ms) : this.frames.recent(pid, 'between', ms)
  }

  private rates(pid: number): Rates {
    return { shown: rateOf(this.frames.recent(pid, 'between', COMPARE_MS)), riva: rateOf(this.riva.recent(pid, COMPARE_MS)), rendered: this.rendered(pid, COMPARE_MS) }
  }

  /** Frames per second of the game itself, when anything says so. */
  private rendered(pid: number, ms: number): number | undefined {
    const ratio = this.frames.generatedRatio(pid, ms)
    const shown = ratio && rateOf(this.frames.recent(pid, 'between', ms))
    if (ratio && shown) return shown / ratio
    const time = this.reflex.average(pid, 'frameTime', ms) ?? average(this.frames.recent(pid, 'simulation', ms))
    return time && 1000 / time
  }

  private latency(pid: number, ms: number): { value: number; from: SourceName; short?: true } | undefined {
    // The game's own word, from the input to the screen. Many games say it only while a program such as NVIDIA's overlay asks.
    const reported = average(this.frames.recent(pid, 'reported', ms))
    if (reported !== undefined) return { value: reported, from: 'presentmon' }
    // A click waits for the next frame of the game to begin: half a frame, on average. NVIDIA's number has that wait too.
    const rate = this.rendered(pid, ms) ?? rateOf(this.times(pid, ms))
    const wait = rate ? 500 / rate : 0
    const beforeReflex = this.reflex.knowsInput(pid, ms) ? 0 : wait
    const toPresent = this.reflex.average(pid, 'toPresent', ms)
    const untilShown = average(this.frames.recent(pid, 'untilShown', ms))
    if (toPresent !== undefined && untilShown !== undefined) return { value: beforeReflex + toPresent + untilShown, from: 'reflex' }
    const toGpuEnd = this.reflex.average(pid, 'toGpuEnd', ms)
    if (toGpuEnd !== undefined && untilShown === undefined) return { value: beforeReflex + toGpuEnd, from: 'reflex', short: true }
    const estimated = average(this.frames.recent(pid, 'estimated', ms))
    return estimated === undefined ? undefined : { value: wait + estimated, from: 'estimate' }
  }
}
