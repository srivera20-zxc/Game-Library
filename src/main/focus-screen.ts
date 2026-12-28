import { BaseWindow, screen } from 'electron'
import type { FocusOptions } from './focus'
import { cut } from './focus-holes'
import type { Box } from './overlay/place'

export const focusScreen: FocusOptions['screen'] = {
  monitors: () => screen.getAllDisplays().map(({ id, bounds, scaleFactor }) => ({ id, bounds, real: screen.dipToScreenRect(null, bounds), scale: scaleFactor })),
  monitorOf: (window) => screen.getDisplayMatching(screen.screenToDipRect(null, window)).id,
  cursor: () => {
    const { x, y } = screen.getCursorScreenPoint()
    const { id, bounds } = screen.getDisplayNearestPoint({ x, y })
    return { on: id, x: x - bounds.x, y: y - bounds.y }
  }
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
export const coverMonitor: FocusOptions['cover'] = ({ bounds }, { holes, fade }) => {
  const window = new BaseWindow({
    ...bounds, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    focusable: false, skipTaskbar: true, hasShadow: false, roundedCorners: false, thickFrame: false, backgroundColor: '#000000', title: 'Game Library focus mode',
    // Otherwise Windows paints the openings dark grey. The black stays black.
    transparent: true
  })
  window.setAlwaysOnTop(true, 'screen-saver')
  // On a display with another scale, Windows applies the size only once the window is there.
  window.setBounds(bounds)
  const all: Box = { x: 0, y: 0, width: bounds.width, height: bounds.height }
  const open = (at: Box[]): void => { if (!window.isDestroyed()) window.setShape(at.length > 0 ? cut([all], at) : [all]) }
  if (holes.length > 0) open(holes)
  if (fade) window.setOpacity(0)
  window.showInactive()
  const stop = fade ? fadeTo(window, 1) : undefined
  return {
    open,
    remove(fadeOut) {
      stop?.()
      if (window.isDestroyed()) return
      if (fadeOut) fadeTo(window, 0, () => window.destroy())
      else window.destroy()
    }
  }
}
