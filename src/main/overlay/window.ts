import { join } from 'node:path'
import { BrowserWindow, ipcMain, screen, type IpcMainEvent } from 'electron'
import type { OverlayConfig, Sample } from '../../shared/overlay'
import { OVERLAY_CHANNELS } from './channels'
import { isAppUrl, OVERLAY_URL } from '../page'
import type { OverlayWindow } from './overlay'
import { placeOverlay, roomFor } from './place'
import type { FrontWindow } from './sources'

const MAX_SIZE = 4000

/** A see-through window above the game. Clicks go through it, and it never takes the focus. */
export function openOverlayWindow(): OverlayWindow {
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
  let latest: Sample | undefined
  let front: FrontWindow | undefined
  let size: { width: number; height: number } | undefined
  let room: number | undefined
  let placed = ''
  let wanted = false
  let ready = false

  const send = (channel: string, value: unknown): void => {
    if (ready && !window.isDestroyed()) webContents.send(channel, value)
  }
  const place = (): void => {
    if (window.isDestroyed() || !config || !size) return
    const display = front ? screen.getDisplayMatching(screen.screenToDipRect(null, front)) : screen.getPrimaryDisplay()
    room = roomFor(size.width, display.bounds.width, room)
    const bounds = placeOverlay(config, { width: room, height: size.height }, display.bounds)
    const key = JSON.stringify(bounds)
    if (key !== placed) window.setBounds(bounds)
    placed = key
    // Not before the page has said how large it is.
    if (wanted && !window.isVisible()) {
      window.showInactive()
      window.moveTop()
    } else if (!wanted && window.isVisible()) window.hide()
  }

  const mine = (event: IpcMainEvent): boolean => event.sender === webContents && event.senderFrame === webContents.mainFrame && isAppUrl(event.senderFrame.url)
  const onReady = (event: IpcMainEvent): void => {
    if (!mine(event)) return
    ready = true
    if (config) send(OVERLAY_CHANNELS.config, config)
    if (latest) send(OVERLAY_CHANNELS.sample, latest)
  }
  const onSize = (event: IpcMainEvent, width: unknown, height: unknown): void => {
    if (!mine(event) || !Number.isInteger(width) || !Number.isInteger(height)) return
    const limit = (value: number): number => Math.max(1, Math.min(MAX_SIZE, value))
    size = { width: limit(width as number), height: limit(height as number) }
    place()
  }
  ipcMain.on(OVERLAY_CHANNELS.ready, onReady)
  ipcMain.on(OVERLAY_CHANNELS.size, onSize)
  // Windows itself may have moved it.
  const placeAgain = (): void => {
    placed = ''
    place()
  }
  screen.on('display-metrics-changed', placeAgain)
  window.once('closed', () => {
    ipcMain.removeListener(OVERLAY_CHANNELS.ready, onReady)
    ipcMain.removeListener(OVERLAY_CHANNELS.size, onSize)
    screen.removeListener('display-metrics-changed', placeAgain)
  })
  // Fails when the overlay is closed before the page is there.
  window.loadURL(OVERLAY_URL).catch(() => undefined)

  return {
    // Windows' handles fit in 32 bits.
    handle: window.getNativeWindowHandle().readUInt32LE(0),
    configure(next, where) {
      config = next
      front = where
      send(OVERLAY_CHANNELS.config, next)
      place()
    },
    sample(sample) {
      latest = sample
      send(OVERLAY_CHANNELS.sample, sample)
    },
    setVisible(on) {
      if (on === wanted) return
      wanted = on
      place()
    },
    raise() {
      // Never takes the focus.
      if (!window.isDestroyed() && window.isVisible()) window.moveTop()
    },
    close: () => { if (!window.isDestroyed()) window.destroy() }
  }
}
