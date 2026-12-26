import { contextBridge, ipcRenderer } from 'electron'
import { OVERLAY_CHANNELS } from '../main/overlay/channels'
import type { OverlayConfig, Sample } from '../shared/overlay'

export interface OverlayBridge {
  start(onConfig: (config: OverlayConfig) => void, onSample: (sample: Sample) => void): void
  /** Whole pixels. */
  resize(width: number, height: number): void
}

const bridge: OverlayBridge = {
  start(onConfig, onSample) {
    ipcRenderer.on(OVERLAY_CHANNELS.config, (_event, config: OverlayConfig) => onConfig(config))
    ipcRenderer.on(OVERLAY_CHANNELS.sample, (_event, sample: Sample) => onSample(sample))
    ipcRenderer.send(OVERLAY_CHANNELS.ready)
  },
  resize: (width, height) => ipcRenderer.send(OVERLAY_CHANNELS.size, width, height)
}

contextBridge.exposeInMainWorld('overlay', bridge)
