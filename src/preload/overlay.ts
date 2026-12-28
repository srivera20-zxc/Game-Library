import { contextBridge, ipcRenderer } from 'electron'
import { OVERLAY_CHANNELS } from '../main/overlay/channels'
import type { OverlayConfig } from '../shared/overlay'

export interface OverlayBridge {
  start(onConfig: (config: OverlayConfig) => void): void
  /** Whole pixels. */
  resize(width: number, height: number): void
}

const bridge: OverlayBridge = {
  start(onConfig) {
    ipcRenderer.on(OVERLAY_CHANNELS.config, (_event, config: OverlayConfig) => onConfig(config))
    ipcRenderer.send(OVERLAY_CHANNELS.ready)
  },
  resize: (width, height) => ipcRenderer.send(OVERLAY_CHANNELS.size, width, height)
}

contextBridge.exposeInMainWorld('overlay', bridge)
