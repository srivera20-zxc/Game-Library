import type { GridLayout, Place } from './windowing'
import { GAP } from './windowing'

/** What decides a step. `wheelDelta` is 120 per notch, whatever the scroll speed in Windows. */
export interface WheelInput {
  deltaY: number
  wheelDeltaY: number
  timeStamp: number
}

const NOTCH = 120
/** How far a touchpad pinch goes for one step. It arrives as a wheel with Ctrl, always as a full notch but with a small `deltaY`. */
const PINCH_STEP = 25
/** Events closer together than this come from one spin. Separate notches made by hand are further apart. */
const SPIN_GAP_MS = 45
const SPIN_STEP_MS = 180
const FORGET_MS = 400

/** Turns wheel events into steps: 1 for larger, -1 for smaller, 0 for none yet. */
export function wheelSteps(): (input: WheelInput) => -1 | 0 | 1 {
  let turned = 0
  let last = -Infinity
  let lastStep = -Infinity
  return ({ deltaY, wheelDeltaY, timeStamp }) => {
    const gap = timeStamp - last
    last = timeStamp
    const pinch = Math.abs(deltaY) < PINCH_STEP && Math.abs(wheelDeltaY) >= NOTCH
    const turn = pinch ? -deltaY / PINCH_STEP : wheelDeltaY / NOTCH
    if (gap > FORGET_MS || turn * turned < 0) turned = 0
    // Never more than one step waits, so the covers stop when the wheel does.
    turned = Math.max(-1, Math.min(1, turned + turn))
    if (Math.abs(turned) < 0.999 || (gap < SPIN_GAP_MS && timeStamp - lastStep < SPIN_STEP_MS)) return 0
    const step = turned > 0 ? 1 : -1
    turned = 0
    lastStep = timeStamp
    return step
  }
}

/** A game held at one height on screen while the covers change size. */
export interface Held {
  id: string
  /** How far down its row the pointer is, from 0 to 1. */
  part: number
}

/** The game nearest to a point in the grid, measured from the top left of the first game. */
export function gameAt(ids: string[], x: number, y: number, { columns, tileWidth, rowHeight }: GridLayout): Held | undefined {
  const row = Math.max(0, Math.floor(y / rowHeight))
  const column = Math.max(0, Math.min(columns - 1, Math.floor(x / (tileWidth + GAP))))
  const id = ids[Math.min(row * columns + column, ids.length - 1)]
  return id === undefined ? undefined : { id, part: Math.max(0, Math.min(1, y / rowHeight - row)) }
}

/** The place that puts the held game `height` below the top of the grid's own scroll area. */
export const placeUnder = ({ id, part }: Held, height: number, rowHeight: number): Place => ({ id, offset: part * rowHeight - height })
