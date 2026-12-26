import type { Process } from './helper'
import { belongsTo, type GameFiles } from './game-files'

/** A game that was started from this app and has not closed yet. Saved to disk as it is. */
export interface TrackedGame {
  id: string
  files: GameFiles
  /** When Play was last pressed for it. Milliseconds since 1970, like every time here. */
  launchedAt: number
  /** Programs with a matching name that ran before the launch, so they are not this game. */
  before: Process[]
  running: Process[]
  /** Missing until one of its programs has been seen. */
  seen?: { first: number; last: number }
}

/** Store launchers can check files, sync saves or update before the game starts. */
export const START_LIMIT_MS = 5 * 60_000
/** A program that closes sooner than this may have been a launcher that hands over to the game. */
const SHORT_RUN_MS = 60_000
const HANDOVER_LIMIT_MS = 90_000
/** Longer than the time between two looks, so one empty look is not enough. */
const CLOSED_AFTER_MS = 15_000

export const track = (id: string, files: GameFiles, launchedAt: number, before: Process[]): TrackedGame => ({
  id,
  files,
  launchedAt,
  before: before.filter((one) => belongsTo(files, { pid: one.pid, name: one.name })).map(({ pid, name }) => ({ pid, name })),
  running: []
})

export function findRunning(game: TrackedGame, list: Process[]): Process[] {
  return list.filter((one) => belongsTo(game.files, one) && !game.before.some(({ pid, name }) => pid === one.pid && name === one.name))
}

export function observe(game: TrackedGame, running: Process[], now: number): TrackedGame {
  if (running.length === 0) return { ...game, running }
  return { ...game, running, seen: { first: game.seen?.first ?? now, last: now } }
}

export function hasClosed({ running, seen, launchedAt }: TrackedGame, now: number): boolean {
  if (running.length > 0) return false
  // Pressing Play again starts a new run, even before anyone noticed that the last one had closed.
  if (!seen || seen.last < launchedAt) return now - launchedAt >= START_LIMIT_MS
  const short = seen.last - Math.max(seen.first, launchedAt) < SHORT_RUN_MS
  return now - seen.last >= (short ? HANDOVER_LIMIT_MS : CLOSED_AFTER_MS)
}
