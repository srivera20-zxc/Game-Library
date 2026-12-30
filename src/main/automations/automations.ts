import { readFile, stat, writeFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import {
  FILE_KINDS, fillPlaceholders, MOST_AUTOMATIONS, type Automation, type AutomationDraft, type AutomationsChange, type AutomationsState, type FileProblem, type PickedFile, type PickedFileResult, type PickedFolderResult,
  didFail, sayWhy, type Progress, type RunAnswer, type Side, type Step, type StepDraft, type StepResult, type StepRun
} from '../../shared/automations'
import type { Game, Result } from '../../shared/types'
import { describeError } from '../errors'
import { batchLine, buildCommand, isStepFile, kindOf, subsystemOf, type FindHost } from './command'
import { compare, fingerprint, isChangeable } from './fingerprint'
import { fileName, isFolder, MOST_LOG, type LeftOpen, type SavedAutomation, type SavedAutomations, type SavedRun, type SavedStep, type Session } from './record'
import type { Command, FindOpen, Running, Starter } from './start'
import { exportAutomations, freeName, importAutomations, newId, summary } from './transfer'

export type PlayedGame = Pick<Game, 'id' | 'title' | 'store' | 'installPath'>

export interface AutomationsOptions {
  /** Fits JsonFile<SavedAutomations>. */
  file: { load(): Promise<SavedAutomations>; save(saved: SavedAutomations): Promise<void> }
  starter: Starter
  findOpen: FindOpen
  findHost: FindHost
  /** `ask`: as the X of a window. `end`: as Task Manager. */
  send(how: 'ask' | 'end', pids: number[]): Promise<number>
  /** Nothing that runs from these is ever closed. */
  gameFolders(): string[]
  /** The ids of the automations that a game has. */
  wanted(gameId: string): string[]
  game(id: string): PlayedGame | undefined
  /** Whether somebody will say when this game closes. */
  following(gameId: string): boolean
  /** Asks Windows now which games are open. */
  openGames(): Promise<string[]>
  chooseFile(): Promise<string | undefined>
  chooseFolder(): Promise<string | undefined>
  chooseExport(): Promise<string | undefined>
  chooseImport(): Promise<string | undefined>
  confirm(message: string, detail: string): Promise<boolean>
  showFile(path: string): void
  onChange(): void
  now?(): number
}

export interface Before {
  /** The game must not start. This is the answer to Play. */
  stop?: Result
  note?: string
  /** Something is to run after the game, so somebody has to notice when it closes. */
  watch: boolean
}

/** One round of steps, which the user can answer. */
interface Job {
  purpose: Progress['purpose']
  game?: PlayedGame
  answer?: RunAnswer
  /** Resolves with the next answer. */
  answered: Promise<void>
  tell(): void
  number: number
  of: number
  afterRestart?: true
}

const OK: Result = { ok: true }
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const GONE = fail('That automation no longer exists.')
/** The same as for HDR. Who knows what the PC is used for by then. */
const TOO_OLD_MS = 12 * 3_600_000
const POLITE_MS = 5_000
const LOOK_EVERY_MS = 500
/** A program needs a moment to end after it was told to. */
const END_MS = 2_000
/** Quitting waits this long for a step after a game. */
const QUIT_MS = 30_000
/** A game can start itself again. */
const REALLY_CLOSED_MS = 10_000
/** The desktop, and the part of Windows that every program without a window has. */
const NEVER_CLOSED = /\\(explorer|conhost)\.exe$/i
const MOST_IMPORT = 1024 * 1024
const MOST_PICKED = 40

/** Runs programs and scripts before a game starts and after it closes. It never looks for games itself: PlaytimeCounter says when one has closed. */
export class Automations {
  private readonly now: () => number
  private readonly sessions: Session[]
  /** Loaded from an earlier run of the app. */
  private readonly resumed: Set<Session>
  /** By the id of a step. */
  private readonly problems = new Map<string, FileProblem>()
  /** Steps with a file that other programs can change. */
  private readonly changeable = new Set<string>()
  private readonly picked = new Map<string, { file: string } | { folder: string }>()
  /** Rounds run one after the other. */
  private turn: Promise<unknown> = Promise.resolve()
  private job?: Job
  private progress?: Progress
  private isStarting = false
  /** From the steps before a game until it is open, by its id. `added`: what became due with this start. */
  private readonly attempts = new Map<string, { game: PlayedGame; undo: string[]; added: string[]; with: { automation: SavedAutomation; step: SavedRun }[] }>()
  private readonly soon = new Map<string, NodeJS.Timeout[]>()
  /** What a test has left open. */
  private tested: LeftOpen[] = []
  private running: string[] = []
  private closed = false

  private constructor(private readonly options: AutomationsOptions, private automations: SavedAutomation[], sessions: Session[], private log: StepRun[]) {
    this.now = options.now ?? Date.now
    this.sessions = sessions
    this.resumed = new Set(sessions)
  }

  static async open(options: AutomationsOptions): Promise<Automations> {
    const { automations, sessions, log } = await options.file.load()
    return new Automations(options, automations, [...sessions], log)
  }

  get state(): AutomationsState {
    return {
      list: this.automations.map((one) => this.view(one)),
      log: this.log,
      ...(this.progress && { run: this.progress }),
      open: this.sessions.filter(({ closing }) => !closing).map(({ game, title, automations, unseen, old }) => ({ id: game, title, automations, ...((unseen || old) && { asks: unseen ? ('unseen' as const) : ('old' as const) }) }))
    }
  }

  /** The switches of games and collections need this much. */
  get list(): readonly Pick<Automation, 'id' | 'all'>[] {
    return this.automations
  }

  /** Whether steps are running for a game that is about to open. */
  get starting(): boolean {
    return this.isStarting
  }

  /** Goes on with what an earlier run of the app has left. Call it before the counter starts, which says what has closed since. */
  async start(): Promise<void> {
    const outside = this.sessions.filter((one) => one.outside && !one.closing)
    for (const one of [...this.sessions]) {
      if (one.closing) this.end(one)
      else if (!one.unseen && !one.old && !one.outside && !this.options.following(one.game)) this.gone(one, one.at)
    }
    if (outside.length === 0) return
    const open = await this.options.openGames().catch(() => outside.map(({ game }) => game))
    for (const one of outside) if (!open.includes(one.game)) this.gone(one, one.at)
  }

  /** Looks again whether the files are there and the same. */
  async check(): Promise<Result> {
    const known = (): string => JSON.stringify([...this.problems, ...this.changeable])
    const before = known()
    for (const step of this.runSteps()) await this.look(step)
    if (known() !== before) this.options.onChange()
    return OK
  }

  /** Runs the steps before a game. Never rejects. */
  async before(game: PlayedGame, ids: readonly string[]): Promise<Before> {
    const wanted = this.automations.filter((one) => !one.off && ids.includes(one.id))
    if (this.closed || (wanted.length === 0 && !this.sessions.some((one) => one.game === game.id && !one.closing))) return { watch: false }
    if (this.isStarting) return { watch: false, stop: fail('Another game is about to start.') }
    this.isStarting = true
    try {
      return await this.inTurn(() => this.runBefore(game, wanted))
    } catch (error) {
      return { watch: this.sessions.some((one) => one.game === game.id), note: `An automation did not work. ${describeError(error)}` }
    } finally {
      this.isStarting = false
      this.changed()
    }
  }

  /** The game was opened. What should start together with it does so now. */
  opened(gameId: string): void {
    const attempt = this.attempts.get(gameId)
    if (!attempt) return
    this.attempts.delete(gameId)
    const timers = attempt.with.map(({ automation, step }) => setTimeout(() => {
      const job = this.newJob('play', attempt.game, 1)
      void this.runStep(job, automation, step, 'before', { quiet: true, delayed: true }).then(() => this.save())
    }, step.delay * 1000))
    if (timers.length > 0) this.soon.set(gameId, timers)
  }

  /** The game did not open after all, so the steps after it put back what the ones before it have changed. */
  cancel(gameId: string): void {
    const attempt = this.attempts.get(gameId)
    if (!attempt) return
    this.attempts.delete(gameId)
    this.undo(attempt.game, attempt.undo)
    const session = this.sessions.find((one) => one.game === gameId && !one.closing)
    if (session) {
      // They had nothing to put back.
      session.automations = session.automations.filter((id) => !attempt.added.includes(id))
      if (session.automations.length === 0) this.drop(session)
    }
    void this.save()
    this.changed()
  }

  /** `at`: when it was last seen open. */
  gameClosed(gameId: string, at: number): void {
    const session = this.sessions.find((one) => one.game === gameId && !one.closing && !one.unseen && !one.old)
    if (session) this.gone(session, at)
  }

  /** Nobody can say when this game closes. */
  gameUnseen(gameId: string): void {
    const session = this.sessions.find((one) => one.game === gameId && !one.closing)
    if (!session) return
    session.unseen = true
    void this.save()
    this.options.onChange()
  }

  /** Hears which games are open, whoever started them. Only while the window shows. */
  follow(running: readonly string[]): void {
    const before = this.running
    if (this.closed || running.join() === before.join()) return
    this.running = [...running]
    for (const id of running) {
      if (before.includes(id) || this.isStarting || this.sessions.some((one) => one.game === id)) continue
      const game = this.options.game(id)
      const due = game ? this.automations.filter((one) => one.outside && !one.off && one.after.length > 0) : []
      if (!game || due.length === 0) continue
      const wanted = this.options.wanted(id)
      const automations = due.filter((one) => wanted.includes(one.id)).map((one) => one.id)
      if (automations.length === 0) continue
      this.sessions.push({ ...this.newSession(game), automations, outside: true })
      void this.save()
    }
    for (const session of this.sessions) {
      if (!session.outside || session.closing || session.old || running.includes(session.game) || !before.includes(session.game)) continue
      setTimeout(() => void this.confirmClosed(session), REALLY_CLOSED_MS).unref()
    }
  }

  async pickFile(): Promise<PickedFileResult> {
    const path = await this.options.chooseFile()
    if (path === undefined) return { ok: true }
    const kind = kindOf(path)
    if (!kind) return fail(`The app cannot run this kind of file. Choose one that ends in ${Object.keys(FILE_KINDS).map((type) => `.${type}`).join(', ')}.`)
    if (!isStepFile(path)) return fail('Choose a file on a drive of this PC.')
    if (!(await stat(path).then((info) => info.isFile(), () => false))) return fail('This file is not there.')
    // A program with windows of its own would be open and nowhere to be seen.
    const hasWindows = kind === 'program' && (await subsystemOf(path)) === 2
    const host = await this.options.findHost(kind, path)
    const problem = host ? undefined : ('host' as const)
    const picked: PickedFile = {
      token: this.token({ file: path }), file: win32.basename(path), folder: win32.dirname(path), kind, window: hasWindows ? 'minimised' : 'hidden',
      then: hasWindows || kind === 'autohotkey' ? 'go' : 'wait', ...(problem && { problem }), ...((await this.canChange(path, host)) && { changeable: true })
    }
    return { ok: true, picked }
  }

  async pickFolder(): Promise<PickedFolderResult> {
    const path = await this.options.chooseFolder()
    if (path === undefined) return { ok: true }
    return isFolder(path) ? { ok: true, picked: { token: this.token({ folder: path }), path } } : fail('Choose a folder on a drive of this PC.')
  }

  async saveDraft(draft: AutomationDraft): Promise<Result> {
    const old = draft.id === undefined ? undefined : this.automations.find(({ id }) => id === draft.id)
    if (draft.id !== undefined && !old) return GONE
    if (!old && this.automations.length >= MOST_AUTOMATIONS) return fail(`You can have up to ${MOST_AUTOMATIONS} automations.`)
    if (this.automations.some((one) => one !== old && one.name.toLowerCase() === draft.name.toLowerCase())) return fail(`“${draft.name}” already exists. Choose another name.`)
    if (draft.before.length + draft.after.length === 0) return fail('Add at least one step.')
    const known = new Map([...(old?.before ?? []), ...(old?.after ?? [])].map((step) => [step.id, step]))
    try {
      const read = async (steps: StepDraft[]): Promise<SavedStep[]> => {
        const next: SavedStep[] = []
        for (const step of steps) next.push(await this.readDraft(step, known.get(step.id)))
        return next
      }
      const [before, after] = [await read(draft.before), await read(draft.after)]
      const next: SavedAutomation = {
        id: old?.id ?? newId(), name: draft.name, icon: draft.icon, before, after,
        ...(old?.all && { all: true }), ...(old?.off && { off: true }), ...(draft.outside && { outside: true })
      }
      this.automations = old ? this.automations.map((one) => (one === old ? next : one)) : [...this.automations, next]
      for (const step of [...before, ...after]) if (step.does === 'run') await this.look(step)
    } catch (error) {
      return fail(describeError(error))
    }
    return this.saved()
  }

  async change(change: AutomationsChange): Promise<Result> {
    if (change.do === 'clearLog') {
      this.log = []
      return this.saved()
    }
    if (change.do === 'export') return this.exportAll()
    if (change.do === 'import') return this.importAll()
    if (change.do === 'order') {
      const place = (id: string): number => { const at = change.ids.indexOf(id); return at < 0 ? change.ids.length : at }
      this.automations = [...this.automations].sort((a, b) => place(a.id) - place(b.id))
      return this.saved()
    }
    if ('game' in change) {
      const session = this.sessions.find((one) => one.game === change.game && !one.closing)
      if (!session) return fail('Nothing is left to run for this game.')
      if (change.do === 'runAfter') this.end(session)
      else this.drop(session)
      return this.saved()
    }
    const { id } = change as Extract<AutomationsChange, { id: string }>
    const automation = this.automations.find((one) => one.id === id)
    if (!automation) return GONE
    const replace = (patch: Partial<SavedAutomation>): Promise<Result> => {
      this.automations = this.automations.map((one) => (one === automation ? { ...automation, ...patch } : one))
      return this.saved()
    }
    switch (change.do) {
      case 'remove': {
        const open = this.sessions.find((one) => one.automations.includes(automation.id) && !one.unseen && !one.old)
        if (open) return fail(`Its steps still have to run after ${open.title}. Close the game first.`)
        for (const one of [...this.sessions]) {
          one.automations = one.automations.filter((other) => other !== automation.id)
          if (one.automations.length === 0) this.drop(one)
        }
        this.automations = this.automations.filter((one) => one !== automation)
        return this.saved()
      }
      case 'duplicate': {
        if (this.automations.length >= MOST_AUTOMATIONS) return fail(`You can have up to ${MOST_AUTOMATIONS} automations.`)
        const { all: _, ...rest } = automation
        const again = (steps: SavedStep[]): SavedStep[] => steps.map((step) => {
          const own = newId()
          const problem = this.problems.get(step.id)
          if (problem) this.problems.set(own, problem)
          if (this.changeable.has(step.id)) this.changeable.add(own)
          return { ...step, id: own }
        })
        const copy: SavedAutomation = { ...rest, id: newId(), name: freeName(automation.name, this.automations.map(({ name }) => name)), before: again(automation.before), after: again(automation.after) }
        this.automations = this.automations.flatMap((one) => (one === automation ? [one, copy] : [one]))
        return this.saved()
      }
      case 'on':
        if (change.on && [...automation.before, ...automation.after].some((step) => step.does === 'run' && !step.path)) return fail('Choose the file of each step first.')
        return replace({ off: change.on ? undefined : true })
      case 'all':
        return replace({ all: change.on ? true : undefined })
      case 'useChanged':
      case 'show': {
        const step = [...automation.before, ...automation.after].find((one) => one.id === change.step)
        if (step?.does !== 'run' || !step.path) return fail('This step has no file.')
        if (change.do === 'show') {
          this.options.showFile(step.path)
          return OK
        }
        try {
          const print = await fingerprint(step.path)
          this.problems.delete(step.id)
          const renew = (steps: SavedStep[]): SavedStep[] => steps.map((one) => (one === step ? { ...step, print } : one))
          return await replace({ before: renew(automation.before), after: renew(automation.after) })
        } catch {
          return fail('The file is not there any more. Edit the step to choose another one.')
        }
      }
    }
  }

  /** Runs one side without a game. Resolves when it is over. */
  async test(id: string, side: Side): Promise<Result> {
    const automation = this.automations.find((one) => one.id === id)
    if (!automation) return GONE
    if (this.job || this.isStarting) return fail('Other steps are running. Wait until they are done.')
    const open = this.sessions.find((one) => one.automations.includes(id) && !one.unseen && !one.old)
    if (open) return fail(`${open.title} is open with it. Try again after the game.`)
    const steps = automation[side]
    if (steps.length === 0) return fail(`Nothing runs ${side} a game here.`)
    return this.inTurn(async () => {
      const job = this.newJob('test', undefined, steps.length)
      const failed: StepRun[] = []
      for (const step of steps) {
        const run = await this.runStep(job, automation, step, side)
        if (didFail(run)) failed.push(run)
        if (this.closed || job.answer === 'cancel' || job.answer === 'start' || (didFail(run) && step.does === 'run' && step.onFail === 'stop')) break
        job.answer = undefined
      }
      if (side === 'after') this.tested = this.tested.filter((one) => one.automation !== id)
      this.finish()
      if (job.answer === 'cancel') return { ok: true, note: 'Stopped.' }
      return failed[0] ? fail(`${failed[0].step ?? 'A step'} did not work. ${sayWhy(failed[0])}`) : { ok: true, note: steps.length === 1 ? 'The step worked.' : `All ${steps.length} steps worked.` }
    })
  }

  answer(answer: RunAnswer): Result {
    if (this.job) {
      this.job.answer = answer
      this.job.tell()
    }
    return OK
  }

  /** What is due after a game stays saved, and runs at the next start. */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    for (const timers of this.soon.values()) timers.forEach(clearTimeout)
    if (this.job && this.job.purpose !== 'after') this.answer('cancel')
    let timer: NodeJS.Timeout | undefined
    await Promise.race([this.turn, new Promise<void>((resolve) => (timer = setTimeout(resolve, QUIT_MS)))])
    clearTimeout(timer)
    if (this.automations.length > 0 || this.log.length > 0) await this.save()
  }

  private async runBefore(game: PlayedGame, wanted: SavedAutomation[]): Promise<Before> {
    // Whatever was to run after the last time, it is about to be set up again.
    for (const one of this.sessions.filter((other) => other.game === game.id && !other.closing && (other.unseen || other.old || other.outside))) this.drop(one)
    // Two games can share one. It is set up already, and put back after the last of them. The same goes for a game that is started again before anyone noticed that it had closed.
    const held = new Set(this.sessions.filter((one) => !one.closing && !one.unseen && !one.old && !one.outside).flatMap((one) => one.automations))
    const fresh = wanted.filter((one) => !held.has(one.id))
    let session = this.sessions.find((one) => one.game === game.id && !one.closing)
    const added: string[] = []
    const due = (id: string): void => {
      if (!session) this.sessions.push((session = this.newSession(game)))
      if (session.automations.includes(id)) return
      session.automations.push(id)
      added.push(id)
    }
    const undo: string[] = []
    const first = fresh.map((automation) => ({ automation, steps: automation.before.filter((step): step is SavedRun => step.does === 'run' && step.then !== 'with') }))
    const job = this.newJob('play', game, first.reduce((sum, { steps }) => sum + steps.length, 0))
    let failed: StepRun | undefined
    const stop = (answer: Result): Before => {
      this.finish()
      this.undo(game, undo)
      return { watch: false, stop: answer }
    }
    round: for (const { automation, steps } of first) {
      for (const step of steps) {
        const run = await this.runStep(job, automation, step, 'before', {
          begin: async () => {
            if (automation.after.length === 0 || undo.includes(automation.id)) return
            // Saved before anything has changed, so that a crash does not leave it that way.
            undo.push(automation.id)
            due(automation.id)
            await this.save()
          }
        })
        if (this.closed || job.answer === 'cancel') return stop({ ok: true, note: `${game.title} was not started.` })
        if (job.answer === 'start') break round
        job.answer = undefined
        if (!didFail(run)) continue
        failed ??= run
        if (step.onFail === 'stop') return stop(fail(`${game.title} was not started, because a step of “${automation.name}” did not work. ${run.step}: ${sayWhy(run)}`))
      }
    }
    for (const one of wanted) if (one.after.length > 0) due(one.id)
    this.attempts.set(game.id, { game, undo, added, with: fresh.flatMap((automation) => automation.before.filter((step): step is SavedRun => step.does === 'run' && step.then === 'with').map((step) => ({ automation, step }))) })
    this.finish()
    await this.save()
    return { watch: (session?.automations.length ?? 0) > 0, ...(failed && { note: `A step of “${failed.automation}” did not work. ${failed.step}: ${sayWhy(failed)}` }) }
  }

  /** Runs what is due after a game. Each step is written down before it runs, so a crash never repeats one. */
  private async runAfter(session: Session): Promise<void> {
    if (this.closed || !this.sessions.includes(session)) return
    const todo: { automation: SavedAutomation; steps: SavedStep[] }[] = []
    // What was set up last is put back first.
    for (const automation of [...this.automations].reverse().filter(({ id }) => session.automations.includes(id))) {
      const other = this.sessions.find((one) => one !== session && one.automations.includes(automation.id) && !one.unseen && !one.old)
      if (other) {
        other.programs.push(...session.programs.filter((one) => one.automation === automation.id))
        session.automations = session.automations.filter((id) => id !== automation.id)
      } else if (!automation.off) todo.push({ automation, steps: automation.after.filter(({ id }) => !session.begun.includes(id)) })
    }
    const game = { id: session.game, title: session.title, store: this.options.game(session.game)?.store ?? 'other', ...(session.folder && { installPath: session.folder }) } satisfies PlayedGame
    const job = this.newJob('after', game, todo.reduce((sum, { steps }) => sum + steps.length, 0))
    if (this.resumed.has(session)) job.afterRestart = true
    round: for (const { automation, steps } of todo) {
      for (const step of steps) {
        const run = await this.runStep(job, automation, step, 'after', {
          session,
          begin: async () => {
            session.begun.push(step.id)
            await this.save()
          }
        })
        // The next start goes on with the rest.
        if (this.closed) return
        if (job.answer === 'cancel' || job.answer === 'start') break round
        job.answer = undefined
        if (didFail(run) && step.does === 'run' && step.onFail === 'stop') break
      }
    }
    this.drop(session)
    this.finish()
    await this.save()
  }

  /** One step with its delay, its time limit and the user's answers. Never rejects. */
  private async runStep(job: Job, automation: SavedAutomation, step: SavedStep, side: Side, { session, begin, quiet, delayed }: { session?: Session; begin?(): Promise<void>; quiet?: true; delayed?: true } = {}): Promise<StepRun> {
    const from = this.now()
    const name = step.does === 'run' ? fileName(step) : undefined
    const admin = step.does === 'run' && step.admin
    const show = (more: Partial<Pick<Progress, 'since' | 'until' | 'waiting' | 'asking'>>): void => {
      if (quiet) return
      this.progress = { purpose: job.purpose, ...(job.game && { game: job.game.title }), side, automation: automation.name, icon: automation.icon, ...(name && { step: name }), number: job.number, of: job.of, since: from, ...more }
      this.options.onChange()
    }
    if (!quiet) {
      job.number++
      this.job = job
      this.renew(job)
    }
    const ended = (result: StepResult, more: Partial<StepRun> = {}): StepRun => {
      const run: StepRun = {
        id: newId(), at: from, ms: Math.max(0, this.now() - from), automation: automation.name, ...(name && { step: name }), side, ...(job.game && { game: job.game.title }), result, ...more,
        ...(job.afterRestart && { afterRestart: true }), ...(admin && { admin })
      }
      this.log = [run, ...this.log].slice(0, MOST_LOG)
      return run
    }
    const answered = (): StepResult => (job.answer === 'cancel' ? 'cancelled' : 'skipped')
    try {
      if (step.delay > 0 && !delayed) {
        show({ waiting: true, until: from + step.delay * 1000 })
        if (await this.outOfTime(job, step.delay * 1000) === 'answered') return ended(answered())
      }
      if (this.closed) return ended('cancelled')
      if (step.does === 'close') {
        show({})
        await begin?.()
        const programs = (session?.programs ?? this.tested).filter((one) => one.automation === automation.id)
        return ended(...(await this.closePrograms(programs, job)))
      }
      const limit = (): Pick<Progress, 'until'> => (step.then === 'wait' ? { until: this.now() + step.limit * 1000 } : {})
      show(admin ? { asking: true } : limit())
      const command = await this.prepare(step, job.game)
      if (typeof command === 'string') return ended('left', { why: command })
      await begin?.()
      const program = await this.options.starter.start(command, step.window, step.then === 'wait')
      // The time that the user took for the question of Windows does not count.
      if (admin) show({ since: this.now(), ...limit() })
      this.remember(automation, step, job, side, program)
      if (step.then !== 'wait') {
        program.letGo()
        return ended('started')
      }
      return ended(...(await this.waitFor(program, step.limit * 1000, job, answered, admin === true)))
    } catch (error) {
      return ended('failed', { why: describeError(error) })
    }
  }

  private async waitFor(program: Running, limit: number, job: Job, answered: () => StepResult, admin: boolean): Promise<[StepResult, Partial<StepRun>]> {
    const over = program.ended.then((code) => ({ code }))
    const first = await Promise.race([over, this.outOfTime(job, limit)])
    if (typeof first === 'object') {
      const { code } = first
      if (admin && program.pid === 0) return ['started', { why: 'Windows does not say when it ends, so the app did not wait.' }]
      const output = program.output()
      return [code === undefined || code === 0 ? 'done' : 'failed', { ...(code !== undefined && { code }), ...(output && { output }) }]
    }
    await program.end()
    const gone = await Promise.race([over, wait(END_MS)])
    if (!gone) program.letGo()
    const output = program.output()
    return [first === 'answered' ? answered() : 'late', { ...(output && { output }), ...(!gone && { why: admin ? 'It is still open, because it runs as administrator and Windows did not let the app end it. Close it yourself.' : 'It is still open, because Windows did not let the app end it.' }) }]
  }

  /** `answered`: the user, or closing the app, was faster. */
  private async outOfTime(job: Job, ms: number): Promise<'answered' | 'over'> {
    let timer: NodeJS.Timeout | undefined
    const over = new Promise<'over'>((resolve) => (timer = setTimeout(() => resolve('over'), ms)))
    const first = await Promise.race([over, job.answered.then(() => 'answered' as const)])
    clearTimeout(timer)
    return first
  }

  /** The command, or why there is none. */
  private async prepare(step: SavedRun, game: PlayedGame | undefined): Promise<Command | string> {
    const problem = await this.look(step)
    if (problem) return PROBLEMS[problem]
    const path = step.path!
    const kind = kindOf(path)!
    const host = await this.options.findHost(kind, path)
    if (!host) return PROBLEMS.host
    // In a .bat file, these could end the text that they are in.
    const clean = (text: string): string => (kind === 'batch' ? text.replace(/["%!&|<>^\x00-\x1f]+/g, ' ').replace(/ {2,}/g, ' ').trim() : text.replace(/[\x00-\x1f]+/g, ' '))
    const args = fillPlaceholders(step.args, { '%TITLE%': clean(game?.title ?? 'Test'), '%FOLDER%': game?.installPath ?? (game ? '' : win32.dirname(path)), '%STORE%': game?.store ?? 'other' })
    const folder = step.workFolder ?? win32.dirname(path)
    if (!(await stat(folder).then((info) => info.isDirectory(), () => false))) return 'The folder that it works in is not there.'
    return { ...buildCommand(kind, path, host, args, folder, step.window), ...(step.admin && { asAdmin: { file: path, hash: step.print!.hash } }) }
  }

  /** Learns what is wrong with the file of a step, if anything. */
  private async look(step: SavedRun): Promise<FileProblem | undefined> {
    const problem = await this.problemOf(step)
    if (problem) this.problems.set(step.id, problem)
    else this.problems.delete(step.id)
    if (step.path && problem !== 'gone' && (await this.canChange(step.path, await this.options.findHost(kindOf(step.path)!, step.path)))) this.changeable.add(step.id)
    else this.changeable.delete(step.id)
    return problem
  }

  /** Whoever can change the program that runs a script decides what it does too. */
  private async canChange(path: string, host: string | undefined): Promise<boolean> {
    return (await isChangeable(path)) || (host !== undefined && host !== path && (await isChangeable(host)))
  }

  private async problemOf({ path, print, mayChange }: SavedRun): Promise<FileProblem | undefined> {
    if (!path || !print) return 'none'
    const now = await compare(path, print)
    if (now === 'gone') return now
    if (now === 'changed' && !mayChange) return now
    return (await this.options.findHost(kindOf(path)!, path)) ? undefined : 'host'
  }

  /** What a step before a game leaves open, a later one can close. A script can have started something and ended. */
  private remember(automation: SavedAutomation, step: SavedRun, job: Job, side: Side, { pid }: Running): void {
    if (side !== 'before' || pid === 0 || !automation.after.some(({ does }) => does === 'close')) return
    const one: LeftOpen = { automation: automation.id, pid, at: this.now(), ...(step.admin && { admin: fileName(step) }) }
    if (job.purpose === 'test') this.tested.push(one)
    else this.sessions.find((session) => session.game === job.game?.id && !session.closing)?.programs.push(one)
  }

  private async closePrograms(programs: LeftOpen[], job: Job): Promise<[StepResult, Partial<StepRun>]> {
    if (programs.length === 0) return ['done', { why: 'Nothing was left open.' }]
    const games = this.options.gameFolders().map((folder) => `${win32.normalize(folder).toLowerCase().replace(/\\+$/, '')}\\`)
    // A launcher that a step has opened can have opened a game. Those are none of our business.
    const mine = (path: string): boolean => path !== '' && !NEVER_CLOSED.test(path) && !games.some((folder) => path.toLowerCase().startsWith(folder))
    /** Windows can keep the file of a program with more rights to itself. The app does not touch one that it does not know, but says that it is open. */
    let hidden: { pid: number; path: string }[] = []
    const open = async (): Promise<{ pid: number; path: string }[]> => {
      const all = (await this.options.findOpen(programs)).filter(({ pid }) => pid !== process.pid)
      hidden = all.filter(({ path }) => path === '')
      return all.filter(({ path }) => mine(path))
    }
    const admins = new Map(programs.flatMap(({ pid, admin }) => (admin ? [[pid, admin] as const] : [])))
    const names = (list: { pid: number; path: string }[]): string => [...new Set(list.map(({ pid, path }) => admins.get(pid) ?? (win32.basename(path) || 'A program')))].join(', ')
    const stillOpen = (list: { pid: number; path: string }[]): [StepResult, Partial<StepRun>] => {
      const known = list.some(({ pid }) => admins.has(pid))
      return ['failed', { why: `${names(list).slice(0, 380)} is still open. ${known ? 'It runs as administrator, so Windows did not let the app close it. Close it yourself.' : 'It may run as administrator.'}` }]
    }
    const found = await open()
    if (found.length === 0) return hidden.length > 0 ? stillOpen(hidden) : ['done', { why: 'It was closed already.' }]
    const why = `Closed ${names(found)}.`.slice(0, 500)
    // One without a window has nothing to ask.
    const asked = await this.options.send('ask', found.map(({ pid }) => pid))
    let left = found
    for (let waited = 0; asked > 0 && waited < POLITE_MS && left.length > 0; waited += LOOK_EVERY_MS) {
      if ((await this.outOfTime(job, LOOK_EVERY_MS)) === 'answered') return [job.answer === 'cancel' ? 'cancelled' : 'skipped', {}]
      left = await open()
    }
    if (left.length > 0) {
      await this.options.send('end', left.map(({ pid }) => pid))
      await wait(LOOK_EVERY_MS)
      left = await open()
    }
    left = [...left, ...hidden]
    return left.length === 0 ? ['done', { why }] : stillOpen(left)
  }

  private undo(game: PlayedGame, ids: string[]): void {
    if (ids.length === 0) return
    const session = this.sessions.find((one) => one.game === game.id && !one.closing)
    const back: Session = { ...this.newSession(game), automations: ids, programs: session?.programs.filter(({ automation }) => ids.includes(automation)) ?? [] }
    if (session) {
      session.automations = session.automations.filter((id) => !ids.includes(id))
      session.programs = session.programs.filter(({ automation }) => !ids.includes(automation))
      if (session.automations.length === 0) this.drop(session)
    }
    this.sessions.push(back)
    this.end(back)
  }

  private gone(session: Session, at: number): void {
    if (this.resumed.has(session) && this.now() - at > TOO_OLD_MS) {
      session.old = true
      void this.save()
      this.options.onChange()
    } else this.end(session)
  }

  private end(session: Session): void {
    session.closing = true
    delete session.unseen
    delete session.old
    for (const timer of this.soon.get(session.game) ?? []) clearTimeout(timer)
    this.soon.delete(session.game)
    void this.inTurn(() => this.runAfter(session)).catch(() => this.finish())
  }

  private async confirmClosed(session: Session): Promise<void> {
    if (this.closed || session.closing || !this.sessions.includes(session)) return
    const open = await this.options.openGames().catch(() => [session.game])
    if (!open.includes(session.game) && !session.closing && this.sessions.includes(session)) this.gone(session, this.now())
  }

  private drop(session: Session): void {
    const at = this.sessions.indexOf(session)
    if (at >= 0) this.sessions.splice(at, 1)
  }

  private newSession({ id, title, installPath }: PlayedGame): Session {
    return { game: id, title, ...(isFolder(installPath) && { folder: installPath }), at: this.now(), automations: [], programs: [], begun: [] }
  }

  private newJob(purpose: Job['purpose'], game: PlayedGame | undefined, of: number): Job {
    const job: Job = { purpose, ...(game && { game }), answered: Promise.resolve(), tell: () => undefined, number: 0, of }
    this.renew(job)
    return job
  }

  /** Each step waits for an answer of its own. */
  private renew(job: Job): void {
    job.answered = new Promise((resolve) => (job.tell = resolve))
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work)
    this.turn = next.catch(() => undefined)
    return next
  }

  private finish(): void {
    this.job = undefined
    this.progress = undefined
    this.options.onChange()
  }

  private runSteps(): SavedRun[] {
    return this.automations.flatMap(({ before, after }) => [...before, ...after]).filter((step): step is SavedRun => step.does === 'run')
  }

  private async readDraft(step: StepDraft, known: SavedStep | undefined): Promise<SavedStep> {
    if (step.does === 'close') return { id: step.id, does: 'close', delay: step.delay }
    const { file, workFolder, mayChange, admin, ...choices } = step
    const old = known?.does === 'run' ? known : undefined
    const chosen = file === undefined ? undefined : this.picked.get(file)
    const folder = typeof workFolder === 'string' ? this.picked.get(workFolder) : undefined
    if ((file !== undefined && !(chosen && 'file' in chosen)) || (typeof workFolder === 'string' && !(folder && 'folder' in folder))) throw new Error('Choose the file or folder again.')
    if (!chosen && !old) throw new Error('Choose a file for each step.')
    const path = chosen && 'file' in chosen ? chosen.file : old?.path
    if (path && kindOf(path) === 'batch') batchLine(path, choices.args)
    const print = chosen ? await fingerprint(path!) : old?.print
    const place = folder && 'folder' in folder ? folder.folder : workFolder === undefined ? old?.workFolder : undefined
    return { ...choices, ...(path && print ? { path, print } : { name: old?.name }), ...(place && { workFolder: place }), ...(mayChange && { mayChange: true }), ...(admin && { admin: true }) }
  }

  private token(what: { file: string } | { folder: string }): string {
    const token = newId()
    this.picked.set(token, what)
    for (const old of this.picked.keys()) if (this.picked.size > MOST_PICKED) this.picked.delete(old)
    return token
  }

  private async exportAll(): Promise<Result> {
    if (this.automations.length === 0) return fail('There is nothing to export yet.')
    const path = await this.options.chooseExport()
    if (path === undefined) return OK
    try {
      await writeFile(path, exportAutomations(this.automations))
      return { ok: true, note: 'Saved. The file holds the names, arguments and choices, but not your files.' }
    } catch (error) {
      return fail(`The file could not be written. ${describeError(error)}`)
    }
  }

  private async importAll(): Promise<Result> {
    const path = await this.options.chooseImport()
    if (path === undefined) return OK
    const text = await stat(path).then((info) => (info.size <= MOST_IMPORT ? readFile(path, 'utf8') : undefined)).catch(() => undefined)
    const found = text === undefined ? undefined : importAutomations(text)
    if (!found || found.length === 0) return fail('This file holds no automations from Game Library.')
    if (this.automations.length + found.length > MOST_AUTOMATIONS) return fail(`You can have up to ${MOST_AUTOMATIONS} automations.`)
    if (!(await this.options.confirm(found.length === 1 ? 'Import 1 automation?' : `Import ${found.length} automations?`, `They arrive turned off, without their files, and none runs as administrator. You choose each file yourself. Look at the arguments too:\n\n${summary(found)}`))) return OK
    for (const one of found) {
      this.automations = [...this.automations, { ...one, name: freeName(one.name, this.automations.map(({ name }) => name)) }]
      for (const step of [...one.before, ...one.after]) if (step.does === 'run') this.problems.set(step.id, 'none')
    }
    const saved = await this.saved()
    return saved.ok ? { ok: true, note: 'Imported, and turned off. Edit each one to choose its files.' } : saved
  }

  private view({ before, after, ...automation }: SavedAutomation): Automation {
    const step = (one: SavedStep): Step => {
      if (one.does === 'close') return one
      const { path, print: _, name: __, ...rest } = one
      const problem = this.problems.get(one.id)
      return { ...rest, file: fileName(one), folder: path ? win32.dirname(path) : '', kind: kindOf(path ?? one.name ?? '') ?? 'program', ...(problem && { problem }), ...(this.changeable.has(one.id) && { changeable: true }) }
    }
    return { ...automation, before: before.map(step), after: after.map(step) }
  }

  private changed(): void {
    if (!this.closed) this.options.onChange()
  }

  private async saved(): Promise<Result> {
    const write = this.options.file.save(this.record())
    this.options.onChange()
    try {
      await write
      return OK
    } catch (error) {
      return fail(`Could not save this change. ${describeError(error)}`)
    }
  }

  /** A failure only means that a crash could leave a step out. */
  private save(): Promise<void> {
    return this.options.file.save(this.record()).catch(() => undefined)
  }

  private record(): SavedAutomations {
    return { automations: this.automations, sessions: this.sessions, log: this.log }
  }
}

const wait = (ms: number): Promise<undefined> => new Promise((resolve) => setTimeout(() => resolve(undefined), ms))

const PROBLEMS: Record<FileProblem, string> = {
  none: 'It has no file yet.',
  gone: 'The file is not there any more.',
  changed: 'The file is not the one that you chose. Look at it, and then choose it again.',
  host: 'The program that runs such files is not on this PC.'
}

