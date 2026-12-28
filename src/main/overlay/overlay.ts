import { DEFAULT_OVERLAY, EXAMPLE, periodOf, refreshOf, type Metric, type OverlayConfig, type OverlayState, type Sample } from '../../shared/overlay'
import { Measurements } from './measure'
import { NVIDIA, type Card, type FrontWindow, type Helper, type News, type Source, type Sources } from './sources'

export interface OverlayWindow {
  /** Windows' number for it. */
  handle: number
  /** `front`: where the game is. Missing: the main display. */
  configure(config: OverlayConfig, front: FrontWindow | undefined): void
  sample(sample: Sample): void
  setVisible(on: boolean): void
  /** Puts it above a game that has put itself on top since. */
  raise(): void
  close(): void
}

export interface OverlayOptions {
  config(): OverlayConfig | undefined
  /** The user turned it on or off. Not called when the app closes. */
  onSwitch?(on: boolean): void
  openWindow(): OverlayWindow
  shortcuts: { register(accelerator: string, run: () => void): boolean; unregister(accelerator: string): void }
  sources: Sources
}

/** Looks this often at the processor, at the state of the sources, and at least for the game in front. */
const LOOK_EVERY_MS = 500

/** Between two tries to go above the game. Each one can disturb the mouse in the game, so they become rarer when they do not last. */
const RAISE_AGAIN_MS = { first: 500, most: 10_000, calm: 30_000 }

/** They fill the screen or draw all the time, and are never the game. */
const NOT_GAMES = /^(dwm|explorer|chrome|msedge|msedgewebview2|firefox|opera|brave|vivaldi|wallpaper(32|64)|vlc|obs(32|64)|searchhost|startmenuexperiencehost|shellexperiencehost|applicationframehost|lockapp|claude|discord|steamwebhelper|game library|electron)(\.exe)?$/i

/** How often the helper looks. The slow pace is enough to notice a game, and for numbers that change slowly. */
const PACE_MS = { fast: 100, slow: 250 }

const divisor = (a: number, b: number): number => (b === 0 ? a : divisor(b, a % b))

/** Turns the overlay on and off, and brings the numbers to it. Nothing here runs while it is off. */
export class Overlay {
  onChange: () => void = () => {}
  /** Open while the overlay is on, or its preview. */
  private window?: OverlayWindow
  private previewing = false
  private running: Source[] = []
  private nvidia?: Source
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
  private covered = false
  private raised = { at: -Infinity, wait: 0 }
  /** The game that is measured, and where it was when last in front. */
  private target?: { pid: number; program: string; place: FrontWindow }
  private taken?: string
  private shortcut?: string
  /** Ending the programs takes a moment. The next start waits for it. */
  private stopping: Promise<unknown> = Promise.resolve()
  /** Changes with every start and stop. */
  private round = 0
  private applied = ''
  private told = ''

  constructor(private readonly options: OverlayOptions) {}

  get state(): OverlayState {
    const on = this.timer !== undefined
    return { on, ...(this.previewing && { preview: true as const }), ...(this.target && { program: this.target.program }), ...(on && { sources: this.measured.sources }), ...(this.taken && { problem: this.taken }) }
  }

  private get config(): OverlayConfig {
    return this.options.config() ?? DEFAULT_OVERLAY
  }

  /** Call when the settings may have changed. */
  update(): void {
    this.bind()
    if (this.timer !== undefined) this.beat()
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
    this.options.onSwitch?.(on)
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
    else this.window?.sample(this.held)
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
    this.measured = new Measurements()
    this.lookedAt = 0
    this.held = { values: {} }
    this.due.clear()
    this.orders.clear()
    this.front = this.target = this.card = undefined
    this.covered = false
    this.raised = { at: -Infinity, wait: 0 }
    this.openWindow()
    this.order('window', this.window!.handle)
    this.configure()
    this.beat()
    void this.stopping.then(() => {
      if (round !== this.round) return
      const { measured } = this
      const { sources } = this.options
      // What a stopped source still says belongs to another round.
      const mine = <T extends unknown[]>(hear: (...news: T) => void) => (...news: T): void => { if (round === this.round) hear(...news) }
      this.running.push(
        sources.helper(mine((news) => this.hear(news)), mine((end) => {
          measured.helper = end
          this.front = undefined
          this.covered = false
        }), (helper) => {
          this.helper = helper
          for (const order of this.orders.values()) helper.tell(order)
        }),
        sources.presentmon(mine((line) => {
          measured.presentmon = 'running'
          measured.hearFrame(line)
        }), mine((end) => { measured.presentmon = end }))
      )
    })
  }

  private hear(news: News): void {
    this.measured.helper = 'running'
    if (news.kind === 'front') this.front = news.front
    else if (news.kind === 'covered') this.covered = news.covered
    else if (news.kind === 'card') this.useCard(news.card)
    else this.measured.hear(news)
  }

  /** NVIDIA's own tool knows the most about its cards. For others, and when it fails, the helper asks elsewhere. */
  private useCard(card: Card): void {
    if (JSON.stringify(card) === JSON.stringify(this.card)) return
    this.card = card
    const { measured, round } = this
    measured.forgetGpu()
    this.end(this.nvidia)
    this.nvidia = card.vendor === NVIDIA ? this.options.sources.nvidia(card, (reading) => { if (round === this.round && this.card === card) measured.hearGpu('nvidia', reading) }) : undefined
  }

  private order(word: string, value: number): void {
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
    clearInterval(this.timer)
    this.timer = this.target = this.helper = undefined
    this.closeWindow()
    for (const source of [this.nvidia, ...this.running.splice(0)]) this.end(source)
    this.nvidia = undefined
  }

  private end(source: Source | undefined): void {
    if (source) this.stopping = Promise.all([this.stopping, source.stop().catch(() => undefined)])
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
      this.look()
      if (this.covered) this.raise(now)
    }
    if (pid !== before) {
      this.held = { values: {} }
      this.due.clear()
    }
    if (this.refresh(now) && !this.previewing) this.window?.sample(this.held)
    this.configure()
    this.tell()
  }

  /** Many games are always on top too, and go above the overlay when they open or change their display mode. */
  private raise(now: number): void {
    const { at, wait } = this.raised
    if (now - at < wait) return
    this.window?.raise()
    this.raised = { at: now, wait: now - at > RAISE_AGAIN_MS.calm ? RAISE_AGAIN_MS.first : Math.min(wait * 2, RAISE_AGAIN_MS.most) }
  }

  private look(): void {
    const { measured, shown, target } = this
    measured.look(target?.pid, shown)
    this.order('game', target?.pid ?? 0)
    this.order('cards', measured.hears('nvidia') ? 0 : 1)
    const fast = target && (['fps', 'real', 'low', 'frameTime', 'latency'] as const).some((metric) => shown.has(metric) && refreshOf(metric, this.config) <= PACE_MS.slow)
    this.order('pace', fast ? PACE_MS.fast : PACE_MS.slow)
  }

  /** Works out the numbers whose time has come, and only those that the user sees. Says whether there were any. */
  private refresh(now: number): boolean {
    const { config, measured, target } = this
    const due = [...this.shown].filter((metric) => now >= (this.due.get(metric) ?? 0) - this.every / 2)
    if (due.length === 0) return false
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
    return true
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

  private configure(): void {
    if (!this.window) return
    const { config, target } = this
    const key = JSON.stringify([config, target?.place])
    if (key !== this.applied) this.window.configure(config, target?.place)
    this.applied = key
    this.window.setVisible(this.previewing || target !== undefined || !config.onlyInGame)
  }

  /** Only news, because every call sends the whole library to the interface. */
  private tell(): void {
    const now = JSON.stringify(this.state)
    if (now === this.told) return
    this.told = now
    this.onChange()
  }
}
