import { BaseWindow, screen } from 'electron'
import type { FocusOptions } from './focus'

export const focusScreen: FocusOptions['screen'] = {
  monitors: () => screen.getAllDisplays().map(({ id, bounds }) => ({ id, bounds })),
  monitorOf: (window) => screen.getDisplayMatching(screen.screenToDipRect(null, window)).id,
  cursorOn: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
}

/** Without a web page, so that it costs next to nothing. */
export const coverMonitor: FocusOptions['cover'] = ({ bounds }) => {
  const window = new BaseWindow({
    ...bounds, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    focusable: false, skipTaskbar: true, hasShadow: false, roundedCorners: false, thickFrame: false, backgroundColor: '#000000', title: 'Game Library focus mode'
  })
  window.setAlwaysOnTop(true, 'screen-saver')
  // On a display with another scale, Windows applies the size only once the window is there.
  window.setBounds(bounds)
  window.showInactive()
  return () => { if (!window.isDestroyed()) window.destroy() }
}
