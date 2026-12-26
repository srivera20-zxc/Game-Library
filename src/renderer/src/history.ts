/** Undo and redo for one value. */
export interface History<T> {
  past: T[]
  now: T
  future: T[]
  /** The press or click that made `now`. More changes from the same one are the same step. */
  gesture?: number
}

const MOST_STEPS = 200
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export function record<T>(history: History<T>, now: T, gesture: number): History<T> {
  if (same(history.now, now)) return history
  const past = gesture === history.gesture ? history.past : [...history.past, history.now].slice(-MOST_STEPS)
  // A drag that was called off ends where it began, and is no step.
  const back = gesture === history.gesture && past.length > 0 && same(past.at(-1), now)
  return back ? { past: past.slice(0, -1), now, future: [] } : { past, now, future: [], gesture }
}

export function undo<T>({ past, now, future }: History<T>): History<T> | undefined {
  return past.length === 0 ? undefined : { past: past.slice(0, -1), now: past.at(-1)!, future: [now, ...future] }
}

export function redo<T>({ past, now, future }: History<T>): History<T> | undefined {
  return future.length === 0 ? undefined : { past: [...past, now], now: future[0]!, future: future.slice(1) }
}
