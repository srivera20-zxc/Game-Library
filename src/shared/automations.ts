import { collectionMembers } from './collections'
import { isExtra } from './extras'
import type { Collection, Game, Result, UserGameData } from './types'

/** Programs and scripts that run before a game starts and after it closes. Set up once, then a switch for every game. */

export const AUTOMATION_ICONS = ['automatic', 'play', 'power', 'gauge', 'heat', 'screen', 'palette', 'controller', 'sync', 'clock', 'shield', 'puzzle', 'layers', 'folder', 'drive', 'star', 'heart', 'flag', 'dice', 'filter'] as const
export type AutomationIcon = (typeof AUTOMATION_ICONS)[number]

/** Files that the app can run. The type of a file decides. */
export type FileKind = 'program' | 'batch' | 'powershell' | 'autohotkey' | 'script' | 'python'
export const FILE_KINDS: Record<string, FileKind> = { exe: 'program', com: 'program', bat: 'batch', cmd: 'batch', ps1: 'powershell', ahk: 'autohotkey', vbs: 'script', js: 'script', wsf: 'script', py: 'python' }
export const KIND_NAMES: Record<FileKind, string> = { program: 'Program', batch: 'Batch file', powershell: 'PowerShell script', autohotkey: 'AutoHotkey script', script: 'Windows script', python: 'Python script' }

export type Side = 'before' | 'after'
/** `minimised` and `normal` open without taking the focus, as far as the program allows. */
export type StepWindow = 'hidden' | 'minimised' | 'normal'
/** `wait`: until it has ended. `go`: goes on at once, and it stays open. `with`: only before a game, starts it right after the game was opened. */
export type StepThen = 'wait' | 'go' | 'with'
/** What happens when it does not work. `stop`: the game does not start, or the rest of the steps after it is left out. */
export type OnFail = 'go' | 'stop'

/** In seconds. */
export const TIME_LIMITS = [10, 30, 60, 120, 300, 600, 1800, 3600] as const
export const DELAYS = [0, 1, 2, 3, 5, 10, 15, 30, 60, 120] as const
export const USUAL_LIMIT = 60

export const MOST_AUTOMATIONS = 50
export const MOST_STEPS = 10
export const MOST_NAME = 40
export const MOST_ARGUMENTS = 50
/** All arguments of a step together. cmd.exe takes 8,191 characters. */
export const LONGEST_ARGUMENTS = 4000

/** `none`: no file yet, after an import. `gone`: it is not there. `changed`: not the file that the user chose. `host`: the program that runs such files is not on this PC. */
export type FileProblem = 'none' | 'gone' | 'changed' | 'host'

interface StepChoices {
  args: string[]
  window: StepWindow
  then: StepThen
  /** Only counts for `wait`. */
  limit: number
  delay: number
  onFail: OnFail
  /** The file updates itself, so the app does not mind when it changes. */
  mayChange?: true
  /** Windows asks for permission each time. Never together with `mayChange`: a changed file would run with full rights, unchecked. */
  admin?: true
}

export interface RunStep extends StepChoices {
  id: string
  does: 'run'
  /** The name of the file, and the folder that it is in. Only for showing. */
  file: string
  folder: string
  kind: FileKind
  /** Missing when it is the folder of the file. */
  workFolder?: string
  problem?: FileProblem
  /** Programs without administrator rights can change the file, or the program that runs it. */
  changeable?: true
}

/** Closes what the steps before the game have started and left open. Only after a game. */
export interface CloseStep {
  id: string
  does: 'close'
  delay: number
}

export type Step = RunStep | CloseStep

export interface Automation {
  id: string
  name: string
  icon: AutomationIcon
  before: Step[]
  after: Step[]
  /** For all games, apart from those with their own choice. */
  all?: true
  /** Does nothing for now. Imported ones begin this way. */
  off?: true
  /** Its steps after the game also run for a game that was not started here. */
  outside?: true
}

/** A step as the page sends it. Files and folders are tokens from Windows' own dialog. Missing ones stay as they were. */
export type StepDraft = (Omit<StepChoices, 'mayChange' | 'admin'> & { id: string; does: 'run'; mayChange: boolean; admin: boolean; file?: string; /** null: the folder of the file. */ workFolder?: string | null }) | CloseStep

export interface AutomationDraft {
  /** Missing for a new one. */
  id?: string
  name: string
  icon: AutomationIcon
  before: StepDraft[]
  after: StepDraft[]
  outside: boolean
}

export type StepResult = 'done' | 'started' | 'failed' | 'late' | 'skipped' | 'cancelled' | 'left'

/** One line of the log. */
export interface StepRun {
  id: string
  at: number
  ms: number
  automation: string
  /** The name of its file, or nothing for closing what was started. */
  step?: string
  side: Side
  /** Missing for a test. */
  game?: string
  /** `late`: it took longer than its time limit. `left`: not run, see `why`. */
  result: StepResult
  code?: number
  why?: string
  /** The last lines that it wrote. */
  output?: string
  /** The game had closed while the app was not open. */
  afterRestart?: true
  admin?: true
}

/** What is running now. */
export interface Progress {
  purpose: 'play' | 'after' | 'test'
  /** The title of the game. Missing for a test. */
  game?: string
  side: Side
  automation: string
  icon: AutomationIcon
  step?: string
  number: number
  of: number
  since: number
  /** When its delay is over, or its time limit. */
  until?: number
  waiting?: true
  /** Windows shows its question about administrator rights. */
  asking?: true
}

/** A game with steps that are still to run after it. */
export interface OpenGame {
  id: string
  title: string
  automations: string[]
  /** `unseen`: the app cannot tell when this game closes. `old`: it closed long ago, while the app was not open. The user decides. */
  asks?: 'unseen' | 'old'
}

export interface AutomationsState {
  list: Automation[]
  /** The newest first. */
  log: StepRun[]
  run?: Progress
  open: OpenGame[]
}

export type AutomationsChange =
  | { do: 'remove' | 'duplicate'; id: string }
  | { do: 'on' | 'all'; id: string; on: boolean }
  /** The user has seen that this file is another one now, and wants it. */
  | { do: 'useChanged'; id: string; step: string }
  | { do: 'order'; ids: string[] }
  | { do: 'clearLog' }
  /** For a game in `open`: run its steps now, or leave them out. */
  | { do: 'runAfter' | 'dropAfter'; game: string }
  | { do: 'export' | 'import' }
  /** Shows the file of a step in Explorer. */
  | { do: 'show'; id: string; step: string }

/** `skip`: this step. `start`: every step that is left, and the game starts. `cancel`: the game does not start. */
export type RunAnswer = 'skip' | 'start' | 'cancel'

export interface PickedFile {
  token: string
  file: string
  folder: string
  kind: FileKind
  /** What fits this kind of file. */
  window: StepWindow
  then: StepThen
  problem?: FileProblem
  changeable?: true
}
/** Without `picked`, the user closed the dialog. */
export type PickedFileResult = { ok: true; picked?: PickedFile } | { ok: false; error: string }
export type PickedFolderResult = { ok: true; picked?: { token: string; path: string } } | { ok: false; error: string }

export interface AutomationsApi {
  /** Looks again whether each file is there and still the same. */
  checkAutomations(): Promise<Result>
  /** Opens Windows' dialog. The page never gets to choose a path. */
  pickAutomationFile(): Promise<PickedFileResult>
  pickAutomationFolder(): Promise<PickedFolderResult>
  saveAutomation(draft: AutomationDraft): Promise<Result>
  changeAutomations(change: AutomationsChange): Promise<Result>
  /** Runs one side now, without a game. */
  testAutomation(id: string, side: Side): Promise<Result>
  answerAutomation(answer: RunAnswer): Promise<Result>
}

export const didFail = ({ result }: Pick<StepRun, 'result'>): boolean => result === 'failed' || result === 'late' || result === 'left'
export function sayWhy({ result, code, why }: Pick<StepRun, 'result' | 'code' | 'why'>): string {
  if (result === 'late') return `It took longer than its time limit.${why ? ` ${why}` : ''}`
  return why ?? (code === undefined ? 'It did not work.' : `It ended with code ${code}.`)
}
export const isAutomationId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{12}$/.test(value)
export const stepName = (step: Step | StepDraft): string => (step.does === 'close' ? 'Close what was started' : 'folder' in step ? step.file : '')
export const problemsOf = ({ before, after }: Pick<Automation, 'before' | 'after'>): RunStep[] => [...before, ...after].filter((step): step is RunStep => step.does === 'run' && step.problem !== undefined)

/** Why a game has an automation or not. `own`: the user's choice for this game. */
export interface AutomationChoice {
  on: boolean
  from?: 'own' | 'all' | 'collection'
  /** The first collection that turns it on. */
  collection?: string
}

/** For every game: the same as `automationFor`, but it sorts the games into collections only once. */
export function automationChoices(automation: Pick<Automation, 'id' | 'all'>, games: Game[], collections: Collection[], userData: Record<string, UserGameData>, now: number): Map<string, AutomationChoice> {
  return new Map([...usualChoices(automation, games, collections, userData, now)].map(([id, usually]): [string, AutomationChoice] => {
    const own = userData[id]?.automations?.[automation.id]
    return [id, own === undefined ? usually : { on: own, from: 'own' }]
  }))
}

/** What every game would have without its own choice. */
export function usualChoices({ id, all }: Pick<Automation, 'id' | 'all'>, games: Game[], collections: Collection[], userData: Record<string, UserGameData>, now: number): Map<string, AutomationChoice> {
  const members = [...collectionMembers(collections.filter(({ automations }) => automations?.includes(id)), games, userData, now)]
  return new Map(games.map((game) => [game.id, usual(game, userData[game.id], all, members.find(([, ids]) => ids.has(game.id))?.[0])]))
}

const usual = (game: Game, data: UserGameData | undefined, all: true | undefined, collection: string | undefined): AutomationChoice => {
  // A tool can stay open for days, so only its own switch counts.
  if (all && !isExtra(game, data)) return { on: true, from: 'all' }
  return collection === undefined ? { on: false } : { on: true, from: 'collection', collection }
}

/** What was chosen for the game, or else whether it is for all games or for one of its collections. */
export const automationFor = (automation: Pick<Automation, 'id' | 'all'>, game: Game, collections: Collection[], data: UserGameData | undefined, now: number): AutomationChoice =>
  automationChoices(automation, [game], collections, data ? { [game.id]: data } : {}, now).get(game.id)!

/**
 * Takes a line apart into arguments. A space ends one, unless it is between quotation marks. Two of them next to each other stand for one inside.
 * undefined when one is not closed.
 */
export function splitLine(line: string): string[] | undefined {
  const parts: string[] = []
  let part: string | undefined
  let quoted = false
  for (let at = 0; at < line.length; at++) {
    const letter = line[at]!
    if (letter === '"') {
      if (quoted && line[at + 1] === '"') {
        part += '"'
        at++
      } else {
        quoted = !quoted
        part ??= ''
      }
    } else if (/\s/.test(letter) && !quoted) {
      if (part !== undefined) parts.push(part)
      part = undefined
    } else part = (part ?? '') + letter
  }
  if (quoted) return undefined
  return part === undefined ? parts : [...parts, part]
}

/** The other way round. */
export const joinLine = (args: readonly string[]): string => args.map((arg) => (arg === '' || /[\s"]/.test(arg) ? `"${arg.replaceAll('"', '""')}"` : arg)).join(' ')

/** What an argument can hold about the game. */
export const PLACEHOLDERS = { '%TITLE%': 'the title of the game', '%FOLDER%': 'the folder of the game', '%STORE%': 'its store, such as steam' } as const
export type Placeholder = keyof typeof PLACEHOLDERS
/** Each argument stays one, whatever a value holds. */
export const fillPlaceholders = (args: readonly string[], values: Record<Placeholder, string>): string[] => args.map((arg) => arg.replace(/%(?:TITLE|FOLDER|STORE)%/g, (name) => values[name as Placeholder]))
