import { randomBytes } from 'node:crypto'
import { MOST_AUTOMATIONS, MOST_NAME, stepName, type Step } from '../../shared/automations'
import { asObject } from '../providers/system'
import { fileName, readAutomation, type SavedAutomation, type SavedStep } from './record'

/** A file with automations for another PC. It holds no folders, and says no more than which file each step had. */

const FORMAT = 'game-library-automations'
export const newId = (): string => randomBytes(6).toString('hex')

export function exportAutomations(automations: SavedAutomation[]): string {
  const step = (one: SavedStep): object => {
    if (one.does === 'close') return { does: one.does, delay: one.delay }
    const { does, args, window, then, limit, delay, onFail, mayChange, admin } = one
    return { does, name: fileName(one), args, window, then, limit, delay, onFail, ...(mayChange && { mayChange }), ...(admin && { admin }) }
  }
  return `${JSON.stringify({ format: FORMAT, version: 1, automations: automations.map(({ name, icon, before, after, outside }) => ({ name, icon, before: before.map(step), after: after.map(step), ...(outside && { outside }) })) }, null, 2)}\n`
}

/** undefined when it is not such a file. Everything in it arrives off, without files and without administrator rights, whatever it says. */
export function importAutomations(text: string): SavedAutomation[] | undefined {
  let raw: Record<string, unknown>
  try {
    raw = asObject(JSON.parse(text))
  } catch {
    return undefined
  }
  if (raw.format !== FORMAT || !Array.isArray(raw.automations)) return undefined
  const steps = (value: unknown): unknown[] => (Array.isArray(value) ? value.map((one) => ({ ...asObject(one), id: newId(), path: undefined, print: undefined, workFolder: undefined, admin: undefined })) : [])
  return raw.automations.slice(0, MOST_AUTOMATIONS).flatMap((one) => {
    const { name, icon, before, after, outside } = asObject(one)
    const title = typeof name === 'string' ? name.replace(/[\x00-\x1f\s]+/g, ' ').trim().slice(0, MOST_NAME) : ''
    return readAutomation({ id: newId(), name: title, icon, before: steps(before), after: steps(after), outside, off: true }) ?? []
  })
}

/** What a file brings, for the question before it is added. */
export const summary = (automations: SavedAutomation[]): string =>
  automations.map(({ name, before, after }) => `${name}: ${[...before, ...after].map((step) => (step.does === 'close' ? stepName(step as Step) : [fileName(step), ...step.args].join(' '))).join(', ') || 'no steps'}`).join('\n').slice(0, 1500)

/** “Name”, “Name 2”, “Name 3”. */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((one) => one.toLowerCase()))
  for (let n = 1; ; n++) {
    const end = n === 1 ? '' : ` ${n}`
    const next = `${name.slice(0, MOST_NAME - end.length).trimEnd()}${end}`
    if (!used.has(next.toLowerCase())) return next
  }
}
