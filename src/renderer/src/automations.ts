import { DELAYS, joinLine, KIND_NAMES, problemsOf, splitLine, stepName, TIME_LIMITS, USUAL_LIMIT, type Automation, type AutomationChoice, type AutomationsApi, type AutomationsState, type CloseStep, type FileProblem, type PickedFile, type RunStep, type Side, type Step, type StepDraft, type StepResult, type StepRun } from '../../shared/automations'
import type { Collection, Game, LibraryApi, UserGameData } from '../../shared/types'

export type AutomationsApiPart = AutomationsApi & Pick<LibraryApi, 'updateGames' | 'updateCollection'>

/** For one automation: what each game has, and what it would have without its own choice. */
export interface Use {
  choices: Map<string, AutomationChoice>
  usual: Map<string, AutomationChoice>
}

export const RESULTS: Record<StepResult, string> = { done: 'Worked', started: 'Started', failed: 'Did not work', late: 'Took too long', skipped: 'Skipped', cancelled: 'Stopped', left: 'Not run' }

export const PROBLEMS: Record<FileProblem, string> = {
  none: 'needs its file. Edit this automation to choose it.',
  gone: 'is not there any more. It will not run.',
  changed: 'is not the same as when you chose it. It will not run until you say so.',
  host: 'cannot run, because the program for such files is not on this PC.'
}

const seconds = (value: number): string => (value < 60 ? `${value} s` : value < 3600 ? `${value / 60} min` : `${value / 3600} h`)
const long = (value: number): string => {
  const [count, unit] = value < 60 ? [value, 'second'] : value < 3600 ? [value / 60, 'minute'] : [value / 3600, 'hour']
  return `${count} ${unit}${count === 1 ? '' : 's'}`
}
/** With the one in use, which can be another after an import. */
const choices = (all: readonly number[], current: number): number[] => [...new Set([...all, current])].sort((a, b) => a - b)
export const limitChoices = (current: number): [number, string][] => choices(TIME_LIMITS, current).map((value) => [value, long(value)])
export const delayChoices = (current: number): [number, string][] => choices(DELAYS, current).map((value) => [value, value === 0 ? 'No' : long(value)])

export const WINDOWS = { hidden: 'Hidden', minimised: 'Minimised', normal: 'Normal' } as const
export const thenChoices = (side: Side): [RunStep['then'], string][] => [
  ['wait', 'Wait until it has ended'],
  ['go', 'Go on at once'],
  ...(side === 'before' ? [['with', 'Start it right after the game'] as [RunStep['then'], string]] : [])
]
export const failChoices = (side: Side): [RunStep['onFail'], string][] => side === 'before'
  ? [['go', 'Start the game anyway'], ['stop', 'Do not start the game']]
  : [['go', 'Go on with the next step'], ['stop', 'Leave out the rest']]

/** One line about what a step does, next to its file. */
export function describeStep(step: Pick<RunStep, 'window' | 'then' | 'limit' | 'delay' | 'onFail'> & { admin?: boolean }, side: Side): string {
  const { window, then, limit, delay, onFail, admin } = step
  return [
    admin && 'as administrator',
    delay > 0 && `after ${seconds(delay)}`,
    { hidden: 'hidden', minimised: 'minimised', normal: 'in a normal window' }[window],
    { wait: `waits up to ${seconds(limit)}`, go: 'goes on at once', with: 'starts right after the game' }[then],
    onFail === 'stop' && then !== 'with' && (side === 'before' ? 'no game if it fails' : 'the rest is left out if it fails')
  ].filter(Boolean).join(' · ').replace(/^./, (letter) => letter.toUpperCase())
}
export const describeClose = ({ delay }: CloseStep): string => `Programs that the steps before the game left open${delay > 0 ? `, after ${seconds(delay)}` : ''}`

/** In the editor. Arguments are one line there. */
export type EditedStep = CloseStep | (Omit<RunStep, 'args' | 'mayChange' | 'admin' | 'workFolder'> & {
  line: string
  mayChange: boolean
  admin: boolean
  /** Missing: the folder of the file. */
  workFolder?: string | undefined
  /** From Windows' dialog. Missing: as it was. */
  fileToken?: string
  folderToken?: string | null
})
export type EditedRun = Exclude<EditedStep, CloseStep>

export const newStepId = (): string => crypto.randomUUID().replaceAll('-', '').slice(0, 12)
export const editStep = (step: Step): EditedStep => {
  if (step.does === 'close') return step
  const { args, mayChange, admin, ...rest } = step
  return { ...rest, line: joinLine(args), mayChange: mayChange === true, admin: admin === true }
}
export const newRun = ({ token, file, folder, kind, window, then, problem, changeable }: PickedFile): EditedRun =>
  ({ id: newStepId(), does: 'run', file, folder, kind, window, then, fileToken: token, line: '', limit: USUAL_LIMIT, delay: 0, onFail: 'go', mayChange: false, admin: false, ...(problem && { problem }), ...(changeable && { changeable }) })
/** Another file for a step keeps its choices, and a working folder of its own. Administrator rights were for that one file only. */
export const withFile = ({ problem: _, changeable: __, ...step }: EditedRun, { token, file, folder, kind, problem, changeable }: PickedFile): EditedRun =>
  ({ ...step, fileToken: token, file, folder, kind, admin: step.admin && step.file === file && step.folder === folder, ...(problem && { problem }), ...(changeable && { changeable }) })

/** undefined when a quotation mark in the arguments is not closed. */
export function draftStep(step: EditedStep): StepDraft | undefined {
  if (step.does === 'close') return step
  const args = splitLine(step.line)
  if (!args) return undefined
  const { id, does, window, then, limit, delay, onFail, mayChange, admin, fileToken, folderToken } = step
  return { id, does, args, window, then, limit, delay, onFail, mayChange, admin, ...(fileToken && { file: fileToken }), ...(folderToken !== undefined && { workFolder: folderToken }) }
}

export const kindName = ({ kind }: Pick<RunStep, 'kind'>): string => KIND_NAMES[kind]

/** The steps of a side in one line. */
export const stepsLine = (steps: Step[]): string => steps.map((step) => (step.does === 'close' ? 'close what was started' : `${stepName(step) || 'a step without a file'}${step.admin ? ' (as administrator)' : ''}`)).join(', ')

const count = (n: number, what: string): string => `${n.toLocaleString('en')} ${what}${n === 1 ? '' : 's'}`

/** Which games have it, in a few words. */
export function usesText(automation: Pick<Automation, 'id' | 'all'>, games: Game[], collections: Collection[], userData: Record<string, UserGameData>): string {
  const own = (on: boolean) => games.filter(({ id }) => userData[id]?.automations?.[automation.id] === on)
  const without = own(false).length
  const except = without > 0 ? `, except ${without.toLocaleString('en')}` : ''
  if (automation.all) return `All games${except}`
  const [one, ...others] = own(true)
  const names = collections.filter(({ automations }) => automations?.includes(automation.id)).map(({ name }) => `“${name}”`)
  const parts = [
    one && (others.length === 0 ? one.title : count(others.length + 1, 'game')),
    names.length > 0 && (names.length <= 2 ? `the games in ${names.join(' and ')}` : `the games in ${names.length} collections`)
  ].filter(Boolean)
  return parts.length === 0 ? 'No games yet' : `${parts.join(' and ').replace(/^t/, 'T')}${except}`
}

/** For the question before deleting: the first games by name, and how many more. */
export function namesOf(games: Game[], most = 5): string {
  const names = games.map(({ title }) => title).sort((a, b) => a.localeCompare(b))
  const more = names.length - most
  return more > 1 ? `${names.slice(0, most).join(', ')} and ${more.toLocaleString('en')} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '')
}

export const summaryOf = (state: AutomationsState | undefined): string => {
  if (!state || state.list.length === 0) return 'None yet'
  const problems = state.list.filter((one) => !one.off && problemsOf(one).length > 0).length
  return problems > 0 ? `${problems === 1 ? '1 needs' : `${problems} need`} attention` : `${state.list.length} set up`
}

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
export function formatRunTime(at: number, now: number): string {
  const [then, today] = [new Date(at), new Date(now)]
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(then.toDateString()).getTime()) / 86_400_000)
  return `${days === 0 ? 'Today' : days === 1 ? 'Yesterday' : day.format(then)}, ${time.format(then)}`
}
export const formatTook = (ms: number): string => (ms < 1000 ? 'under 1 s' : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`)
export const whereRan = ({ game, side }: Pick<StepRun, 'game' | 'side'>): string => (game ? `${side === 'before' ? 'before' : 'after'} ${game}` : 'test')
