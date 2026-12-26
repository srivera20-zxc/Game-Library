import type { NativeTheme } from 'electron'
import { lookFor, THEMES, type Look } from '../shared/themes'
import type { Settings } from '../shared/types'

/** Puts the look into the page before it is sent, so that the first thing drawn has the right colours. */
export function dressPage(html: string, { theme, accent }: Look): string {
  return html
    .replace(/<html\b[^>]*>/, `<html lang="en" data-theme="${theme}" data-accent="${accent}">`)
    .replace(/(<meta name="color-scheme" content=")[^"]*/, `$1${THEMES[theme].scheme}`)
}

interface Options {
  native: Pick<NativeTheme, 'themeSource' | 'shouldUseDarkColors' | 'on'>
  settings: () => Settings
  onSettings: (listener: () => void) => void
}

/** Keeps the parts that Electron draws, such as the title bar, in the same theme as the page. */
export class WindowTheme {
  /** Called when the colour behind the page changes. */
  onBackground: (colour: string) => void = () => {}
  private shown?: string

  constructor(private readonly options: Options) {
    this.update()
    options.onSettings(() => this.update())
    // Only matters for Match Windows, and comes again after `themeSource` changes.
    options.native.on('updated', () => this.update())
  }

  get look(): Look {
    return lookFor(this.options.settings(), this.options.native.shouldUseDarkColors)
  }

  get background(): string {
    return THEMES[this.look.theme].background
  }

  private update(): void {
    const { native, settings } = this.options
    const { theme = 'graphite' } = settings()
    // This reaches only the app's own windows. With `system`, `shouldUseDarkColors` is what Windows is set to.
    const source = theme === 'system' ? 'system' : THEMES[theme].scheme
    if (native.themeSource !== source) native.themeSource = source
    if (this.background === this.shown) return
    this.shown = this.background
    this.onBackground(this.shown)
  }
}
