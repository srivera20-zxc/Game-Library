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
  /** Steam has listed a game as open while this one ran, so its word counts when it lists none. */
  steamKnows?: true
}

/** Store launchers can check files, sync saves or update before the game starts. */
export const START_LIMIT_MS = 5 * 60_000
/** A program that closes sooner than this may have been a launcher that hands over to the game. */
const SHORT_RUN_MS = 30_000

/** How long a game must be gone before it counts as closed. `short`: it closed so soon that it may have been such a launcher. */
export interface Waits { closed: number; short: number }
/** For counting playtime, where being sure matters more. Longer than the time between two looks. */
const PATIENT: Waits = { closed: 8_000, short: 90_000 }
/** For HDR, which the user is waiting for. */
export const QUICK: Waits = { closed: 3_000, short: 30_000 }
/** The same when Steam says that the game has closed. It also follows the programs that a game starts. */
export const STEAM: Waits = { closed: 1_000, short: 10_000 }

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

/** Whether its last run was so short that it may have been a launcher that hands over to the game. */
export const wasShort = ({ seen, launchedAt }: TrackedGame): boolean => !!seen && seen.last - Math.max(seen.first, launchedAt) < SHORT_RUN_MS

/** `goneSince`: when a look first found none of its programs. Without it, the time of the last look that found one counts. */
export function hasClosed(game: TrackedGame, now: number, waits = PATIENT, goneSince = game.seen?.last ?? now): boolean {
  const { running, seen, launchedAt } = game
  if (running.length > 0) return false
  // Pressing Play again starts a new run, even before anyone noticed that the last one had closed.
  if (!seen || seen.last < launchedAt) return now - launchedAt >= START_LIMIT_MS
  return now - goneSince >= (wasShort(game) ? waits.short : waits.closed)
}
