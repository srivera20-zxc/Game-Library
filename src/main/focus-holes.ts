import type { Box } from './overlay/place'

/** A window on the screen, in real pixels. The list goes from the front to the back. */
export interface ScreenWindow extends Box {
  keep: boolean
  round: boolean
}

/** Windows 11 rounds the corners of windows this much, before the scale of the display. */
const RADIUS = 8

const without = (box: Box, hole: Box): Box[] => {
  const left = Math.max(box.x, hole.x)
  const top = Math.max(box.y, hole.y)
  const right = Math.min(box.x + box.width, hole.x + hole.width)
  const bottom = Math.min(box.y + box.height, hole.y + hole.height)
  if (left >= right || top >= bottom) return [box]
  return [
    { x: box.x, y: box.y, width: box.width, height: top - box.y },
    { x: box.x, y: top, width: left - box.x, height: bottom - top },
    { x: right, y: top, width: box.x + box.width - right, height: bottom - top },
    { x: box.x, y: bottom, width: box.width, height: box.y + box.height - bottom }
  ].filter(({ width, height }) => width > 0 && height > 0)
}

export const cut = (boxes: Box[], holes: Box[]): Box[] => holes.reduce((left, hole) => left.flatMap((box) => without(box, hole)), boxes)

/** Further right and down than any monitor can be. */
const NOWHERE = 40_000

/**
 * The black of a monitor around the open places.
 * Apps made with Chromium stop drawing, videos too, under a window whose shape is a single rectangle, also where that leaves them open. Around a maximised app only a strip
 * is left, which is one. Around an app as large as the monitor nothing is left, and Electron takes that for no shape, so all would be black.
 * Two boxes far outside the window show nowhere, and keep the shape from ever being one rectangle. Without open places it may be one, so that hidden apps rest.
 */
export function blackAround({ width, height }: { width: number; height: number }, holes: Box[]): Box[] {
  const all: Box = { x: 0, y: 0, width, height }
  if (holes.length === 0) return [all]
  return [...cut([all], holes), ...[0, 2].map((step) => ({ x: NOWHERE + step, y: NOWHERE + step, width: 1, height: 1 }))]
}

/** The window line by line where its corners are round, so that nothing behind them shows. */
function rounded({ x, y, width, height }: Box): Box[] {
  if (width <= 2 * RADIUS || height <= 2 * RADIUS) return [{ x, y, width, height }]
  const rows = Array.from({ length: RADIUS }, (_, row) => {
    const inset = Math.ceil(RADIUS - Math.sqrt(RADIUS ** 2 - (RADIUS - row - 0.5) ** 2))
    return [y + row, y + height - 1 - row].map((at) => ({ x: x + inset, y: at, width: width - 2 * inset, height: 1 }))
  })
  return [...rows.flat(), { x, y: y + RADIUS, width, height: height - 2 * RADIUS }]
}

/** Where the apps to keep can be seen on a monitor, from its top left corner and before its scale. */
export function findHoles(windows: ScreenWindow[], { real, scale }: { real: Box; scale: number }): Box[] {
  const size = { x: 0, y: 0, width: Math.floor(real.width / scale), height: Math.floor(real.height / scale) }
  // An app loses its half pixels, and what is in front of it gets them, so that no strip of something else shows.
  const place = ({ x, y, width, height }: Box, inward: boolean): Box => {
    const [low, high] = inward ? [Math.ceil, Math.floor] : [Math.floor, Math.ceil]
    const left = Math.max(0, low((x - real.x) / scale))
    const top = Math.max(0, low((y - real.y) / scale))
    return { x: left, y: top, width: Math.min(size.width, high((x + width - real.x) / scale)) - left, height: Math.min(size.height, high((y + height - real.y) / scale)) - top }
  }
  const above: Box[] = []
  const holes: Box[] = []
  for (const window of windows) {
    const box = place(window, window.keep)
    if (box.width <= 0 || box.height <= 0) continue
    if (window.keep) holes.push(...cut(window.round ? rounded(box) : [box], above))
    else above.push(box)
  }
  return holes
}

export const isInside = ({ x, y }: { x: number; y: number }, boxes: Box[]): boolean => boxes.some((box) => x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height)
