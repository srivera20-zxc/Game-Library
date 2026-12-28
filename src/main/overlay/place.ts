import type { OverlayConfig } from '../../shared/overlay'

export interface Box { x: number; y: number; width: number; height: number }

/** Windows makes no window narrower than about 136. Placing a narrower one would leave its content too far to the right. */
export const LEAST_WIDTH = 160

/** Where the content starts in a window that is wider, so that it stays at its side of the screen. */
export function offsetIn(spot: OverlayConfig['spot'], width: number, room: number): number {
  const spare = Math.max(0, room - width)
  return /left/i.test(spot) ? 0 : /right/i.test(spot) ? spare : Math.floor(spare / 2)
}

/** Where an overlay of this size goes on a screen. It never leaves the screen. */
export function placeOverlay({ spot, marginX, marginY }: Pick<OverlayConfig, 'spot' | 'marginX' | 'marginY'>, size: { width: number; height: number }, screen: Box): Box {
  const left = /left/i.test(spot)
  const right = /right/i.test(spot)
  const top = /^top/.test(spot)
  const bottom = /^bottom/.test(spot)
  const x = left ? marginX : right ? screen.width - size.width - marginX : (screen.width - size.width) / 2
  const y = top ? marginY : bottom ? screen.height - size.height - marginY : (screen.height - size.height) / 2
  const inside = (at: number, room: number): number => Math.round(Math.max(0, Math.min(at, room)))
  return { x: screen.x + inside(x, screen.width - size.width), y: screen.y + inside(y, screen.height - size.height), width: size.width, height: size.height }
}
