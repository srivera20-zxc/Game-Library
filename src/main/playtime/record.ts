import type { TrackedGame } from '../hdr/tracking'
import { isTrackedGame } from '../hdr/record'
import { isGameId } from '../ids'

/** A game that is open, or about to be. */
export interface FollowedGame extends TrackedGame {
  /** Something is to run once it has closed. */
  watched?: true
  /** Only watched. Its store gives the hours, or the user does not want them counted. */
  uncounted?: true
}

/** What this app counted for one game. */
export interface CountedTime {
  ms: number
  /** ISO 8601. */
  lastPlayedAt: string
  /** ISO 8601. When counting began. Missing for a game that the app can start but not recognise. */
  since?: string
}

export interface PlaytimeRecord {
  /** By game id. */
  times: Record<string, CountedTime>
  /** Games that were open when this was saved, so that counting goes on after a restart. */
  games: FollowedGame[]
}

export const emptyPlaytime = (): PlaytimeRecord => ({ times: {}, games: [] })

type Fields = Record<string, unknown>
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isDate = (value: unknown): boolean => typeof value === 'string' && !Number.isNaN(Date.parse(value))

/** For JsonFile. */
export function parsePlaytime(raw: unknown): PlaytimeRecord | undefined {
  if (!isObject(raw) || !isObject(raw.times) || !Array.isArray(raw.games)) return undefined
  const timesOk = Object.entries(raw.times).every(
    ([id, time]) => isGameId(id) && isObject(time) && Number.isFinite(time.ms) && (time.ms as number) >= 0 && isDate(time.lastPlayedAt) && (time.since === undefined || isDate(time.since))
  )
  const gamesOk = raw.games.every((game) => isObject(game) && isTrackedGame(game))
  return timesOk && gamesOk ? (raw as unknown as PlaytimeRecord) : undefined
}
