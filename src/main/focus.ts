import { win32 } from 'node:path'
import { DEFAULT_OVERLAY, FOCUS_SHORTCUT } from '../shared/overlay'
import { isExtra } from '../shared/extras'
import type { Game, LibrarySnapshot } from '../shared/types'
import { belongsTo, findGameFiles, type GameFiles } from './hdr/game-files'
import type { Box } from './overlay/place'
import type { FrontWindow, News, Source } from './overlay/sources'

export interface Monitor { id: number; bounds: Box }

export interface FocusOptions {
  /** Tells which window is in front. Runs only while focus mode is on and there is a second monitor. */
  watch(onNews: (news: News) => void, onEnd: () => void): Source
  screen: {
    monitors(): Monitor[]
    /** The one that a window is on, given in real pixels. */
    monitorOf(window: FrontWindow): number
    cursorOn(): number
  }
  /** A black window over a whole monitor, which never takes the focus. Returns how to take it away. `fade`: slowly enough to be easy on the eyes. */
  cover(monitor: Monitor, fade: boolean): (fade: boolean) => void
  shortcuts: { register(accelerator: string, run: () => void): boolean; unregister(accelerator: string): void }
  /** The user pressed the shortcut. */
  onToggle(): void
  findFiles?(game: Game): Promise<GameFiles>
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
  private watcher?: Source
  private stopping: Promise<unknown> = Promise.resolve()
  private front?: FrontWindow
  private program?: { pid: number; path: string }
  /** The programs that were asked about, by path. */
  private known = new Map<string, Promise<boolean>>()
  private files = new Map<string, Promise<GameFiles>>()
  private timer?: NodeJS.Timeout
  /** When each monitor last had a reason to be visible. */
  private busy = new Map<number, number>()
  private inFrontSince = 0
  private covers = new Map<number, { key: string; remove: (fade: boolean) => void }>()
  private closed = false

  constructor(private readonly options: FocusOptions) {}

  /** Call with every news from the library. */
  update({ games, settings, userData }: Pick<LibrarySnapshot, 'games' | 'settings' | 'userData'>): void {
    const mine = (games as Game[]).filter((game) => game.installed && !isExtra(game, userData[game.id]))
    const key = (all: Game[]): string => all.map(({ id, installPath }) => `${id} ${installPath}`).join('\n')
    if (key(mine) !== key(this.games)) this.known.clear()
    this.games = mine
    const on = settings.focusMode === true
    this.eager = on && (this.eager || !this.on)
    this.on = on
    this.bind(settings)
    this.fades = settings.focusFade !== false
    this.refresh()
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
    const current: Source = this.options.watch(
      (news) => {
        if (this.watcher !== undefined && this.watcher !== current) return
        if (news.kind === 'program') this.program = { pid: news.pid, path: news.path }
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
    this.watcher = this.front = this.program = undefined
    this.uncover()
    if (watcher) this.stopping = Promise.all([this.stopping, watcher.stop().catch(() => undefined)])
  }

  private async look(): Promise<void> {
    const { front, program } = this
    const isGame = !!front?.full && program?.pid === front.pid && (await this.isGame(program.path))
    // Something else can have come to the front during the question.
    if (front !== this.front) return
    if (!isGame) {
      this.eager = false
      return this.uncover()
    }
    if (this.timer) return
    this.inFrontSince = this.eager ? 0 : Date.now()
    this.eager = false
    this.busy.clear()
    this.timer = setInterval(() => this.cover(), LOOK_EVERY_MS)
  }

  private cover(): void {
    const { front } = this
    if (!front) return
    const now = Date.now()
    const { monitors, monitorOf, cursorOn } = this.options.screen
    for (const id of [monitorOf(front), cursorOn()]) this.busy.set(id, now)
    const wanted = new Map(monitors().filter(({ id }) => now - (this.busy.get(id) ?? this.inFrontSince) >= CALM_MS).map((monitor) => [monitor.id, monitor]))
    for (const [id, { key, remove }] of this.covers) {
      const monitor = wanted.get(id)
      if (monitor && JSON.stringify(monitor.bounds) === key) continue
      remove(this.fades)
      this.covers.delete(id)
    }
    for (const [id, monitor] of wanted) if (!this.covers.has(id)) this.covers.set(id, { key: JSON.stringify(monitor.bounds), remove: this.options.cover(monitor, this.fades) })
  }

  private uncover(): void {
    clearInterval(this.timer)
    this.timer = undefined
    for (const { remove } of this.covers.values()) remove(this.fades && !this.closed)
    this.covers.clear()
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
