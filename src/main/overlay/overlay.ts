import { win32 } from 'node:path'
import { DEFAULT_OVERLAY, EXAMPLE, periodOf, refreshOf, type LayoutConfig, type Metric, type OverlayConfig, type OverlayState, type Sample } from '../../shared/overlay'
import { NOT_GAMES, UNSEEN_AFTER_MS, type OverlayGames } from './games'
import { GPU_METRICS, Measurements, RECORDED_METRICS } from './measure'
import { NVIDIA, type Card, type FrontWindow, type Helper, type News, type Source, type Sources } from './sources'
import { writeText } from './text'

/** Shows the example numbers. */
export interface PreviewWindow {
  configure(config: OverlayConfig): void
  close(): void
}

export interface OverlayOptions {
  config(): OverlayConfig | undefined
  /** The user turned it on or off. Not called when the app closes. */
  onSwitch?(on: boolean): void
  openPreview(): PreviewWindow
  /** How much larger Windows shows everything on the display that the game is on. */
  scaleAt(front: FrontWindow): number
  shortcuts: { register(accelerator: string, run: () => void): boolean; unregister(accelerator: string): void }
  sources: Sources
  /** Watches the games that RivaTuner is in. */
  games?: Pick<OverlayGames, 'state' | 'hear' | 'look' | 'forget'>
}

/** Looks this often at the processor, at the state of the sources, and at least for the game in front. */
const LOOK_EVERY_MS = 500

/** A program this young can be a game that RivaTuner is not in yet. */
const LOADING_MS = UNSEEN_AFTER_MS

/** How often the helper looks. The slow pace is enough to notice a game, and for numbers that change slowly. */
const PACE_MS = { fast: 100, slow: 250 }

/** `recording`: PresentMon's, and whether it also follows the graphics card. */
interface Wants { recording?: 'frames' | 'withGpu'; gpu: boolean }
const NOTHING: Wants = { gpu: false }

const divisor = (a: number, b: number): number => (b === 0 ? a : divisor(b, a % b))

/** Turns the overlay on and off, and gives its line to RivaTuner, which draws it in the game. Nothing here runs while it is off. */
export class Overlay {
  onChange: () => void = () => {}
  /** Only for a preview without a game. */
  private window?: PreviewWindow
  /** The look that the preview shows. It can be one that is not saved. */
  private previewing?: LayoutConfig
  private helping?: Source
  private presentmon?: Source
  private nvidia?: Source
  /** Whether the numbers need them now. */
  private wants: Wants = NOTHING
  /** Changes with every start and stop of PresentMon. */
  private take = 0
  private card?: Card
  private helper?: Pick<Helper, 'tell'>
  /** What the helper was last told, by the first word. */
  private orders = new Map<string, string>()
  private timer?: NodeJS.Timeout
  private measured = new Measurements()
  /** Of the timer, which it was started with. */
  private every = 0
  private lookedAt = 0
  /** What the overlay shows. Each number stays until its own time has come. */
  private held: Sample = { values: {} }
  private due = new Map<Metric, number>()
  private front?: FrontWindow
  private frontSince = 0
  private programs = new Map<number, { name: string; startedAt?: number }>()
  private unseen = false
  /** Whether RivaTuner has the line. Undefined: not known yet. */
  private drawn?: boolean
  /** The game that is measured, and where it was when last in front. */
  private target?: { pid: number; program: string; place: FrontWindow }
  private taken?: string
  private shortcut?: string
  /** Ending the programs takes a moment. The next start waits for it. */
  private stopping: Promise<unknown> = Promise.resolve()
  /** Changes with every start and stop. */
  private round = 0
  private told = ''
  /** The settings that the preview has. */
  private previewed = ''

  constructor(private readonly options: OverlayOptions) {}

  get state(): OverlayState {
    const on = this.timer !== undefined
    const problem = this.taken ?? (this.target && this.drawn === false ? 'RivaTuner does not take the overlay. Install its newest version.' : undefined)
    return { on, ...(this.previewing && { preview: true as const }), ...(this.target && { program: this.target.program }), ...(on && { sources: this.measured.sources }), ...(problem && { problem }), ...this.options.games?.state }
  }

  private get config(): OverlayConfig {
    return this.options.config() ?? DEFAULT_OVERLAY
  }

  /** Call when the settings may have changed. */
  update(): void {
    this.bind()
    if (this.timer !== undefined) this.beat()
    this.draw()
  }

  /** The shortcut first takes away a preview, because that is what the user sees. */
  toggle(): void {
    if (this.previewing) this.preview()
    else this.show(this.timer === undefined)
  }

  show(on: boolean): void {
    if (on === (this.timer !== undefined)) return
    this.previewing = undefined
    if (on) this.start()
    else this.stop()
    this.options.onSwitch?.(on)
    this.tell()
  }

  /** Shows the example numbers where the overlay would be in a game, or takes them away. Measures nothing for it. */
  preview(look?: LayoutConfig): void {
    if (look === this.previewing) return
    this.previewing = look
    this.draw()
    this.tell()
  }

  /** Does not bring back a preview that has ended. */
  changePreview(look: LayoutConfig): void {
    if (this.previewing) this.preview(look)
  }

  /** Safe to call again. */
  async close(): Promise<void> {
    this.previewing = undefined
    this.stop()
    if (this.shortcut) this.options.shortcuts.unregister(this.shortcut)
    this.shortcut = undefined
    await this.stopping
  }

  private bind(): void {
    const { enabled, shortcut } = this.config
    const wanted = enabled ? shortcut : undefined
    if (wanted === this.shortcut && !this.taken) return
    if (this.shortcut) this.options.shortcuts.unregister(this.shortcut)
    this.shortcut = this.taken = undefined
    if (wanted && this.options.shortcuts.register(wanted, () => this.toggle())) this.shortcut = wanted
    else if (wanted) this.taken = `${wanted} is used by another program. Choose another shortcut.`
    this.tell()
  }

  private start(): void {
    const round = ++this.round
    this.measured = new Measurements()
    this.lookedAt = 0
    this.held = { values: {} }
    this.due.clear()
    this.orders.clear()
    this.front = this.target = this.card = undefined
    this.unseen = false
    this.drawn = undefined
    this.options.games?.forget()
    this.wants = NOTHING
    this.programs.clear()
    this.beat()
    void this.stopping.then(() => {
      if (round !== this.round) return
      const { measured } = this
      const { sources } = this.options
      // What a stopped source still says belongs to another round.
      const mine = <T extends unknown[]>(hear: (...news: T) => void) => (...news: T): void => { if (round === this.round) hear(...news) }
      this.helping = sources.helper(mine((news) => this.hear(news)), mine((end) => {
        measured.helper = end
        this.front = undefined
      }), (helper) => {
        this.helper = helper
        for (const order of this.orders.values()) helper.tell(order)
      })
    })
  }

  /** The program in front, when it fills the screen and is not known to be anything but a game. */
  private get candidate(): { name: string; startedAt?: number } | undefined {
    const program = this.front?.full ? this.programs.get(this.front.pid) : undefined
    return program?.name && !NOT_GAMES.test(program.name) ? program : undefined
  }

  /** Each of these programs costs the game a little, so it runs only during a game, and only for numbers that show. */
  private runSources(now: number): void {
    const { shown, target, measured, wants } = this
    const need = (metrics: readonly Metric[]): boolean => metrics.some((metric) => shown.has(metric))
    // Windows holds every game up for a moment when a recording starts. Nobody sees that while the game loads.
    const { startedAt } = this.candidate ?? {}
    const loading = startedAt !== undefined && now - startedAt < LOADING_MS
    const recording = (target || loading) && need(RECORDED_METRICS) ? (shown.has('gpuTime') ? 'withGpu' : 'frames') : undefined
    this.wants = { recording, gpu: target !== undefined && need(GPU_METRICS) }
    if (this.wants.recording !== wants.recording) {
      const take = ++this.take
      this.end(this.presentmon)
      this.presentmon = undefined
      measured.presentmon = 'starting'
      // Two recordings with one name would end each other.
      if (recording) void this.stopping.then(() => {
        if (take !== this.take) return
        this.presentmon = this.options.sources.presentmon((line) => {
          if (take !== this.take) return
          measured.presentmon = 'running'
          measured.hearFrame(line)
        }, (end) => { if (take === this.take) measured.presentmon = end }, recording === 'withGpu')
      })
    }
    if (this.wants.gpu !== wants.gpu) {
      measured.forgetGpu()
      this.runNvidia()
    }
  }

  /** NVIDIA's own tool knows the most about its cards. For others, and when it fails, the helper asks elsewhere. */
  private runNvidia(): void {
    const { measured, card } = this
    this.end(this.nvidia)
    let mine: Source | undefined
    this.nvidia = mine = this.wants.gpu && card?.vendor === NVIDIA ? this.options.sources.nvidia(card, (reading) => { if (this.nvidia === mine) measured.hearGpu('nvidia', reading) }) : undefined
  }

  private hear(news: News): void {
    this.measured.helper = 'running'
    if (news.kind === 'front') {
      if (news.front?.pid !== this.front?.pid) this.frontSince = Date.now()
      this.front = news.front
    } else if (news.kind === 'drawn') this.drawn = news.drawn
    else if (news.kind === 'apps') this.options.games?.hear(news)
    else if (news.kind === 'card') this.useCard(news.card)
    else {
      if (news.kind === 'program') this.programs.set(news.pid, { name: win32.basename(news.path), startedAt: news.startedAt })
      this.measured.hear(news)
    }
  }

  private useCard(card: Card): void {
    if (JSON.stringify(card) === JSON.stringify(this.card)) return
    this.card = card
    this.measured.forgetGpu()
    this.runNvidia()
  }

  private order(word: string, value: number | string): void {
    const order = `${word} ${value}`
    if (this.orders.get(word) === order) return
    this.orders.set(word, order)
    this.helper?.tell(order)
  }

  /** Starts the timer, or changes its pace. */
  private beat(): void {
    // Every number can have its own pace, and all of them must fall on a beat.
    const every = [...this.shown].reduce((all, metric) => divisor(all, refreshOf(metric, this.config)), LOOK_EVERY_MS)
    if (this.timer !== undefined && every === this.every) return
    clearInterval(this.timer)
    this.every = every
    this.timer = setInterval(() => this.tick(), every)
  }

  private stop(): void {
    this.round++
    this.take++
    clearInterval(this.timer)
    this.timer = this.target = this.helper = undefined
    this.options.games?.forget()
    this.closeWindow()
    for (const source of [this.nvidia, this.presentmon, this.helping]) this.end(source)
    this.nvidia = this.presentmon = this.helping = undefined
  }

  private end(source: Source | undefined): void {
    if (source) this.stopping = Promise.all([this.stopping, source.stop().catch(() => undefined)])
  }

  private closeWindow(): void {
    this.window?.close()
    this.window = undefined
  }

  private get shown(): Set<Metric> {
    return new Set(this.config.groups.flatMap(({ show }) => show))
  }

  private tick(): void {
    const before = this.target?.pid
    this.target = this.findTarget()
    const pid = this.target?.pid
    const now = Date.now()
    if (now - this.lookedAt >= LOOK_EVERY_MS - this.every / 2 || pid !== before) {
      this.lookedAt = now
      this.look(now)
    }
    if (pid !== before) {
      this.held = { values: {} }
      this.due.clear()
      // A game that starts gets the saved overlay with its own numbers.
      if (pid) this.previewing = undefined
    }
    this.refresh(now)
    this.draw()
    this.tell()
  }

  private look(now: number): void {
    const { measured, shown, target } = this
    if (target) this.unseen = false
    else if (this.candidate && now - this.frontSince >= UNSEEN_AFTER_MS) this.unseen = true
    this.options.games?.look({
      front: this.front, target: target?.pid, drawing: target !== undefined && this.drawn === true && this.orders.get('draw') !== 'draw -',
      draws: (pid) => this.programOf(pid) !== undefined, startedAt: (pid) => this.programs.get(pid)?.startedAt
    })
    this.runSources(now)
    measured.look(target?.pid, shown, this.unseen)
    this.order('game', target?.pid ?? 0)
    this.order('cards', this.wants.gpu && !measured.hears('nvidia') ? 1 : 0)
    const fast = target && (['fps', 'real', 'low', 'frameTime', 'latency'] as const).some((metric) => shown.has(metric) && refreshOf(metric, this.config) <= PACE_MS.slow)
    this.order('pace', fast ? PACE_MS.fast : PACE_MS.slow)
  }

  /** Works out the numbers whose time has come, and only those that the user sees. */
  private refresh(now: number): void {
    const { config, measured, target } = this
    const due = [...this.shown].filter((metric) => now >= (this.due.get(metric) ?? 0) - this.every / 2)
    if (due.length === 0) return
    const held: Sample = { ...this.held, values: { ...this.held.values } }
    for (const metric of due) {
      const period = periodOf(metric, config.metrics)
      const refresh = refreshOf(metric, config)
      held.values[metric] = measured.value(metric, target?.pid, period)
      if (metric === 'latency') held.latencyEstimated = target && measured.latencyEstimated(target.pid, period) ? true : undefined
      if (metric === 'real') held.generating = measured.generating || undefined
      // A late beat must not make every one after it late.
      this.due.set(metric, Math.max((this.due.get(metric) ?? now) + refresh, now + refresh / 2))
    }
    this.held = held
  }

  private findTarget(): Overlay['target'] {
    const { front, target } = this
    if (front && (front.full || this.config.windowed)) {
      const program = this.programOf(front.pid)
      if (program && !NOT_GAMES.test(program)) return { pid: front.pid, program, place: front }
    }
    // The game can still be on show while the user does something on another display.
    // And one that is frozen or loading, in front, is still the game.
    return target && (front?.pid === target.pid || this.programOf(target.pid)) ? target : undefined
  }

  private programOf(pid: number): string | undefined {
    return this.measured.programOf(pid)
  }

  /** In a game RivaTuner has the line, also of a preview. */
  private draw(): void {
    const { target, previewing } = this
    const config = previewing ? { ...this.config, ...previewing } : this.config
    if (this.timer !== undefined) {
      const text = target && writeText(config, previewing ? EXAMPLE : this.held, this.options.scaleAt(target.place))
      this.order('draw', text ? Buffer.from(text).toString('base64') : '-')
    }
    if (!previewing || target) return this.closeWindow()
    const key = JSON.stringify(config)
    if (this.window && key === this.previewed) return
    this.window ??= this.options.openPreview()
    this.window.configure(config)
    this.previewed = key
  }

  /** Only news, because every call sends the whole library to the interface. */
  private tell(): void {
    const now = JSON.stringify(this.state)
    if (now === this.told) return
    this.told = now
    this.onChange()
  }
}
