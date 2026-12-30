import { win32 } from 'node:path'
import { AUTOMATION_ICONS, DELAYS, isAutomationId, LONGEST_ARGUMENTS, MOST_ARGUMENTS, MOST_AUTOMATIONS, MOST_NAME, MOST_STEPS, TIME_LIMITS, USUAL_LIMIT, type Automation, type AutomationIcon, type CloseStep, type RunStep, type StepResult, type StepRun } from '../../shared/automations'
import { isGameId } from '../ids'
import { asCount, asObject } from '../providers/system'
import { isStepFile } from './command'
import type { Fingerprint } from './fingerprint'
import type { Opened } from './start'

/** What the app has saved about automations. Paths in here are run, so whatever does not fit is left out, and the automation is then off. The rest stays. */

export interface SavedRun extends Omit<RunStep, 'file' | 'folder' | 'kind' | 'problem' | 'changeable'> {
  /** Missing after an import, until the user chooses it. `name`: what it was called on the other PC. */
  path?: string
  print?: Fingerprint
  name?: string
}
export type SavedStep = SavedRun | CloseStep
export type SavedAutomation = Omit<Automation, 'before' | 'after'> & { before: SavedStep[]; after: SavedStep[] }

/** A program that a step has started and left open. */
export interface LeftOpen extends Opened {
  automation: string
  /** The file of its step, when that runs as administrator. */
  admin?: string
}

/** A game that was started with automations, and whose steps after it have not run yet. */
export interface Session {
  game: string
  title: string
  folder?: string
  at: number
  /** In the order of the list. Their steps after the game are due. */
  automations: string[]
  programs: LeftOpen[]
  /** Steps after the game that have begun. Written down first, so that none runs twice. */
  begun: string[]
  /** It has closed, and its steps are running. */
  closing?: true
  /** The app cannot tell when it closes. */
  unseen?: true
  /** It closed long ago. The user decides. */
  old?: true
  /** The user started it outside the app. Nothing ran before it. */
  outside?: true
}

export interface SavedAutomations {
  automations: SavedAutomation[]
  sessions: Session[]
  log: StepRun[]
}

export const EMPTY: SavedAutomations = { automations: [], sessions: [], log: [] }
export const MOST_LOG = 60

const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value !== '' && value.length <= most && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)
const oneOf = <T>(value: unknown, choices: readonly T[], otherwise: T): T => (choices.includes(value as T) ? (value as T) : otherwise)
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const listOf = <T>(value: unknown, read: (one: Record<string, unknown>) => T | undefined): T[] => list(value).flatMap((one) => read(asObject(one)) ?? [])
const given = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined)) as T

export const isArguments = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= MOST_ARGUMENTS && value.every((arg) => typeof arg === 'string' && !/[\x00-\x1f]/.test(arg)) && value.join(' ').length <= LONGEST_ARGUMENTS
export const isFolder = (value: unknown): value is string => typeof value === 'string' && value.length <= 1000 && /^[a-z]:\\[^\x00-\x1f"<>|?*:]*$/i.test(value) && !value.split('\\').includes('..')

const readPrint = (raw: unknown): Fingerprint | undefined => {
  const { bytes, changedAt, hash } = asObject(raw)
  return asCount(bytes) !== undefined && asCount(changedAt) !== undefined && typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash) ? { bytes: bytes as number, changedAt: changedAt as number, hash } : undefined
}

/** `side`: some choices make sense only before a game. */
export function readStep(raw: unknown, side: 'before' | 'after'): SavedStep | undefined {
  const { id, does, path, print, name, args, workFolder, window, then, limit, delay, onFail, mayChange, admin } = asObject(raw)
  if (!isAutomationId(id)) return undefined
  if (does === 'close') return side === 'after' ? { id, does, delay: oneOf(delay, DELAYS, 0) } : undefined
  if (does !== 'run' || !isArguments(args)) return undefined
  const known = readPrint(print)
  if (path !== undefined && (!isStepFile(path) || !known)) return undefined
  return given<SavedRun>({
    id, does, ...(isStepFile(path) && { path, print: known }), ...(isText(name, 200) && { name }), args, ...(isFolder(workFolder) && { workFolder }),
    window: oneOf(window, ['hidden', 'minimised', 'normal'], 'hidden'), then: oneOf(then, side === 'before' ? ['wait', 'go', 'with'] : ['wait', 'go'], 'wait'),
    limit: oneOf(limit, TIME_LIMITS, USUAL_LIMIT), delay: oneOf(delay, DELAYS, 0), onFail: oneOf(onFail, ['go', 'stop'], 'go'), ...(mayChange === true && { mayChange }),
    ...(admin === true && mayChange !== true && { admin })
  })
}

export function readAutomation(raw: unknown): SavedAutomation | undefined {
  const { id, name, icon, before, after, all, off, outside } = asObject(raw)
  if (!isAutomationId(id) || !isText(name, MOST_NAME)) return undefined
  const [first, last] = [list(before), list(after)]
  const steps = { before: first.flatMap((one) => readStep(one, 'before') ?? []).slice(0, MOST_STEPS), after: last.flatMap((one) => readStep(one, 'after') ?? []).slice(0, MOST_STEPS) }
  // Half of it could do harm.
  const whole = steps.before.length === first.length && steps.after.length === last.length
  return { id, name, icon: oneOf<AutomationIcon>(icon, AUTOMATION_ICONS, 'automatic'), ...steps, ...(all === true && { all }), ...((off === true || !whole) && { off: true as const }), ...(outside === true && { outside }) }
}

const RESULTS: readonly StepResult[] = ['done', 'started', 'failed', 'late', 'skipped', 'cancelled', 'left']

export function parseAutomations(raw: unknown): SavedAutomations | undefined {
  const saved = asObject(raw)
  if (raw !== saved || !Array.isArray(saved.automations)) return undefined
  const all = listOf(saved.automations, readAutomation)
  const automations = [...new Map(all.map((one) => [one.id, one])).values()].slice(0, MOST_AUTOMATIONS)
  const isKnown = (id: unknown): id is string => automations.some((one) => one.id === id)
  return {
    automations,
    sessions: listOf(saved.sessions, ({ game, title, folder, at, automations: ids, programs, begun, closing, unseen, old, outside }): Session | undefined => {
      const due = list(ids).filter(isKnown)
      if (!isGameId(game) || !isText(title, 500) || asCount(at) === undefined || due.length === 0) return undefined
      return {
        game, title, ...(isFolder(folder) && { folder }), at: at as number, automations: due, begun: list(begun).filter(isAutomationId),
        programs: listOf(programs, ({ pid, at: since, automation, admin }): LeftOpen | undefined => (asCount(pid) && asCount(since) && isKnown(automation) ? { pid: pid as number, at: since as number, automation, ...(isText(admin, 300) && { admin }) } : undefined)),
        ...(closing === true && { closing }), ...(unseen === true && { unseen }), ...(old === true && { old }), ...(outside === true && { outside })
      }
    }),
    log: listOf(saved.log, ({ id, at, ms, automation, step, side, game, result, code, why, output, afterRestart, admin }): StepRun | undefined =>
      isAutomationId(id) && asCount(at) !== undefined && asCount(ms) !== undefined && isText(automation, MOST_NAME) && (side === 'before' || side === 'after') && RESULTS.includes(result as StepResult)
        ? given<StepRun>({
            id, at: at as number, ms: ms as number, automation, ...(isText(step, 300) && { step }), side, ...(isText(game, 500) && { game }), result: result as StepResult,
            ...(typeof code === 'number' && Number.isInteger(code) && { code }), ...(isText(why, 500) && { why }), ...(isText(output, 3000) && { output }), ...(afterRestart === true && { afterRestart }), ...(admin === true && { admin })
          })
        : undefined
    ).slice(0, MOST_LOG)
  }
}

export const fileName = ({ path, name }: Pick<SavedRun, 'path' | 'name'>): string => (path ? win32.basename(path) : (name ?? 'No file'))
