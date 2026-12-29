import type { Screen } from 'electron'

/** What the app itself knows about the displays, without asking the helper. */
export interface HdrScreen {
  main(): { id: number; hdr: boolean }
  /** undefined when that display is not connected. */
  hdr(id: number): boolean | undefined
  onChange(listener: () => void): () => void
}

/** Chromium reports 30 bits of colour while Windows shows HDR on a display, and 24 otherwise. */
const HDR_COLOR_DEPTH = 30

/** Correct from about 0.3 seconds after the app is ready. Until then every display reads as not HDR. */
export function electronScreen(screen: Screen): HdrScreen {
  return {
    main: () => {
      const { id, colorDepth } = screen.getPrimaryDisplay()
      return { id, hdr: colorDepth === HDR_COLOR_DEPTH }
    },
    hdr: (id) => {
      const display = screen.getAllDisplays().find((one) => one.id === id)
      return display && display.colorDepth === HDR_COLOR_DEPTH
    },
    onChange: (listener) => {
      screen.on('display-metrics-changed', listener)
      screen.on('display-added', listener)
      screen.on('display-removed', listener)
      return () => {
        screen.off('display-metrics-changed', listener)
        screen.off('display-added', listener)
        screen.off('display-removed', listener)
      }
    }
  }
}
