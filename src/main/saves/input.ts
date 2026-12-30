import { isKeep, LIMITS, LONGEST_PATTERN, MOST_KEPT, MOST_LABEL, MOST_NOTE, MOST_PATTERNS, type Extras, type PlaceChoice, type SavesChange, type SavesLink } from '../../shared/saves'
import { InvalidInput, readBoolean, readFields, readGameId, readGameIds, readModId } from '../input'

/** Checks for what the Saves tab sends. The message is shown to the user. */

const MOST_BACKUPS = 20_000
/** Far more than `readTyped` allows, which says so in better words. */
const MOST_TYPED = 10_000
const wrong = (): InvalidInput => new InvalidInput('That change is not valid.')

const readLine = (value: unknown, most: number, what: string): string => {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : undefined
  if (text === undefined || text.length > most || /[\x00-\x1f]/.test(text)) throw new InvalidInput(`${what} can have up to ${most} characters.`)
  return text
}
const readOne = <T>(value: unknown, choices: readonly T[]): T => {
  if (!choices.includes(value as T)) throw wrong()
  return value as T
}

export const readNote = (value: unknown): string | undefined => (value === undefined ? undefined : readLine(value, MOST_NOTE, 'A note') || undefined)
/** Missing means all games. */
export const readGames = (value: unknown): string[] | undefined => (value === undefined ? undefined : readGameIds(value))
export const readPlaceChoice = (value: unknown): PlaceChoice => (typeof value === 'object' ? { path: readTypedPath(readFields(value, ['path']).path) ?? '' } : readOne(value, ['folder', 'file'] as const))
/** Only whether it is text. What it says is checked in typed.ts. Missing means that Windows asks for the folder. */
export function readTypedPath(value: unknown): string | undefined {
  if (value !== undefined && (typeof value !== 'string' || value.length > MOST_TYPED)) throw new InvalidInput('That is not a path.')
  return value
}
export const readExtras = (value: unknown): Extras => readOne(value, ['keep', 'remove'] as const)

export function readBackupIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MOST_BACKUPS) throw new InvalidInput('Select at least one backup.')
  return [...new Set(value.map(readModId))]
}
export function readPart(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) throw wrong()
  return value
}

function readPatterns(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MOST_PATTERNS) throw new InvalidInput(`You can leave out up to ${MOST_PATTERNS} kinds of files.`)
  const patterns = value.map((one) => readLine(one, LONGEST_PATTERN, 'Each of them')).filter(Boolean)
  if (patterns.some((one) => /^[*?\\/. ]+$/.test(one))) throw new InvalidInput('That would leave out every file.')
  return [...new Set(patterns)]
}

export function readSavesChange(value: unknown): SavesChange {
  const { do: what, on, to, patterns, id, place, label, backup, note } = readFields(value, ['do', 'on', 'to', 'patterns', 'id', 'place', 'label', 'backup', 'note'])
  switch (what) {
    case 'seen':
    case 'usualFolder':
    case 'copyOld':
    case 'forgetOld':
    case 'finish':
    case 'giveUp':
      return { do: what }
    case 'on':
    case 'emulated':
      return { do: what, on: readBoolean(on) }
    case 'keep':
      if (!isKeep(to)) throw new InvalidInput(`Enter a whole number from 1 to ${MOST_KEPT.toLocaleString('en')}.`)
      return { do: what, to }
    case 'limit':
      return { do: what, to: readOne(to as number, LIMITS as readonly number[]) }
    case 'ignore':
      return { do: what, patterns: readPatterns(patterns) }
    case 'game':
      return { do: what, id: readGameId(id), on: readBoolean(on) }
    case 'place':
      return { do: what, id: readGameId(id), place: readModId(place), on: readBoolean(on) }
    case 'label':
      return { do: what, id: readGameId(id), place: readModId(place), label: readLine(label, MOST_LABEL, 'A name') }
    case 'dropPlace':
      return { do: what, id: readGameId(id), place: readModId(place) }
    case 'pin':
      return { do: what, backup: readModId(backup), on: readBoolean(on) }
    case 'note': {
      const words = readNote(note)
      return { do: what, backup: readModId(backup), ...(words && { note: words }) }
    }
    default:
      throw wrong()
  }
}

export function readSavesLink(value: unknown): SavesLink {
  const { to, id, place } = readFields(value, ['to', 'id', 'place'])
  if (to === 'folder') return { to }
  if (to === 'backup') return { to, id: readModId(id) }
  if (to === 'place') return { to, id: readGameId(id), place: readModId(place) }
  throw new InvalidInput('That cannot be opened.')
}
