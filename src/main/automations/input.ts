import { AUTOMATION_ICONS, DELAYS, isAutomationId, LONGEST_ARGUMENTS, MOST_ARGUMENTS, MOST_AUTOMATIONS, MOST_NAME, MOST_STEPS, TIME_LIMITS, type AutomationDraft, type AutomationsChange, type RunAnswer, type Side, type StepDraft } from '../../shared/automations'
import { InvalidInput, readBoolean, readFields, readGameId, readModId } from '../input'
import { isArguments } from './record'

/** Checks for what the page about automations sends. It never sends a path or a command: files and folders are tokens from Windows' own dialog. The message is shown to the user. */

const wrong = (): InvalidInput => new InvalidInput('That change is not valid.')
const readOne = <T>(value: unknown, choices: readonly T[]): T => {
  if (!choices.includes(value as T)) throw wrong()
  return value as T
}
export const readAutomationId = (value: unknown): string => {
  if (!isAutomationId(value)) throw new InvalidInput('Unknown automation.')
  return value
}
export const readSide = (value: unknown): Side => readOne(value, ['before', 'after'] as const)
export const readRunAnswer = (value: unknown): RunAnswer => readOne(value, ['skip', 'start', 'cancel'] as const)

function readStep(value: unknown, side: Side): StepDraft {
  const { id, does, file, workFolder, args, window, then, limit, delay, onFail, mayChange, admin } = readFields(value, ['id', 'does', 'file', 'workFolder', 'args', 'window', 'then', 'limit', 'delay', 'onFail', 'mayChange', 'admin'])
  const step = { id: readAutomationId(id), delay: readOne(delay as number, DELAYS as readonly number[]) }
  if (does === 'close' && side === 'after') return { ...step, does }
  if (does !== 'run') throw wrong()
  if (!isArguments(args)) throw new InvalidInput(`A step can have up to ${MOST_ARGUMENTS} arguments with ${LONGEST_ARGUMENTS.toLocaleString('en')} characters in all.`)
  if (readBoolean(admin) && readBoolean(mayChange)) throw new InvalidInput('A file that may change cannot run as administrator.')
  return {
    ...step, does, args, window: readOne(window, ['hidden', 'minimised', 'normal'] as const), then: readOne(then, side === 'before' ? (['wait', 'go', 'with'] as const) : (['wait', 'go'] as const)),
    limit: readOne(limit as number, TIME_LIMITS as readonly number[]), onFail: readOne(onFail, ['go', 'stop'] as const), mayChange: readBoolean(mayChange), admin: readBoolean(admin),
    ...(file !== undefined && { file: readModId(file) }), ...(workFolder !== undefined && { workFolder: workFolder === null ? null : readModId(workFolder) })
  }
}

const readSteps = (value: unknown, side: Side): StepDraft[] => {
  if (!Array.isArray(value) || value.length > MOST_STEPS) throw new InvalidInput(`Up to ${MOST_STEPS} steps can run ${side} a game.`)
  return value.map((one) => readStep(one, side))
}

export function readAutomationDraft(value: unknown): AutomationDraft {
  const { id, name, icon, before, after, outside } = readFields(value, ['id', 'name', 'icon', 'before', 'after', 'outside'])
  const text = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : ''
  if (text === '' || text.length > MOST_NAME || /[\x00-\x1f]/.test(text)) throw new InvalidInput(`A name needs 1 to ${MOST_NAME} characters.`)
  const steps = { before: readSteps(before, 'before'), after: readSteps(after, 'after') }
  const ids = [...steps.before, ...steps.after].map((step) => step.id)
  if (new Set(ids).size < ids.length) throw wrong()
  return { ...(id !== undefined && { id: readAutomationId(id) }), name: text, icon: readOne(icon, AUTOMATION_ICONS), ...steps, outside: readBoolean(outside) }
}

export function readAutomationsChange(value: unknown): AutomationsChange {
  const { do: what, id, on, step, ids, game } = readFields(value, ['do', 'id', 'on', 'step', 'ids', 'game'])
  switch (what) {
    case 'clearLog':
    case 'export':
    case 'import':
      return { do: what }
    case 'remove':
    case 'duplicate':
      return { do: what, id: readAutomationId(id) }
    case 'on':
    case 'all':
      return { do: what, id: readAutomationId(id), on: readBoolean(on) }
    case 'useChanged':
    case 'show':
      return { do: what, id: readAutomationId(id), step: readAutomationId(step) }
    case 'runAfter':
    case 'dropAfter':
      return { do: what, game: readGameId(game) }
    case 'order':
      if (!Array.isArray(ids) || ids.length > MOST_AUTOMATIONS) throw wrong()
      return { do: what, ids: ids.map(readAutomationId) }
    default:
      throw wrong()
  }
}
