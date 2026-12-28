import { join } from 'node:path'
import { BrowserWindow, ipcMain, screen, type IpcMainEvent } from 'electron'
import type { OverlayConfig } from '../../shared/overlay'
import { OVERLAY_CHANNELS } from './channels'
import { isAppUrl, OVERLAY_URL } from '../page'
import type { PreviewWindow } from './overlay'
import { LEAST_WIDTH, placeOverlay } from './place'

const MAX_SIZE = 4000

/** Shows the example numbers on the main display, without a game. Clicks go through it, and it never takes the focus. Never above a game: any window there costs many frames. */
export function openPreview(): PreviewWindow {
  const window = new BrowserWindow({
    width: 10,
    height: 10,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    title: 'Game Library overlay',
    webPreferences: { preload: join(__dirname, '../preload/overlay.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
  })
  const { webContents } = window
  window.setIgnoreMouseEvents(true)
  window.setAlwaysOnTop(true, 'screen-saver')
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-frame-navigate', (event) => event.preventDefault())

  let config: OverlayConfig | undefined
  let size: { width: number; height: number } | undefined
  let ready = false

  const send = (): void => {
    if (ready && !window.isDestroyed()) webContents.send(OVERLAY_CHANNELS.config, config)
  }
  const place = (): void => {
    if (window.isDestroyed() || !config || !size) return
    window.setBounds(placeOverlay(config, { width: Math.max(size.width, LEAST_WIDTH), height: size.height }, screen.getPrimaryDisplay().bounds))
    // Not before the page has said how large it is.
    if (!window.isVisible()) window.showInactive()
  }

  const mine = (event: IpcMainEvent): boolean => event.sender === webContents && event.senderFrame === webContents.mainFrame && isAppUrl(event.senderFrame.url)
  const onReady = (event: IpcMainEvent): void => {
    if (!mine(event)) return
    ready = true
    if (config) send()
  }
  const onSize = (event: IpcMainEvent, width: unknown, height: unknown): void => {
    if (!mine(event) || !Number.isInteger(width) || !Number.isInteger(height)) return
    const limit = (value: number): number => Math.max(1, Math.min(MAX_SIZE, value))
    size = { width: limit(width as number), height: limit(height as number) }
    place()
  }
  ipcMain.on(OVERLAY_CHANNELS.ready, onReady)
  ipcMain.on(OVERLAY_CHANNELS.size, onSize)
  screen.on('display-metrics-changed', place)
  window.once('closed', () => {
    ipcMain.removeListener(OVERLAY_CHANNELS.ready, onReady)
    ipcMain.removeListener(OVERLAY_CHANNELS.size, onSize)
    screen.removeListener('display-metrics-changed', place)
  })
  // Fails when the preview is closed before the page is there.
  window.loadURL(OVERLAY_URL).catch(() => undefined)

  return {
    configure(next) {
      config = next
      send()
      place()
    },
    close: () => { if (!window.isDestroyed()) window.destroy() }
  }
}
