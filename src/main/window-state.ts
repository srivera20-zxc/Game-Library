import type { Rectangle } from 'electron'

/** Where the window was when it was not maximised, so it can return there. */
export interface WindowState extends Rectangle {
  maximised: boolean
}

const DEFAULT_SIZE = { width: 1280, height: 800 }
/** The part of the window that can be dragged, and how much of it must be in reach. */
const TITLE_BAR = 32
const MIN_REACH = { width: 100, height: 16 }

export function parseWindowState(raw: unknown): WindowState | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { x, y, width, height, maximised } = raw as Record<string, unknown>
  const whole = [x, y, width, height].every((value) => Number.isInteger(value))
  return whole && (width as number) > 0 && (height as number) > 0 && typeof maximised === 'boolean' ? (raw as WindowState) : undefined
}

/** `displays` are the free areas of the connected displays, with the main one first. */
export function placeWindow(saved: WindowState | null, displays: [Rectangle, ...Rectangle[]]): WindowState {
  if (saved && displays.some((display) => inReach(saved, display))) return saved
  const [main] = displays
  const width = Math.min(saved?.width ?? DEFAULT_SIZE.width, main.width)
  const height = Math.min(saved?.height ?? DEFAULT_SIZE.height, main.height)
  return {
    x: main.x + Math.floor((main.width - width) / 2),
    y: main.y + Math.floor((main.height - height) / 2),
    width,
    height,
    maximised: saved?.maximised ?? false
  }
}

function inReach(window: Rectangle, display: Rectangle): boolean {
  const width = Math.min(window.x + window.width, display.x + display.width) - Math.max(window.x, display.x)
  const height = Math.min(window.y + TITLE_BAR, display.y + display.height) - Math.max(window.y, display.y)
  return width >= MIN_REACH.width && height >= MIN_REACH.height
}
