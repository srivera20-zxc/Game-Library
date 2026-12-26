import type { BrowserWindow } from 'electron'
import type { Settings } from '../shared/types'

/** Windows passes this when it starts the app at sign-in. */
export const STARTUP_FLAG = '--startup'
/** Ends a copy that is already running, for example `"Game Library.exe" --quit`. */
export const QUIT_FLAG = '--quit'

type TraySettings = Pick<Settings, 'startInTray' | 'closeToTray' | 'minimiseToTray'>
type Window = Pick<BrowserWindow, 'on' | 'show' | 'hide' | 'focus' | 'maximize' | 'restore' | 'isDestroyed' | 'isMinimized'>

/** Decides when the window shows and when only the tray icon is left. */
export class TrayWindow {
  private shown = false
  private quitting = false

  constructor(
    private readonly window: Window,
    private readonly settings: () => TraySettings,
    private readonly maximised: boolean
  ) {
    window.on('close', (event) => {
      if (this.quitting || settings().closeToTray === false) return
      event.preventDefault()
      window.hide()
    })
    window.on('minimize', () => {
      if (settings().minimiseToTray) window.hide()
    })
    // Windows is shutting down or signing out, so nothing may hold it up.
    window.on('query-session-end', () => this.quit())
    window.on('session-end', () => this.quit())
  }

  /** Call once the page can be seen. */
  ready(argv: string[]): void {
    if (argv.includes(STARTUP_FLAG) && this.settings().startInTray !== false) return
    this.reveal()
  }

  reveal(): void {
    if (this.window.isDestroyed()) return
    if (!this.shown && this.maximised) this.window.maximize()
    this.shown = true
    if (this.window.isMinimized()) this.window.restore()
    this.window.show()
    this.window.focus()
  }

  /** From now on, closing the window really closes it. */
  quit(): void {
    this.quitting = true
  }
}
