import { isKind, MIXED, SYSTEMS, type EmulatorChange, type EmulatorLink, type GameDetails, type PickedChoice, type SystemId } from '../../shared/emulators'
import { InvalidInput, readBoolean, readFields, readTitle } from '../input'
import { isCoverUrl, isEmulatedId, isEmulatorId, isOwnSystem, isType, readDetails } from './record'

/** Checks for what the Emulators tab sends. The message is shown to the user. */

const MOST_GAMES = 20_000
const wrong = (): InvalidInput => new InvalidInput('That change is not valid.')

const readId = (value: unknown): string => {
  if (!isEmulatorId(value)) throw wrong()
  return value
}
const readGame = (value: unknown): string => {
  if (!isEmulatedId(value)) throw new InvalidInput('Unknown game.')
  return value
}
const readSystem = (value: unknown, mayMix = false): SystemId => {
  if (typeof value === 'string' && (Object.hasOwn(SYSTEMS, value) || isOwnSystem(value) || (mayMix && value === MIXED))) return value
  throw new InvalidInput('Choose a system.')
}
const readSystems = (value: unknown): SystemId[] => {
  if (!Array.isArray(value) || value.length > 100) throw wrong()
  return [...new Set(value.map((one) => readSystem(one)))]
}
/** `undefined` when it is empty. */
const readText = (value: unknown, most: number, what: string, lines = false): string | undefined => {
  if (value === undefined) return undefined
  const text = typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : undefined
  if (text === undefined || text.length > most || (lines ? /[\x00-\x09\x0b-\x1f]/ : /[\x00-\x1f]/).test(text)) throw new InvalidInput(`${what} can have up to ${most.toLocaleString('en')} characters.`)
  return text || undefined
}
const readArguments = (value: unknown): string | undefined => readText(value, 1000, 'Arguments')
const readNotes = (value: unknown): string | undefined => readText(value, 5000, 'Notes', true)
const given = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined)) as T

export function readPickKind(value: unknown): 'emulator' | 'folder' | 'file' {
  if (value !== 'emulator' && value !== 'folder' && value !== 'file') throw wrong()
  return value
}

export function readDisc(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 99) throw new InvalidInput('Unknown disc.')
  return value
}

export function readPickedChoice(value: unknown): PickedChoice {
  const { what, name, systems, args, system, watch } = readFields(value, ['what', 'name', 'systems', 'args', 'system', 'watch'])
  if (what === 'emulator') return given({ what, name: readTitle(name), systems: readSystems(systems), args: readArguments(args) })
  if (what === 'folder' || what === 'file') return { what, system: readSystem(system, what === 'folder'), watch: readBoolean(watch) }
  throw wrong()
}

const DETAILS = ['title', 'region', 'languages', 'coverUrl', 'description', 'developer', 'publisher', 'released', 'genres']

function readOwnDetails(value: unknown): GameDetails {
  const { coverUrl, released, genres, description, ...texts } = readFields(value, DETAILS)
  if (coverUrl !== undefined && !isCoverUrl(coverUrl)) throw new InvalidInput('The address of a cover has to start with https://.')
  if (released !== undefined && (typeof released !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(released))) throw new InvalidInput('Choose a full date.')
  if (genres !== undefined && (!Array.isArray(genres) || genres.length > 20)) throw new InvalidInput('A game can have up to 20 genres.')
  for (const text of Object.values(texts)) readText(text, 120, 'Each of these')
  readText(description, 5000, 'The description', true)
  return readDetails(value) ?? {}
}

export function readEmulatorChange(value: unknown): EmulatorChange {
  const { kind, id, ids, name, systems, system, args, fullscreen, notes, what, usual, emulator, watch, leftOut, details, types } = readFields(value, ['kind', 'id', 'ids', 'name', 'systems', 'system', 'args', 'fullscreen', 'notes', 'what', 'usual', 'emulator', 'watch', 'leftOut', 'details', 'types'])
  const games = (): string[] => {
    if (!Array.isArray(ids) || ids.length > MOST_GAMES) throw wrong()
    return ids.map(readGame)
  }
  switch (kind) {
    case 'emulator':
      return given({ kind, id: readId(id), name: readTitle(name), systems: readSystems(systems), args: readArguments(args), fullscreen: readBoolean(fullscreen), notes: readNotes(notes) })
    case 'removeEmulator':
    case 'locateEmulator':
    case 'measure':
    case 'removeFolder':
    case 'locateFolder':
    case 'look':
      return { kind, id: readId(id) }
    case 'place':
      if ((what !== 'files' && what !== 'saves') || (usual !== undefined && usual !== true)) break
      return { kind, id: readId(id), what, ...(usual && { usual }) }
    case 'play':
      return { kind, system: readSystem(system), ...(emulator !== undefined && { emulator: readId(emulator) }) }
    case 'folder':
      return { kind, id: readId(id), system: readSystem(system, true), watch: readBoolean(watch) }
    case 'games':
      return { kind, ids: games(), ...(leftOut !== undefined && { leftOut: readBoolean(leftOut) }), ...(emulator !== undefined && { emulator: emulator === null ? null : readId(emulator) }) }
    case 'game':
      return given({ kind, id: readGame(id), emulator: emulator === undefined ? undefined : readId(emulator), args: readArguments(args), fullscreen: fullscreen === undefined ? undefined : readBoolean(fullscreen), notes: readNotes(notes) })
    case 'details':
      return { kind, id: readGame(id), details: readOwnDetails(details) }
    case 'fill':
      return { kind, ids: games() }
    case 'addSystem': {
      const list = Array.isArray(types) ? [...new Set(types.map((one) => (typeof one === 'string' ? one.trim().toLowerCase().replace(/^\*?\./, '') : one)))] : []
      if (list.length === 0 || list.length > 30 || !list.every(isType)) throw new InvalidInput('Name the types of its files, such as adf, ipf. Only letters and digits, up to 10 each.')
      if (list.some((one) => /^(?:exe|com|bat|cmd|msi|scr|lnk|ps1|vbs|js|dll)$/.test(one))) throw new InvalidInput('Programs cannot be games of a system. Add them with Add a game instead.')
      const own = readTitle(name)
      if (own.length > 60) throw new InvalidInput('The name needs 1 to 60 characters.')
      return { kind, name: own, types: list }
    }
    case 'removeSystem':
      if (!isOwnSystem(id)) break
      return { kind, id }
    case 'findCopies':
    case 'stop':
    case 'clearUnpacked':
    case 'export':
    case 'import':
      return { kind }
  }
  throw wrong()
}

export function readEmulatorLink(value: unknown): EmulatorLink {
  const { to, id, kind, save } = readFields(value, ['to', 'id', 'kind', 'save'])
  switch (to) {
    case 'site':
      if (!isKind(kind)) break
      return { to, kind }
    case 'start':
    case 'emulator':
    case 'files':
    case 'saves':
    case 'folder':
      return { to, id: readId(id) }
    case 'game':
      return { to, id: readGame(id) }
    case 'save':
      if (typeof save !== 'number' || !Number.isInteger(save) || save < 0) break
      return { to, id: readGame(id), save }
  }
  throw new InvalidInput('That cannot be opened.')
}
