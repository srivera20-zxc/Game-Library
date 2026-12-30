import { isKind, SYSTEMS, type EmulatorKind, type GameDetails, type OwnSystem, type SystemId } from '../../shared/emulators'
import { isLocalProgram } from '../added/folder'
import { asCount, asObject } from '../providers/system'

/** What the app has saved about emulators and their games. Paths in here become commands, so whatever does not fit is left out. The rest stays. */

export interface SavedEmulator {
  id: string
  kind?: EmulatorKind
  name: string
  exe: string
  /** Missing for a known one that plays its usual systems. */
  systems?: SystemId[]
  args?: string
  fullscreen?: true
  notes?: string
  /** Found by the app. It goes when its program does, unless the user changed something. */
  found?: true
  files?: string
  saves?: string
}

export interface SavedFolder {
  id: string
  path: string
  single?: true
  system: SystemId
  watch: boolean
  lookedAt?: number
  unsure?: number
  cut?: true
}

/** From the last look. */
export interface SavedGame {
  /** `other:emu-...` */
  id: string
  /** From the name of its file. Several games can have the same. */
  title: string
  system: SystemId
  folder: string
  path: string
  bytes: number
  region?: string
  languages?: string[]
  revision?: string
  discs?: { disc: number; path: string }[]
  root?: string
  archive?: true
  empty?: true
  addedAt: number
}

/** The user's choices for a game. They stay when its file is gone, because it can come back. */
export interface Choice {
  emulator?: string
  args?: string
  fullscreen?: boolean
  notes?: string
  leftOut?: true
  details?: GameDetails
  /** Taken from another game with the same title, along with its details. */
  heroUrl?: string
}

/** A game that the app started. */
export interface Session {
  game: string
  pid: number
  exe: string
  at: number
}

export interface SavedEmulators {
  emulators: SavedEmulator[]
  folders: SavedFolder[]
  games: SavedGame[]
  plays: Record<SystemId, string>
  choices: Record<string, Choice>
  systems: OwnSystem[]
  /** Programs that the user took out of the list. */
  ignored: string[]
  sessions: Session[]
}

export const EMPTY: SavedEmulators = { emulators: [], folders: [], games: [], plays: {}, choices: {}, systems: [], ignored: [], sessions: [] }

export const isEmulatorId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{12}$/.test(value)
export const isOwnSystem = (value: unknown): value is string => typeof value === 'string' && /^own-[0-9a-f]{12}$/.test(value)
export const isEmulatedId = (value: unknown): value is string => typeof value === 'string' && /^other:emu-[0-9a-f]{16}$/.test(value)
/** On a drive of this PC, and one that Windows takes as it is. */
export const isLocalPath = (value: unknown): value is string => typeof value === 'string' && value.length <= 1000 && /^[a-z]:\\[^\x00-\x1f"<>|?*]*$/i.test(value) && !value.slice(2).includes(':') && !value.split('\\').includes('..')

const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value !== '' && value.length <= most && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)
const text = (value: unknown, most: number): string | undefined => (isText(value, most) ? value : undefined)
const listOf = <T>(value: unknown, read: (one: Record<string, unknown>) => T | undefined): T[] => (Array.isArray(value) ? value.flatMap((one) => read(asObject(one)) ?? []) : [])
const given = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined)) as T
const texts = (value: unknown, most: number, longest: number): string[] | undefined => {
  const list = Array.isArray(value) ? value.filter((one) => isText(one, longest)).slice(0, most) : []
  return list.length > 0 ? list : undefined
}

export const isType = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]{1,10}$/.test(value)
export const isCoverUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 1000) return false
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.username && !url.password
}

export function readDetails(raw: unknown): GameDetails | undefined {
  const { title, region, languages, coverUrl, description, developer, publisher, released, genres } = asObject(raw)
  const details = given<GameDetails>({
    title: text(title, 120), region: text(region, 60), languages: text(languages, 60), ...(isCoverUrl(coverUrl) && { coverUrl }), description: text(description, 5000),
    developer: text(developer, 120), publisher: text(publisher, 120), ...(typeof released === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(released) && { released }), genres: texts(genres, 20, 60)
  })
  return Object.keys(details).length > 0 ? details : undefined
}

export function readChoice(raw: unknown): Choice | undefined {
  const { emulator, args, fullscreen, notes, leftOut, details, heroUrl } = asObject(raw)
  const choice = given<Choice>({
    ...(isEmulatorId(emulator) && { emulator }), args: text(args, 1000), ...(typeof fullscreen === 'boolean' && { fullscreen }), notes: text(notes, 5000), ...(leftOut === true && { leftOut }),
    details: readDetails(details), ...(isCoverUrl(heroUrl) && { heroUrl })
  })
  return Object.keys(choice).length > 0 ? choice : undefined
}

export function parseEmulators(raw: unknown): SavedEmulators | undefined {
  const saved = asObject(raw)
  if (raw !== saved || !Array.isArray(saved.emulators) || !Array.isArray(saved.folders)) return undefined
  const systems = listOf(saved.systems, ({ id, name, types }): OwnSystem | undefined => (isOwnSystem(id) && isText(name, 60) ? { id, name, types: Array.isArray(types) ? types.filter(isType).slice(0, 30) : [] } : undefined))
  const isSystem = (value: unknown): value is SystemId => typeof value === 'string' && (Object.hasOwn(SYSTEMS, value) || systems.some(({ id }) => id === value))
  const emulators = listOf(saved.emulators, ({ id, kind, name, exe, systems: plays, args, fullscreen, notes, found, files, saves }): SavedEmulator | undefined =>
    isEmulatorId(id) && isText(name, 120) && isLocalProgram(exe) && (kind === undefined || isKind(kind) || Array.isArray(plays))
      ? given<SavedEmulator>({
          // One that a newer version knows is still a program with systems.
          id, ...(isKind(kind) && { kind }), name, exe, ...(Array.isArray(plays) && { systems: plays.filter(isSystem) }), args: text(args, 1000), ...(fullscreen === true && { fullscreen }), notes: text(notes, 5000),
          ...(found === true && { found }), ...(isLocalPath(files) && { files }), ...(isLocalPath(saves) && { saves })
        })
      : undefined
  )
  const folders = listOf(saved.folders, ({ id, path, single, system, watch, lookedAt, unsure, cut }): SavedFolder | undefined =>
    isEmulatorId(id) && isLocalPath(path) && (isSystem(system) || system === 'mixed')
      ? given<SavedFolder>({ id, path, ...(single === true && { single }), system, watch: watch !== false, lookedAt: asCount(lookedAt), unsure: asCount(unsure), ...(cut === true && { cut }) })
      : undefined
  )
  const games = listOf(saved.games, ({ id, title, system, folder, path, bytes, region, languages, revision, discs, root, archive, empty, addedAt }): SavedGame | undefined => {
    if (!isEmulatedId(id) || !isText(title, 200) || !isSystem(system) || !folders.some((one) => one.id === folder) || !isLocalPath(path)) return undefined
    const several = listOf(discs, ({ disc, path: one }) => (asCount(disc) !== undefined && isLocalPath(one) ? { disc: disc as number, path: one } : undefined))
    return given<SavedGame>({
      id, title, system, folder: folder as string, path, bytes: asCount(bytes) ?? 0, region: text(region, 200), languages: texts(languages, 40, 10), revision: text(revision, 60), ...(several.length > 1 && { discs: several }), ...(isLocalPath(root) && { root }),
      ...(archive === true && { archive }), ...(empty === true && { empty }), addedAt: asCount(addedAt) ?? 0
    })
  })
  return {
    emulators, folders, systems,
    games: [...new Map(games.map((game) => [game.id, game])).values()],
    plays: Object.fromEntries(Object.entries(asObject(saved.plays)).filter((one): one is [string, string] => isSystem(one[0]) && isEmulatorId(one[1]))),
    choices: Object.fromEntries(Object.entries(asObject(saved.choices)).flatMap(([id, raw]) => {
      const choice = isEmulatedId(id) ? readChoice(raw) : undefined
      return choice ? [[id, choice]] : []
    })),
    ignored: Array.isArray(saved.ignored) ? saved.ignored.filter(isLocalProgram).slice(0, 500) : [],
    sessions: listOf(saved.sessions, ({ game, pid, exe, at }): Session | undefined => (isEmulatedId(game) && asCount(pid) && isLocalProgram(exe) && asCount(at) !== undefined ? { game, pid: pid as number, exe, at: at as number } : undefined))
  }
}
