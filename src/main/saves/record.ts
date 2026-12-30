import { KEEPS, LIMITS, LONGEST_PATTERN, MOST_LABEL, MOST_PATTERNS, USUAL_IGNORE } from '../../shared/saves'
import { isGameId } from '../ids'
import { isSafePath } from '../mods/names'
import type { Step } from '../mods/files'
import { asCount, asObject } from '../providers/system'
import type { BackupHead } from './backup'

/** What the app has saved about backups. The folder with the backups is the truth about those: this only saves reading them again. */

/** A place that the user added. */
export interface OwnPlace {
  key: string
  path: string
  is: 'folder' | 'file'
}

export interface SavedGame {
  title: string
  off?: true
  own: OwnPlace[]
  /** Ids of places that stay out of backups. */
  skip: string[]
  /** Ids of large places that the user wants in. */
  want: string[]
  labels: Record<string, string>
  /** What the saves looked like at the last backup, or at a look that found the same content. */
  print?: string
  /** The content of the last backup. */
  digest?: string
  autoAt?: number
}

export interface SavedHead extends BackupHead {
  /** Of the file, to see whether it is still the same one. */
  size: number
  mtime: number
  files: number
  missed: number
  digest: string
}

export interface RestoreStep extends Step {
  root: number
  /** When the file was changed last, before and after. */
  was?: number
  mtime?: number
}
/** Written before the first file is changed, and gone after the last. Whatever is still here was cut short. */
export interface RestoreWork {
  gameId: string
  title: string
  /** Its folder in the app's own one, with the files from the backup and those that were there. */
  vault: string
  roots: string[]
  steps: RestoreStep[]
  folders: { root: number; path: string }[]
  /** Nothing may run from here while files are changed. */
  programs: string[]
}

export interface SavedSaves {
  seen: boolean
  on: boolean
  keep: number
  limitGb: number
  emulated: boolean
  ignore: string[]
  /** Missing for the usual one. */
  folder?: string
  old?: string
  games: Record<string, SavedGame>
  heads: Record<string, SavedHead>
  work?: RestoreWork
}

export const emptySaves = (): SavedSaves => ({ seen: false, on: true, keep: 10, limitGb: 10, emulated: true, ignore: [...USUAL_IGNORE], games: {}, heads: {} })
export const emptyGame = (title: string): SavedGame => ({ title, own: [], skip: [], want: [], labels: {} })

const isText = (value: unknown, most = 400): value is string => typeof value === 'string' && value !== '' && value.length <= most && !/[\x00-\x1f]/.test(value)
const isPlace = (value: unknown): boolean => isText(value, 1000) && /^[a-z]:\\/i.test(value) && !/(?:^|\\)\.\.?(?:\\|$)/.test(value)
const isHash = (value: unknown, length: number): boolean => typeof value === 'string' && value.length === length && /^[0-9a-f]+$/.test(value)
const isId = (value: unknown): boolean => isHash(value, 12)
const isNumber = (value: unknown): boolean => value === undefined || (typeof value === 'number' && Number.isFinite(value))
const every = (value: unknown, check: (one: Record<string, unknown>) => boolean): boolean => Array.isArray(value) && value.every((one) => check(asObject(one)))
const all = (value: unknown, check: (one: unknown) => boolean): boolean => Array.isArray(value) && value.every(check)
const isPattern = (value: unknown): boolean => isText(value, LONGEST_PATTERN)

const isGame = (game: Record<string, unknown>): boolean =>
  isText(game.title) && (game.off === undefined || game.off === true) && every(game.own, ({ key, path, is }) => isText(key) && isPlace(path) && (is === 'folder' || is === 'file'))
  && all(game.skip, isId) && all(game.want, isId) && game.labels === asObject(game.labels) && Object.entries(asObject(game.labels)).every(([id, label]) => isId(id) && isText(label, MOST_LABEL))
  && (game.print === undefined || isHash(game.print, 32)) && (game.digest === undefined || isHash(game.digest, 64)) && isNumber(game.autoAt)

const isHead = (head: Record<string, unknown>): boolean =>
  isId(head.id) && isGameId(asObject(head.game).id) && isText(asObject(head.game).title) && ['at', 'size', 'mtime', 'files', 'missed'].every((key) => typeof head[key] === 'number') && ['hand', 'auto', 'before'].includes(head.kind as string) && isHash(head.digest, 64)

function isWork(work: Record<string, unknown>): boolean {
  const roots = work.roots
  const isRoot = (root: unknown): boolean => Array.isArray(roots) && Number.isInteger(root) && (root as number) >= 0 && (root as number) < roots.length
  const isContent = (value: unknown): boolean => value === undefined || (isHash(asObject(value).hash, 64) && asCount(asObject(value).bytes) !== undefined && isSafePath(asObject(value).at))
  return isGameId(work.gameId) && isText(work.title) && isId(work.vault) && all(roots, isPlace) && all(work.programs, isPlace)
    && every(work.steps, ({ root, path, before, after, was, mtime }) => isRoot(root) && isSafePath(path) && isContent(before) && isContent(after) && isNumber(was) && isNumber(mtime))
    && every(work.folders, ({ root, path }) => isRoot(root) && isSafePath(path))
}

export function parseSaves(raw: unknown): SavedSaves | undefined {
  const one = asObject(raw)
  if (raw !== one) return undefined
  const { seen, on, keep, limitGb, emulated, ignore, folder, old, games, heads, work } = one
  const isFine = [seen, on, emulated].every((value) => typeof value === 'boolean') && KEEPS.includes(keep as 0) && LIMITS.includes(limitGb as 0)
    && all(ignore, isPattern) && (ignore as unknown[]).length <= MOST_PATTERNS && (folder === undefined || isPlace(folder)) && (old === undefined || isPlace(old))
    && games === asObject(games) && Object.entries(asObject(games)).every(([id, game]) => isGameId(id) && isGame(asObject(game)))
    && (work === undefined || isWork(asObject(work)))
  if (!isFine) return undefined
  // These can always be read again from the backups themselves.
  const known = Object.entries(asObject(heads)).filter(([id, head]) => isId(id) && isHead(asObject(head)))
  return { ...(raw as SavedSaves), heads: Object.fromEntries(known) as Record<string, SavedHead> }
}
