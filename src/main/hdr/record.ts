import type { TrackedGame } from './tracking'

/** A display on which this app turned HDR on, and may turn it off again. */
export interface HeldDisplay {
  /** Windows' device path. */
  id: string
  /** Electron's number for the same display. */
  screenId: number
  /** `asked`: Windows has not confirmed the change yet. */
  state: 'asked' | 'on'
  since: number
}

/** Kept on disk while HDR is on because of this app, so a crash does not leave it on for good. */
export interface HdrRecord {
  displays: HeldDisplay[]
  games: TrackedGame[]
  /** The user kept HDR on after a game. It waits for the next one that starts with HDR. */
  kept?: true
  /** When the app last knew that one of the games was open. */
  at: number
}

type Fields = Record<string, unknown>
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isListOf = (value: unknown, check: (entry: Fields) => boolean): boolean => Array.isArray(value) && value.every((entry) => isObject(entry) && check(entry))
const isTexts = (value: unknown): boolean => Array.isArray(value) && value.every((entry) => typeof entry === 'string')
const isTime = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value)
const isProcess = ({ pid, name }: Fields): boolean => typeof pid === 'number' && typeof name === 'string'

export function isTrackedGame({ id, files, launchedAt, before, running, seen }: Fields): boolean {
  return (
    typeof id === 'string' &&
    isObject(files) &&
    isTexts(files.folders) &&
    isTexts(files.programs) &&
    (files.package === undefined || (isObject(files.package) && typeof files.package.name === 'string' && typeof files.package.publisher === 'string')) &&
    isTime(launchedAt) &&
    isListOf(before, isProcess) &&
    isListOf(running, isProcess) &&
    (seen === undefined || (isObject(seen) && isTime(seen.first) && isTime(seen.last)))
  )
}

/** For JsonFile. null means that this app has not turned HDR on. */
export function parseHdrRecord(raw: unknown): HdrRecord | null | undefined {
  if (raw === null) return null
  const ok =
    isObject(raw) &&
    isTime(raw.at) &&
    (raw.kept === undefined || raw.kept === true) &&
    isListOf(raw.games, isTrackedGame) &&
    isListOf(raw.displays, ({ id, screenId, state, since }) => typeof id === 'string' && typeof screenId === 'number' && (state === 'asked' || state === 'on') && isTime(since))
  return ok ? (raw as unknown as HdrRecord) : undefined
}
