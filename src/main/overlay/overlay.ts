import { DEFAULT_OVERLAY, EXAMPLE, type Metric, type OverlayConfig, type OverlayState, type Sample } from '../../shared/overlay'
import { FrameReader } from './frames'
import { findPresentMon, PcMeter, watchFrames, watchFront, watchGpu, type FrontWindow, type GpuReading, type Source } from './sources'

export interface OverlayWindow {
  /** `front`: where the game is. Missing: the main display. */
  configure(config: OverlayConfig, front: FrontWindow | undefined): void
  sample(sample: Sample): void
  setVisible(on: boolean): void
  close(): void
}

export interface OverlayOptions {
  config(): OverlayConfig | undefined
  openWindow(): OverlayWindow
  shortcuts: { register(accelerator: string, run: () => void): boolean; unregister(accelerator: string): void }
  sources?: {
    findPresentMon: typeof findPresentMon
    watchFrames: typeof watchFrames
    watchGpu: typeof watchGpu
    watchFront: typeof watchFront
  }
}

const SAMPLE_EVERY_MS = 500

/** They fill the screen or draw all the time, and are never the game. */
const NOT_GAMES = /^(dwm|explorer|chrome|msedge|msedgewebview2|firefox|opera|brave|vivaldi|wallpaper(32|64)|vlc|obs(32|64)|searchhost|startmenuexperiencehost|shellexperiencehost|applicationframehost|lockapp|claude|discord|steamwebhelper|game library|electron)(\.exe)?$/i

const TROUBLE = {
  missing: 'The frame rate needs PresentMon, which comes with RivaTuner Statistics Server and MSI Afterburner. Install one of them, then turn the overlay off and on.',
  ended: 'PresentMon stopped, so there is no frame rate. Your Windows account may need to be in the group Performance Log Users.'
}

/** Turns the overlay on and off, and brings the numbers to it. Nothing here runs while it is off. */
export class Overlay {
  onChange: () => void = () => {}
  private readonly sources: NonNullable<OverlayOptions['sources']>
  /** Open while the overlay is on, or its preview. */
  private window?: OverlayWindow
  private previewing = false
  private running: Source[] = []
  private timer?: NodeJS.Timeout
  private frames = new FrameReader()
  private pc = new PcMeter()
  private gpu?: GpuReading
  private heat?: number
  private front?: FrontWindow
  /** The game that is measured, and where it was when last in front. */
  private target?: { pid: number; program: string; place: FrontWindow }
  private trouble?: string
  private taken?: string
  private shortcut?: string
  /** Ending the programs takes a moment. The next start waits for it. */
  private stopping: Promise<unknown> = Promise.resolve()
  /** Changes with every start and stop. */
  private round = 0
  private applied = ''
  private told = ''

  constructor(private readonly options: OverlayOptions) {
    this.sources = options.sources ?? { findPresentMon, watchFrames, watchGpu, watchFront }
  }

  get state(): OverlayState {
    const problem = this.taken ?? this.trouble
    return { on: this.timer !== undefined, ...(this.previewing && { preview: true as const }), ...(this.target && { program: this.target.program }), ...(problem && { problem }) }
  }

  private get config(): OverlayConfig {
    return this.options.config() ?? DEFAULT_OVERLAY
  }

  /** Call when the settings may have changed. */
  update(): void {
    this.bind()
    if (this.window) this.configure()
  }

  /** The shortcut first takes away a preview, because that is what the user sees. */
  toggle(): void {
    if (this.previewing) this.preview(false)
    else this.show(this.timer === undefined)
  }

  show(on: boolean): void {
    if (on === (this.timer !== undefined)) return
    this.previewing = false
    if (on) this.start()
    else this.stop()
    this.tell()
  }

  /** Shows the example numbers where the overlay would be in a game. Measures nothing for it. */
  preview(on: boolean): void {
    if (on === this.previewing) return
    this.previewing = on
    if (on) {
      this.openWindow()
      this.window?.sample(EXAMPLE)
    } else if (this.timer === undefined) this.closeWindow()
    else this.window?.sample(this.sample())
    this.configure()
    this.tell()
  }

  /** Safe to call again. */
  async close(): Promise<void> {
    this.previewing = false
    this.stop()
    if (this.shortcut) this.options.shortcuts.unregister(this.shortcut)
    this.shortcut = undefined
    await this.stopping
  }

  private bind(): void {
    const { enabled, shortcut } = this.config
    const wanted = enabled ? shortcut : undefined
    if (wanted === this.shortcut && !this.taken) return
    if (this.taken && wanted && this.taken.startsWith(`${wanted} `)) return
    if (this.shortcut) this.options.shortcuts.unregister(this.shortcut)
    this.shortcut = this.taken = undefined
    if (wanted && this.options.shortcuts.register(wanted, () => this.toggle())) this.shortcut = wanted
    else if (wanted) this.taken = `${wanted} is used by another program. Choose another shortcut.`
    this.tell()
  }

  private start(): void {
    const round = ++this.round
    this.frames = new FrameReader()
    this.pc = new PcMeter()
    this.pc.look()
    this.gpu = this.heat = this.front = this.target = this.trouble = undefined
    this.openWindow()
    this.configure()
    this.timer = setInterval(() => this.tick(), SAMPLE_EVERY_MS)
    void this.stopping.then(async () => {
      if (round !== this.round) return
      this.running.push(
        this.sources.watchGpu((reading) => { if (round === this.round) this.gpu = reading }),
        this.sources.watchFront((front) => { if (round === this.round) this.front = front }, (heat) => { if (round === this.round) this.heat = heat })
      )
      const program = await this.sources.findPresentMon()
      if (round !== this.round) return
      if (!program) return this.fail(TROUBLE.missing)
      this.running.push(this.sources.watchFrames(program, (line) => { if (round === this.round) this.frames.hear(line) }, () => { if (round === this.round) this.fail(TROUBLE.ended) }))
    })
  }

  private stop(): void {
    this.round++
    clearInterval(this.timer)
    this.timer = this.target = this.trouble = undefined
    this.closeWindow()
    const ending = this.running.splice(0)
    if (ending.length > 0) this.stopping = Promise.all([this.stopping, ...ending.map((source) => source.stop().catch(() => undefined))])
  }

  private openWindow(): void {
    if (this.window) return
    this.window = this.options.openWindow()
    this.applied = ''
  }

  private closeWindow(): void {
    this.window?.close()
    this.window = undefined
  }

  private fail(problem: string): void {
    this.trouble = problem
    this.tell()
  }

  private tick(): void {
    this.frames.tidy()
    this.target = this.findTarget()
    if (!this.previewing) this.window?.sample(this.sample())
    this.configure()
    this.tell()
  }

  private findTarget(): Overlay['target'] {
    const { front, frames, target } = this
    if (front && (front.full || this.config.windowed)) {
      const program = frames.programOf(front.pid)
      if (program && !NOT_GAMES.test(program)) return { pid: front.pid, program, place: front }
    }
    // The game can still be on show while the user does something on another display.
    return target && frames.programOf(target.pid) ? target : undefined
  }

  private configure(): void {
    if (!this.window) return
    const { config, target } = this
    const key = JSON.stringify([config, target?.place])
    if (key !== this.applied) this.window.configure(config, target?.place)
    this.applied = key
    this.window.setVisible(this.previewing || target !== undefined || !config.onlyInGame)
  }

  private sample(): Sample {
    const { gpu, target } = this
    const pc = this.pc.look()
    const stats = target && this.frames.stats(target.pid)
    const values: Partial<Record<Metric, number>> = {
      fps: stats?.fps, low: stats?.low, frameTime: stats?.frameTime, latency: stats?.latency, gpuTime: stats?.gpuTime, cpuTime: stats?.cpuTime,
      gpu: gpu?.use, gpuTemp: gpu?.temperature, gpuPower: gpu?.power, gpuClock: gpu?.clock, gpuFan: gpu?.fan,
      gpuMemory: gpu?.memoryMb === undefined ? undefined : gpu.memoryMb / 1024,
      cpu: pc.cpu, cpuTemp: this.heat, cpuCore: pc.cpuCore, memory: pc.memory, time: Date.now()
    }
    return { values, ...(stats?.latencyEstimated && { latencyEstimated: true }) }
  }

  /** Only news, because every call sends the whole library to the interface. */
  private tell(): void {
    const now = JSON.stringify(this.state)
    if (now === this.told) return
    this.told = now
    this.onChange()
  }
}
