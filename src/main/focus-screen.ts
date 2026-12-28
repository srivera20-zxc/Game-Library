import { BaseWindow, screen } from 'electron'
import type { FocusOptions } from './focus'

export const focusScreen: FocusOptions['screen'] = {
  monitors: () => screen.getAllDisplays().map(({ id, bounds }) => ({ id, bounds })),
  monitorOf: (window) => screen.getDisplayMatching(screen.screenToDipRect(null, window)).id,
  cursorOn: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
}

/** Slower in, because nobody waits for it. */
const FADE_MS = { in: 400, out: 220 }

/** Goes on from how dark it is now. Returns how to stop. */
function fadeTo(window: BaseWindow, to: 0 | 1, done?: () => void): () => void {
  const from = window.getOpacity()
  const ms = (to ? FADE_MS.in : FADE_MS.out) * Math.abs(to - from)
  const start = performance.now()
  const timer = setInterval(() => {
    if (window.isDestroyed()) return clearInterval(timer)
    const part = ms > 0 ? Math.min(1, (performance.now() - start) / ms) : 1
    window.setOpacity(from + (to - from) * part * part * (3 - 2 * part))
    if (part < 1) return
    clearInterval(timer)
    done?.()
  }, 8)
  return () => clearInterval(timer)
}

/** Without a web page, so that it costs next to nothing. */
export const coverMonitor: FocusOptions['cover'] = ({ bounds }, fade) => {
  const window = new BaseWindow({
    ...bounds, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    focusable: false, skipTaskbar: true, hasShadow: false, roundedCorners: false, thickFrame: false, backgroundColor: '#000000', title: 'Game Library focus mode'
  })
  window.setAlwaysOnTop(true, 'screen-saver')
  // On a display with another scale, Windows applies the size only once the window is there.
  window.setBounds(bounds)
  if (fade) window.setOpacity(0)
  window.showInactive()
  const stop = fade ? fadeTo(window, 1) : undefined
  return (fadeOut) => {
    stop?.()
    if (window.isDestroyed()) return
    if (fadeOut) fadeTo(window, 0, () => window.destroy())
    else window.destroy()
  }
}
