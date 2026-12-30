import { win32 } from 'node:path'
import { DEFAULT_OVERLAY, FOCUS_SHORTCUT } from '../shared/overlay'
import { isExtra } from '../shared/extras'
import type { Game, LibrarySnapshot } from '../shared/types'
import { belongsTo, findGameFiles, type GameFiles } from './hdr/game-files'
import { findHoles, isInside, type ScreenWindow } from './focus-holes'
import type { Box } from './overlay/place'
import type { FrontWindow, Helper, News } from './overlay/sources'

export interface Monitor {
  id: number
  bounds: Box
  /** In real pixels. */
  real: Box
  scale: number
}

export interface Cover {
  /** Leaves these places open, from the top left corner of the monitor. */
  open(holes: Box[]): void
  remove(fade: boolean): void
}

export interface FocusOptions {
  /** Tells which window is in front. Runs only while focus mode is on and there is a second monitor. */
  watch(onNews: (news: News) => void, onEnd: () => void): Helper
  screen: {
    monitors(): Monitor[]
    /** The one that a window is on, given in real pixels. */
    monitorOf(window: FrontWindow): number
    /** The monitor, and the place on it from its top left corner. */
    cursor(): { on: number; x: number; y: number }
  }
  /** A black window over a whole monitor, which never takes the focus. `fade`: slowly enough to be easy on the eyes. */
  cover(monitor: Monitor, how: { holes: Box[]; fade: boolean }): Cover
  shortcuts: { register(accelerator: string, run: () => void): boolean; unregister(accelerator: string): void }
  /** The user pressed the shortcut. */
  onToggle(): void
  findFiles?(game: Game): Promise<GameFiles>
  /** The game that an emulator was started with. */
  emulated?(pid: number): string | undefined
}

/** How often it looks at the cursor, and only while a game is in front. */
const LOOK_EVERY_MS = 150
/** So long must a game be in front, or the cursor be away, so that nothing flickers. */
const CALM_MS = 1000

/** Covers the other monitors with black while a game from the library fills one, until something else is in front. */
export class FocusMode {
  /** Called when `problem` has changed. */
  onChange: () => void = () => {}
  problem?: string
  private shortcut = ''
  /** Just turned on, so the user is waiting for the black. */
  private eager = false
  private games: Game[] = []
  private on = false
  private fades = true
  private watcher?: Helper
  private stopping: Promise<unknown> = Promise.resolve()
  private front?: FrontWindow
  /** The game, also while an app that stays visible is in front of it. */
  private game?: FrontWindow
  /** The programs of the apps that stay visible. */
  private keep: string[] = []
  private windows: ScreenWindow[] = []
  /** The game is still on the screen. Not when it closed or was minimised. */
  private playing = true
  /** The helper has said where they are. Until then nothing is covered, or they would be black for a moment. */
  private heard = false
  private program?: { pid: number; path: string }
  /** The programs that were asked about, by path. */
  private known = new Map<string, Promise<boolean>>()
  private files = new Map<string, Promise<GameFiles>>()
  private timer?: NodeJS.Timeout
  /** When each monitor last had a reason to be visible. */
  private busy = new Map<number, number>()
  private inFrontSince = 0
  private covers = new Map<number, { key: string; holes: string; cover: Cover }>()
  private closed = false

  constructor(private readonly options: FocusOptions) {}

  /** Call with every news from the library. */
  update({ games, settings, userData }: Pick<LibrarySnapshot, 'games' | 'settings' | 'userData'>): void {
    const mine = (games as Game[]).filter((game) => game.installed && !userData[game.id]?.noFocus && !isExtra(game, userData[game.id]))
    const key = (all: Game[]): string => all.map(({ id, installPath }) => `${id} ${installPath}`).join('\n')
    const other = key(mine) !== key(this.games)
    if (other) this.known.clear()
    this.games = mine
    const on = settings.focusMode === true
    this.eager = on && (this.eager || !this.on)
    this.on = on
    this.bind(settings)
    this.fades = settings.focusFade !== false
    const keep = (settings.focusApps ?? []).map(({ file }) => file)
    if (keep.join('|') !== this.keep.join('|')) {
      this.keep = keep
      if (this.timer) this.follow()
    }
    this.refresh()
    // The game in front may be one that was just left out or let in again.
    if (other && this.front) void this.look()
  }

  private bind({ focusShortcut = FOCUS_SHORTCUT, overlay = DEFAULT_OVERLAY }: LibrarySnapshot['settings']): void {
    if (this.closed || (focusShortcut === this.shortcut && !this.problem && !(overlay.enabled && overlay.shortcut === focusShortcut))) return
    const { shortcuts } = this.options
    if (this.shortcut) shortcuts.unregister(this.shortcut)
    this.shortcut = ''
    const before = this.problem
    this.problem = undefined
    if (focusShortcut && overlay.enabled && overlay.shortcut === focusShortcut) this.problem = 'The performance overlay uses these keys. Choose others.'
    else if (focusShortcut && shortcuts.register(focusShortcut, () => this.options.onToggle())) this.shortcut = focusShortcut
    else if (focusShortcut) this.problem = 'Another program uses these keys. Choose others.'
    if (this.problem !== before) this.onChange()
  }

  /** Call when a monitor came or went. */
  refresh(): void {
    const wanted = this.on && !this.closed && this.options.screen.monitors().length > 1
    if (wanted && !this.watcher) this.start()
    else if (!wanted && this.watcher) this.stop()
  }

  async close(): Promise<void> {
    this.closed = true
    if (this.shortcut) this.options.shortcuts.unregister(this.shortcut)
    this.shortcut = ''
    this.stop()
    await this.stopping
  }

  private start(): void {
    const current: Helper = this.options.watch(
      (news) => {
        if (this.watcher !== undefined && this.watcher !== current) return
        if (news.kind === 'program') this.program = { pid: news.pid, path: news.path }
        if (news.kind === 'windows' && this.timer) {
          this.windows = news.windows
          this.heard = true
          this.playing = news.playing
          if (!news.playing && this.front?.pid !== this.game?.pid) return this.uncover()
          return this.cover()
        }
        if (news.kind !== 'front') return
        this.front = news.front
        void this.look()
      },
      () => {
        this.front = undefined
        this.uncover()
      }
    )
    this.watcher = current
  }

  private stop(): void {
    const { watcher } = this
    this.uncover()
    this.watcher = this.front = this.program = undefined
    if (watcher) this.stopping = Promise.all([this.stopping, watcher.stop().catch(() => undefined)])
  }

  private async look(): Promise<void> {
    const { front, program } = this
    const isGame = !!front?.full && program?.pid === front.pid && (await this.isOpenGame(program))
    // Something else can have come to the front during the question.
    if (front !== this.front) return
    if (!isGame) {
      this.eager = false
      if (this.timer && this.playing && front && program?.pid === front.pid && this.keep.includes(win32.basename(program.path).toLowerCase())) return
      return this.uncover()
    }
    const same = this.game?.pid === front.pid
    this.game = front
    if (this.timer) return same ? undefined : this.follow()
    this.inFrontSince = this.eager ? 0 : Date.now()
    this.eager = false
    this.busy.clear()
    this.timer = setInterval(() => this.cover(), LOOK_EVERY_MS)
    this.follow()
  }

  /** Asks where the apps that stay visible are. Nothing is asked without any. */
  private follow(): void {
    this.windows = []
    this.playing = true
    this.heard = this.keep.length === 0
    this.watcher?.tell(this.keep.length > 0 && this.game ? `keep ${this.game.pid} ${this.keep.join('|')}` : 'keep 0')
  }

  private cover(): void {
    const { game } = this
    if (!game || !this.heard) return
    const now = Date.now()
    const { screen } = this.options
    const monitors = screen.monitors()
    const holes = new Map(monitors.map((monitor) => [monitor.id, this.windows.length > 0 ? findHoles(this.windows, monitor) : []]))
    this.busy.set(screen.monitorOf(game), now)
    const { on, ...at } = screen.cursor()
    // On an app that stays visible, the user has what they came for.
    if (!isInside(at, holes.get(on) ?? [])) this.busy.set(on, now)
    const wanted = new Map(monitors.filter(({ id }) => now - (this.busy.get(id) ?? this.inFrontSince) >= CALM_MS).map((monitor) => [monitor.id, monitor]))
    for (const [id, { key, cover }] of this.covers) {
      const monitor = wanted.get(id)
      if (monitor && JSON.stringify(monitor.bounds) === key) continue
      cover.remove(this.fades)
      this.covers.delete(id)
    }
    for (const [id, monitor] of wanted) {
      const open = holes.get(id)!
      const now = JSON.stringify(open)
      const old = this.covers.get(id)
      if (!old) this.covers.set(id, { key: JSON.stringify(monitor.bounds), holes: now, cover: this.options.cover(monitor, { holes: open, fade: this.fades }) })
      else if (old.holes !== now) {
        old.holes = now
        old.cover.open(open)
      }
    }
  }

  private uncover(): void {
    if (this.timer && this.keep.length > 0) this.watcher?.tell('keep 0')
    clearInterval(this.timer)
    this.timer = this.game = undefined
    this.windows = []
    for (const { cover } of this.covers.values()) cover.remove(this.fades && !this.closed)
    this.covers.clear()
  }

  /** An emulator runs many games, so for one that this app started it knows which. */
  private isOpenGame({ pid, path }: { pid: number; path: string }): boolean | Promise<boolean> {
    const id = this.options.emulated?.(pid)
    return id === undefined ? this.isGame(path) : this.games.some((game) => game.id === id)
  }

  private isGame(path: string): Promise<boolean> {
    let answer = this.known.get(path)
    if (!answer) this.known.set(path, (answer = this.findGame(path).catch(() => false)))
    return answer
  }

  private async findGame(path: string): Promise<boolean> {
    if (!path) return false
    // Some Xbox games run from a place without a drive letter. Then only the name can tell.
    const program = { pid: 0, name: win32.basename(path), ...(/^[a-z]:\\/i.test(path) && { path }) }
    // Most programs are in the folder of their game, so that the others need no look.
    const near = this.games.filter(({ installPath }) => installPath && path.toLowerCase().startsWith(win32.normalize(installPath).toLowerCase()))
    for (const game of new Set([...near, ...this.games])) if (belongsTo(await this.filesOf(game), program)) return true
    return false
  }

  private filesOf(game: Game): Promise<GameFiles> {
    const key = `${game.id} ${game.installPath}`
    let files = this.files.get(key)
    if (!files) this.files.set(key, (files = (this.options.findFiles ?? findGameFiles)(game).catch(() => ({ folders: [], programs: [] }))))
    return files
  }
}
