import { existsSync } from 'node:fs'
import { appendFile, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { AutomationDraft, StepDraft } from '../../shared/automations'
import { sendClose } from '../close-game'
import { makeFiles } from '../providers/testing'
import { realSystem } from '../providers/system'
import { Automations, type AutomationsOptions, type PlayedGame } from './automations'
import { createHosts } from './command'
import { isChangeable } from './fingerprint'
import { EMPTY, parseAutomations, type SavedAutomations } from './record'
import { createFinder, createStarter, type Command, type Running } from './start'

/** Runs real batch files in temporary folders. Each writes its name into log.txt. */

const HELPER = join(process.cwd(), 'out/native/overlay-helper.exe')
const HOUR = 3_600_000
const say = '@echo off\r\n>>"%~dp0log.txt" echo %~n0\r\n'
const FILES = {
  'one.bat': say, 'two.bat': say, 'three.bat': say, 'four.bat': say,
  'bad.bat': `${say}echo it broke\r\nexit /b 3\r\n`,
  'slow.bat': `${say}ping -n 30 127.0.0.1 >nul\r\n>>"%~dp0log.txt" echo slow is done\r\n`,
  'short.bat': `ping -n 2 127.0.0.1 >nul\r\n${say}`,
  'args.bat': '@echo off\r\n>>"%~dp0log.txt" echo [%~1] [%~2] [%~3]\r\n'
}
const GAME: PlayedGame = { id: 'steam:1', title: 'Harbour Lights', store: 'steam', installPath: 'D:\\Games\\Harbour' }
const OTHER: PlayedGame = { id: 'gog:2', title: 'Second', store: 'gog' }

class World {
  saved: SavedAutomations = EMPTY
  chosen?: string
  closing: string[] = []
  openNow: string[] = []
  following: string[] = []
  clock = 0
  changes = 0
  confirmed = true
  folders: string[] = []
  wants: string[] = []
  n = 0
  constructor(readonly folder: string) {}

  open(more: Partial<AutomationsOptions> = {}): Promise<Automations> {
    return Automations.open({
      file: { load: async () => parseAutomations(JSON.parse(JSON.stringify(this.saved)))!, save: async (saved) => void (this.saved = JSON.parse(JSON.stringify(saved)) as SavedAutomations) },
      starter: createStarter(realSystem.run, HELPER), findOpen: createFinder(HELPER), findHost: createHosts(realSystem.run, ''), send: sendClose(join(process.cwd(), 'out/native')),
      gameFolders: () => this.folders, wanted: () => this.wants, game: (id) => [GAME, OTHER].find((game) => game.id === id), following: (id) => this.following.includes(id), openGames: async () => this.openNow,
      chooseFile: async () => this.chosen, chooseFolder: async () => this.chosen, chooseExport: async () => this.chosen, chooseImport: async () => this.chosen, confirm: async () => this.confirmed,
      showFile: () => undefined, onChange: () => this.changes++, now: () => Date.now() + this.clock, ...more
    })
  }

  async step(on: Automations, file: string, more: Partial<Extract<StepDraft, { does: 'run' }>> = {}): Promise<StepDraft> {
    this.chosen = join(this.folder, file)
    const picked = await on.pickFile()
    if (!picked.ok || !picked.picked) throw new Error('not picked')
    return { id: String(++this.n).padStart(12, '0'), does: 'run', file: picked.picked.token, args: [], window: 'hidden', then: 'wait', limit: 60, delay: 0, onFail: 'go', mayChange: false, admin: false, ...more }
  }

  /** The files before and after a game, or whole steps. Gives its id. */
  async add(on: Automations, name: string, before: (string | StepDraft)[], after: (string | StepDraft)[], more: Partial<AutomationDraft> = {}): Promise<string> {
    const steps = async (all: (string | StepDraft)[]): Promise<StepDraft[]> => {
      const next: StepDraft[] = []
      for (const one of all) next.push(typeof one === 'string' ? await this.step(on, one) : one)
      return next
    }
    const answer = await on.saveDraft({ name, icon: 'automatic', before: await steps(before), after: await steps(after), outside: false, ...more })
    if (!answer.ok) throw new Error(answer.error)
    return on.state.list.at(-1)!.id
  }

  async log(): Promise<string[]> {
    return (await readFile(join(this.folder, 'log.txt'), 'utf8').catch(() => '')).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  }
}

async function setUp(more?: Partial<AutomationsOptions>): Promise<{ world: World; on: Automations }> {
  const world = new World(await makeFiles(FILES))
  const on = await world.open(more)
  onTestFinished(() => on.close())
  return { world, on }
}

/** Until nothing runs and nothing is due for this game. */
const settled = (on: Automations): Promise<unknown> => expect.poll(() => on.state.run === undefined && (on as unknown as { sessions: { closing?: true }[] }).sessions.every(({ closing }) => !closing), { timeout: 15_000, interval: 20 }).toBe(true)
const results = (on: Automations): string[] => [...on.state.log].reverse().map(({ step, result }) => `${step ?? 'close'} ${result}`)
const reach = (on: Automations, step: string): Promise<unknown> => expect.poll(() => on.state.run?.step, { timeout: 5000, interval: 10 }).toBe(step)

describe('a game', () => {
  it('waits for the steps before it, in order, and gets the steps after it once, the last set up first', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['short.bat', 'one.bat'], ['two.bat'])
    const b = await world.add(on, 'B', ['three.bat'], ['four.bat', 'one.bat'])
    expect(await on.before(GAME, [b, a])).toEqual({ watch: true })
    expect(await world.log()).toEqual(['short', 'one', 'three'])
    on.opened(GAME.id)
    expect(on.state.open).toEqual([{ id: GAME.id, title: GAME.title, automations: [a, b] }])
    on.gameClosed(GAME.id, Date.now())
    on.gameClosed(GAME.id, Date.now())
    await settled(on)
    on.gameClosed(GAME.id, Date.now())
    await settled(on)
    expect((await world.log()).slice(3)).toEqual(['four', 'one', 'two'])
    expect(on.state.open).toEqual([])
    expect(on.state.log[0]).toMatchObject({ automation: 'A', step: 'two.bat', side: 'after', game: GAME.title, result: 'done', code: 0 })
  }, 20_000)

  it('is left alone without automations, or with one that is off', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    expect(await on.before(GAME, [])).toEqual({ watch: false })
    await on.change({ do: 'on', id: a, on: false })
    expect(await on.before(GAME, [a])).toEqual({ watch: false })
    expect(await world.log()).toEqual([])
  })

  it('does not wait for a step that goes on at once, or that starts with it', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', [await world.step(on, 'short.bat', { then: 'go' }), await world.step(on, 'three.bat', { then: 'with' }), 'one.bat'], [])
    // Nothing is due after the game, so nobody has to watch it.
    expect(await on.before(GAME, [a])).toEqual({ watch: false })
    expect(await world.log()).toEqual(['one'])
    on.opened(GAME.id)
    await expect.poll(() => world.log(), { timeout: 8000 }).toEqual(expect.arrayContaining(['one', 'three', 'short']))
    await expect.poll(() => results(on)).toEqual(['short.bat started', 'one.bat done', 'three.bat started'])
  }, 20_000)

  it('starts anyway after a step that did not work, unless that is not wanted', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'Go', ['bad.bat', 'one.bat'], ['two.bat'])
    const b = await world.add(on, 'Stop', ['three.bat', await world.step(on, 'bad.bat', { onFail: 'stop' }), 'one.bat'], ['four.bat'])
    expect(await on.before(GAME, [a])).toEqual({ watch: true, note: 'A step of “Go” did not work. bad.bat: It ended with code 3.' })
    expect(on.state.log.find(({ step }) => step === 'bad.bat')).toMatchObject({ result: 'failed', code: 3, output: 'it broke' })
    on.opened(GAME.id)
    on.gameClosed(GAME.id, Date.now())
    await settled(on)
    await rm(join(world.folder, 'log.txt'))

    expect(await on.before(OTHER, [b])).toEqual({ watch: false, stop: { ok: false, error: 'Second was not started, because a step of “Stop” did not work. bad.bat: It ended with code 3.' } })
    await settled(on)
    // What was set up is put back.
    expect(await world.log()).toEqual(['three', 'bad', 'four'])
    expect(on.state.open).toEqual([])
  }, 20_000)

  it('leaves out the rest after it when a step says so', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', [], [await world.step(on, 'bad.bat', { onFail: 'stop' }), 'one.bat'])
    const b = await world.add(on, 'B', [], ['bad.bat', 'two.bat'])
    await on.before(GAME, [a, b])
    on.gameClosed(GAME.id, Date.now())
    await settled(on)
    expect(await world.log()).toEqual(['bad', 'two', 'bad'])
  }, 20_000)

  it('does not wait longer than the time limit, and nothing of the step goes on', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['slow.bat', 'one.bat'], [])
    ;(on as unknown as { automations: { before: { limit: number }[] }[] }).automations[0]!.before[0]!.limit = 1
    const from = Date.now()
    expect(await on.before(GAME, [a])).toEqual({ watch: false, note: 'A step of “A” did not work. slow.bat: It took longer than its time limit.' })
    expect(Date.now() - from).toBeLessThan(5000)
    expect(results(on)).toEqual(['slow.bat late', 'one.bat done'])
    expect(await world.log()).toEqual(['slow', 'one'])
  }, 20_000)

  it('waits for the delay of a step', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', [await world.step(on, 'one.bat', { delay: 1 })], [])
    const before = on.before(GAME, [a])
    await reach(on, 'one.bat')
    expect(on.state.run).toMatchObject({ waiting: true, purpose: 'play', game: GAME.title, number: 1, of: 1 })
    await before
    expect(on.state.log[0]!.ms).toBeGreaterThanOrEqual(950)
  })
})

describe('the user', () => {
  it('can skip a step, and start the game at once', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['slow.bat', 'one.bat', await world.step(on, 'slow.bat'), 'two.bat'], ['three.bat'])
    const before = on.before(GAME, [a])
    await reach(on, 'slow.bat')
    on.answer('skip')
    await expect.poll(() => on.state.run?.number, { timeout: 8000, interval: 10 }).toBe(3)
    on.answer('start')
    expect(await before).toEqual({ watch: true })
    expect(results(on)).toEqual(['slow.bat skipped', 'one.bat done', 'slow.bat skipped'])
    expect(on.state.run).toBeUndefined()
  }, 20_000)

  it('can cancel the start, which puts back what was set up, and nothing else', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    const b = await world.add(on, 'B', ['slow.bat'], ['three.bat'])
    const c = await world.add(on, 'C', ['one.bat'], ['four.bat'])
    const d = await world.add(on, 'D', [], ['four.bat'])
    const before = on.before(GAME, [a, b, c, d])
    await reach(on, 'slow.bat')
    expect(await on.before(OTHER, [a])).toEqual({ watch: false, stop: { ok: false, error: 'Another game is about to start.' } })
    expect(on.starting).toBe(true)
    on.answer('cancel')
    expect(await before).toEqual({ watch: false, stop: { ok: true, note: 'Harbour Lights was not started.' } })
    expect(on.starting).toBe(false)
    await settled(on)
    expect((await world.log()).filter((line) => line !== 'slow')).toEqual(['one', 'three', 'two'])
    expect(on.state.open).toEqual([])
  }, 20_000)

  it('gets everything put back when the game does not open', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    const b = await world.add(on, 'B', [], ['three.bat'])
    await on.before(GAME, [a, b])
    on.cancel(GAME.id)
    on.cancel(GAME.id)
    await settled(on)
    expect(await world.log()).toEqual(['one', 'two'])
    expect(on.state.open).toEqual([])
    expect(world.saved.sessions).toEqual([])
  })

  it('can stop the steps after a game', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', [], ['slow.bat', 'one.bat'])
    await on.before(GAME, [a])
    on.gameClosed(GAME.id, Date.now())
    await reach(on, 'slow.bat')
    expect(on.state.run?.purpose).toBe('after')
    on.answer('cancel')
    await settled(on)
    expect(await world.log()).toEqual(['slow'])
    expect(on.state.open).toEqual([])
  }, 20_000)

  it('can run a side without a game', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat', 'bad.bat'], ['two.bat'])
    expect(await on.test(a, 'before')).toEqual({ ok: false, error: 'bad.bat did not work. It ended with code 3.' })
    expect(await on.test(a, 'after')).toEqual({ ok: true, note: 'The step worked.' })
    expect(on.state.log[0]!.game).toBeUndefined()
    const slow = await world.add(on, 'Slow', ['slow.bat'], [])
    const test = on.test(slow, 'before')
    await reach(on, 'slow.bat')
    expect((await on.test(a, 'after')).ok).toBe(false)
    on.answer('cancel')
    expect(await test).toEqual({ ok: true, note: 'Stopped.' })
    await on.before(GAME, [a])
    expect(await on.test(a, 'after')).toEqual({ ok: false, error: 'Harbour Lights is open with it. Try again after the game.' })
  }, 20_000)
})

describe('two games', () => {
  it('share an automation: set up for the first, put back after the last', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    const b = await world.add(on, 'B', ['three.bat'], ['four.bat'])
    await on.before(GAME, [a])
    expect(await on.before(OTHER, [a, b])).toEqual({ watch: true })
    expect(await world.log()).toEqual(['one', 'three'])
    on.gameClosed(GAME.id, Date.now())
    await settled(on)
    expect(await world.log()).toEqual(['one', 'three'])
    on.gameClosed(OTHER.id, Date.now())
    await settled(on)
    expect(await world.log()).toEqual(['one', 'three', 'four', 'two'])
  }, 20_000)

  it('that close together put it back once', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    await on.before(GAME, [a])
    await on.before(OTHER, [a])
    on.gameClosed(GAME.id, Date.now())
    on.gameClosed(OTHER.id, Date.now())
    await settled(on)
    expect(await world.log()).toEqual(['one', 'two'])
  }, 20_000)

  it('a game that is started again before its end was noticed is not set up twice', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    await on.before(GAME, [a])
    on.opened(GAME.id)
    expect(await on.before(GAME, [a])).toEqual({ watch: true })
    // This time it does not open, but the first one may still be there.
    on.cancel(GAME.id)
    expect(on.state.open).toHaveLength(1)
    on.gameClosed(GAME.id, Date.now())
    await settled(on)
    expect(await world.log()).toEqual(['one', 'two'])
  }, 20_000)

  it('a new start waits until the steps after the last game are done', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['short.bat'])
    await on.before(GAME, [a])
    on.gameClosed(GAME.id, Date.now())
    await on.before(GAME, [a])
    expect(await world.log()).toEqual(['one', 'short', 'one'])
  }, 20_000)
})

describe('a crash or a restart', () => {
  it('while the game is open: goes on once it has closed, and says so', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    await on.before(GAME, [a])
    world.following = [GAME.id]
    const next = await world.open()
    await next.start()
    expect(next.state.open).toHaveLength(1)
    next.gameClosed(GAME.id, Date.now())
    await settled(next)
    expect(await world.log()).toEqual(['one', 'two'])
    expect(next.state.log[0]).toMatchObject({ step: 'two.bat', afterRestart: true })
    const last = await world.open()
    await last.start()
    await settled(last)
    expect(await world.log()).toEqual(['one', 'two'])
  }, 20_000)

  it('while the steps before it ran: puts back what was begun', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat', 'slow.bat'], ['two.bat'])
    void on.before(GAME, [a])
    await reach(on, 'slow.bat')
    const crashed = JSON.parse(JSON.stringify(world.saved)) as SavedAutomations
    on.answer('cancel')
    await settled(on)
    await rm(join(world.folder, 'log.txt'))
    world.saved = crashed
    const next = await world.open()
    await next.start()
    await settled(next)
    expect(await world.log()).toEqual(['two'])
  }, 20_000)

  it('while the steps after it ran: does the rest, and repeats none', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', [], ['one.bat', 'slow.bat', 'two.bat'])
    await on.before(GAME, [a])
    on.gameClosed(GAME.id, Date.now())
    await reach(on, 'slow.bat')
    await expect.poll(() => world.saved.sessions[0]?.begun.length).toBe(2)
    const crashed = JSON.parse(JSON.stringify(world.saved)) as SavedAutomations
    on.answer('cancel')
    await settled(on)
    await rm(join(world.folder, 'log.txt'))
    world.saved = crashed
    world.following = [GAME.id]
    const next = await world.open()
    await next.start()
    await settled(next)
    expect(await world.log()).toEqual(['two'])
  }, 20_000)

  it('asks when the game closed long ago', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    await on.before(GAME, [a])
    world.clock = 13 * HOUR
    const next = await world.open()
    await next.start()
    expect(next.state.open).toMatchObject([{ id: GAME.id, asks: 'old' }])
    expect(await world.log()).toEqual(['one'])
    const again = await world.open()
    await again.start()
    expect(again.state.open).toMatchObject([{ asks: 'old' }])
    await again.change({ do: 'runAfter', game: GAME.id })
    await settled(again)
    expect(await world.log()).toEqual(['one', 'two'])
    expect((await again.change({ do: 'runAfter', game: GAME.id })).ok).toBe(false)
  }, 20_000)

  it('by quitting: a game that was about to start does not, and what was begun is put back next time', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat', 'slow.bat'], ['two.bat'])
    const before = on.before(GAME, [a])
    await reach(on, 'slow.bat')
    await on.close()
    expect((await before).stop).toBeDefined()
    expect(await world.log()).toEqual(['one', 'slow'])
    const next = await world.open()
    await next.start()
    await settled(next)
    expect(await world.log()).toEqual(['one', 'slow', 'two'])
  }, 20_000)

  it('by quitting during a step after a game: that one finishes, and the rest comes next time', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', [], ['short.bat', 'two.bat'])
    await on.before(GAME, [a])
    on.gameClosed(GAME.id, Date.now())
    await reach(on, 'short.bat')
    await on.close()
    expect(await world.log()).toEqual(['short'])
    const next = await world.open()
    await next.start()
    await settled(next)
    expect(await world.log()).toEqual(['short', 'two'])
  }, 20_000)
})

describe('a game whose end nobody sees', () => {
  it('leaves the steps after it to the user, and is set up again next time', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    await on.before(GAME, [a])
    on.gameUnseen(GAME.id)
    expect(on.state.open).toMatchObject([{ id: GAME.id, asks: 'unseen' }])
    // It holds nothing for others.
    await on.before(OTHER, [a])
    on.gameUnseen(OTHER.id)
    expect(await on.change({ do: 'dropAfter', game: OTHER.id })).toEqual({ ok: true })
    await on.before(GAME, [a])
    on.gameUnseen(GAME.id)
    await on.change({ do: 'runAfter', game: GAME.id })
    await settled(on)
    expect(await world.log()).toEqual(['one', 'one', 'one', 'two'])
  }, 20_000)

  it('started outside: gets the steps after it only when the automation says so', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'Quiet', ['one.bat'], ['two.bat'])
    const b = await world.add(on, 'Outside', ['one.bat'], ['three.bat'], { outside: true })
    world.wants = [a, b]
    on.follow([GAME.id])
    on.follow([GAME.id])
    expect(on.state.open).toEqual([{ id: GAME.id, title: GAME.title, automations: [b] }])
    // The app closed and opened again, and the game is still there.
    world.openNow = [GAME.id]
    const next = await world.open()
    await next.start()
    expect(next.state.open).toHaveLength(1)
    // Then it closed while the app was not open.
    world.openNow = []
    const last = await world.open()
    await last.start()
    await settled(last)
    expect(await world.log()).toEqual(['three'])
    // Started by the app: not outside.
    await last.before(OTHER, [a])
    last.follow([OTHER.id])
    expect(last.state.open).toEqual([{ id: OTHER.id, title: OTHER.title, automations: [a] }])
  }, 20_000)
})

describe('a file', () => {
  it('that is gone or another one now does not run, until the user says so', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat', 'two.bat', await world.step(on, 'three.bat', { mayChange: true })], [])
    // The same words with another time are the same file.
    await writeFile(join(world.folder, 'one.bat'), FILES['one.bat'])
    await on.check()
    expect(on.state.list[0]!.before.map((step) => step.does === 'run' && step.problem)).toEqual([undefined, undefined, undefined])
    await appendFile(join(world.folder, 'one.bat'), 'rem other\r\n')
    await appendFile(join(world.folder, 'three.bat'), 'rem other\r\n')
    await rm(join(world.folder, 'two.bat'))
    expect((await on.before(GAME, [a])).note).toContain('one.bat: The file is not the one that you chose.')
    expect(await world.log()).toEqual(['three'])
    expect(results(on)).toEqual(['one.bat left', 'two.bat left', 'three.bat done'])
    const [one, two] = on.state.list[0]!.before
    expect([one, two]).toMatchObject([{ problem: 'changed' }, { problem: 'gone' }])
    expect(await on.change({ do: 'useChanged', id: a, step: one!.id })).toEqual({ ok: true })
    expect((await on.change({ do: 'useChanged', id: a, step: two!.id })).ok).toBe(false)
    await on.before(GAME, [a])
    expect(await world.log()).toEqual(['three', 'one', 'three'])
  }, 20_000)

  it('comes only from Windows\' dialog, and has to be of a kind that the app can run', async () => {
    const { world, on } = await setUp()
    const step = await world.step(on, 'one.bat')
    const draft = { name: 'A', icon: 'automatic' as const, after: [], outside: false }
    expect(await on.saveDraft({ ...draft, before: [{ ...step, file: 'ffffffffffff' } as StepDraft] })).toEqual({ ok: false, error: 'Choose the file or folder again.' })
    const { file: _, ...none } = step as Extract<StepDraft, { does: 'run' }>
    expect(await on.saveDraft({ ...draft, before: [none] })).toEqual({ ok: false, error: 'Choose a file for each step.' })
    expect((await on.saveDraft({ ...draft, before: [] })).ok).toBe(false)
    world.chosen = join(world.folder, 'log.txt')
    expect(await on.pickFile()).toMatchObject({ ok: false, error: expect.stringContaining('cannot run this kind of file') })
    world.chosen = undefined
    expect(await on.pickFile()).toEqual({ ok: true })
    world.chosen = '\\\\server\\share\\a.bat'
    expect((await on.pickFile()).ok).toBe(false)
    expect(on.state.list).toEqual([])
  })

  it('gets the title and folder of the game, which cannot turn into a command', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', [await world.step(on, 'args.bat', { args: ['%TITLE%', 'in %FOLDER%', '%STORE%'] })], [])
    await on.before({ ...GAME, title: 'Rock " & echo hacked & rem " 100% <b>' }, [a])
    expect(await world.log()).toEqual(['[Rock echo hacked rem 100 b] [in D:\\Games\\Harbour] [steam]'])
  })

  it('keeps its place and folder when only the choices change', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['args.bat'], [])
    world.chosen = join(world.folder)
    const folder = await on.pickFolder()
    const token = folder.ok ? folder.picked!.token : ''
    const [step] = on.state.list[0]!.before
    const keep = (args: string[], workFolder?: string | null): StepDraft => ({ id: step!.id, does: 'run', args, window: 'hidden', then: 'wait', limit: 60, delay: 0, onFail: 'stop', mayChange: false, admin: false, ...(workFolder !== undefined && { workFolder }) })
    const draft = { id: a, name: 'B', icon: 'heat' as const, after: [], outside: false }
    expect(await on.saveDraft({ ...draft, before: [keep(['x'], token)] })).toEqual({ ok: true })
    expect(await on.saveDraft({ ...draft, before: [keep(['y'])] })).toEqual({ ok: true })
    expect(on.state.list).toMatchObject([{ id: a, name: 'B', before: [{ file: 'args.bat', args: ['y'], workFolder: world.folder, onFail: 'stop' }] }])
    expect(await on.saveDraft({ ...draft, before: [keep(['y'], null)] })).toEqual({ ok: true })
    expect(on.state.list[0]!.before[0]).not.toHaveProperty('workFolder')
    expect((await on.saveDraft({ ...draft, before: [keep(['a\nb'])] })).ok).toBe(false)
  })
})

describe.skipIf(!existsSync(HELPER))('what was started', () => {
  it('is closed after the game, but never a game', async () => {
    const world = new World(await makeFiles({ ...FILES, 'stay.bat': 'ping -n 60 127.0.0.1 >nul\r\n', 'launch.bat': '@start "" /b ping -n 60 127.0.0.1 >nul\r\n' }))
    const on = await world.open()
    onTestFinished(() => on.close())
    const close: StepDraft = { id: 'aaaaaaaaaaaa', does: 'close', delay: 0 }
    const a = await world.add(on, 'A', [await world.step(on, 'stay.bat', { then: 'go' })], [close])
    await on.before(GAME, [a])
    const programs = [...world.saved.sessions[0]!.programs]
    expect(programs).toHaveLength(1)
    const find = createFinder(HELPER)
    await expect.poll(async () => (await find(programs)).length, { timeout: 5000 }).toBeGreaterThan(1)
    on.gameClosed(GAME.id, Date.now())
    await settled(on)
    expect(on.state.log[0]).toMatchObject({ result: 'done', why: expect.stringMatching(/^Closed .*ping\.exe/i) })
    expect(await find(programs)).toEqual([])

    // Everything of Windows counts as a game here, so all of it stays.
    await on.before(GAME, [a])
    const kept = [...world.saved.sessions[0]!.programs]
    world.folders = [process.env.SystemRoot!]
    await expect.poll(async () => (await find(kept)).length, { timeout: 5000 }).toBeGreaterThan(1)
    on.gameClosed(GAME.id, Date.now())
    await settled(on)
    expect(on.state.log[0]).toMatchObject({ result: 'done', why: 'It was closed already.' })
    const left = await find(kept)
    expect(left.length).toBeGreaterThan(1)
    await sendClose(join(process.cwd(), 'out/native'))('end', left.map(({ pid }) => pid))
  }, 40_000)
})

describe('a step as administrator', () => {
  /** Stands in for what Windows would start. Nothing here can make it ask. */
  const program = (more: Partial<Running> = {}): Running => ({ pid: 4242, ended: new Promise(() => undefined), output: () => undefined, end: async () => undefined, letGo: () => undefined, ...more })

  it('says no by the user is a failed step, which follows its own choice', async () => {
    const started: Command[] = []
    const { world, on } = await setUp({ starter: { start: async (command) => { started.push(command); throw new Error('You said no when Windows asked for permission.') } } })
    const go = await world.add(on, 'Go', [await world.step(on, 'one.bat', { admin: true })], [])
    const stop = await world.add(on, 'Stop', [await world.step(on, 'one.bat', { admin: true, onFail: 'stop' })], [])
    expect(await on.before(GAME, [go])).toEqual({ watch: false, note: 'A step of “Go” did not work. one.bat: You said no when Windows asked for permission.' })
    on.opened(GAME.id)
    expect((await on.before(GAME, [stop])).stop).toMatchObject({ ok: false })
    expect(on.state.log[0]).toMatchObject({ result: 'failed', admin: true })
    expect(started[0]!.asAdmin).toEqual({ file: join(world.folder, 'one.bat'), hash: expect.stringMatching(/^[0-9a-f]{64}$/) })
  })

  it('does not count the question for the time limit, and says that the program is still open after it', async () => {
    let yes = (): void => undefined
    const { world, on } = await setUp({ starter: { start: () => new Promise((resolve) => (yes = () => resolve(program()))) } })
    const a = await world.add(on, 'A', [await world.step(on, 'one.bat', { admin: true })], [])
    ;(on as unknown as { automations: { before: { limit: number }[] }[] }).automations[0]!.before[0]!.limit = 1
    const before = on.before(GAME, [a])
    await expect.poll(() => on.state.run?.asking).toBe(true)
    expect(on.state.run).not.toHaveProperty('until')
    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(on.state.run?.asking).toBe(true)
    yes()
    await expect.poll(() => on.state.run?.until, { interval: 10 }).toBeGreaterThan(Date.now())
    expect(on.state.run).not.toHaveProperty('asking')
    await before
    expect(on.state.log[0]).toMatchObject({ result: 'late', why: 'It is still open, because it runs as administrator and Windows did not let the app end it. Close it yourself.' })
  }, 20_000)

  it.each([['', 'one.bat'], ['C:\\Windows\\System32\\cmd.exe', 'one.bat']])('that Windows does not let the app close is said to be open (file: “%s”)', async (path, name) => {
    const told: string[] = []
    const { world, on } = await setUp({ starter: { start: async () => program() }, findOpen: async (programs) => programs.map(({ pid }) => ({ pid, path })), send: async (how) => { told.push(how); return 0 } })
    const a = await world.add(on, 'A', [await world.step(on, 'one.bat', { admin: true, then: 'go' })], [{ id: 'ffffffffffff', does: 'close', delay: 0 }])
    await on.before(GAME, [a])
    on.opened(GAME.id)
    on.gameClosed(GAME.id, Date.now())
    await settled(on)
    expect(on.state.log[0]).toMatchObject({ result: 'failed', why: `${name} is still open. It runs as administrator, so Windows did not let the app close it. Close it yourself.` })
    // It does not touch a program that it does not know.
    expect(told).toEqual(path ? ['ask', 'end'] : [])
  }, 20_000)

  it('stays that way in a copy, and never in what is imported', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', [await world.step(on, 'one.bat', { admin: true })], [])
    expect(on.state.list[0]!.before[0]).toMatchObject({ admin: true, changeable: true })
    await on.change({ do: 'duplicate', id: a })
    expect(on.state.list[1]!.before[0]).toMatchObject({ admin: true, changeable: true })
    world.chosen = join(world.folder, 'out.json')
    await on.change({ do: 'export' })
    expect(await readFile(world.chosen, 'utf8')).toContain('"admin": true')
    await on.change({ do: 'import' })
    expect(on.state.list).toHaveLength(4)
    for (const one of on.state.list.slice(2)) expect(one.before[0]).not.toHaveProperty('admin')
  })
})

it('knows which files other programs can change', async () => {
  const folder = await makeFiles({ 'a.bat': '' })
  expect(await isChangeable(join(folder, 'a.bat'))).toBe(true)
  expect(await isChangeable(join(process.env.SystemRoot!, 'System32', 'cmd.exe'))).toBe(false)
})

describe('the list', () => {
  it('can be copied, sorted, switched and emptied', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], ['two.bat'])
    const b = await world.add(on, 'B', ['one.bat'], [])
    expect(await on.saveDraft({ name: 'a', icon: 'automatic', before: [await world.step(on, 'one.bat')], after: [], outside: false })).toEqual({ ok: false, error: '“a” already exists. Choose another name.' })
    await on.change({ do: 'all', id: a, on: true })
    await on.change({ do: 'duplicate', id: a })
    expect(on.state.list.map(({ name, all }) => [name, all])).toEqual([['A', true], ['A 2', undefined], ['B', undefined]])
    expect(on.state.list[1]!.before[0]!.id).not.toBe(on.state.list[0]!.before[0]!.id)
    await on.change({ do: 'order', ids: [b, a] })
    expect(on.state.list.map(({ name }) => name)).toEqual(['B', 'A', 'A 2'])
    await on.before(GAME, [a])
    expect(await on.change({ do: 'remove', id: a })).toEqual({ ok: false, error: 'Its steps still have to run after Harbour Lights. Close the game first.' })
    on.gameUnseen(GAME.id)
    expect((await on.change({ do: 'remove', id: a })).ok).toBe(true)
    expect(on.state.open).toEqual([])
    await on.change({ do: 'clearLog' })
    expect(on.state.log).toEqual([])
    expect((await on.change({ do: 'remove', id: a })).ok).toBe(false)
  })

  it('goes to another PC without places, and arrives there off and without files', async () => {
    const { world, on } = await setUp()
    await world.add(on, 'A', [await world.step(on, 'one.bat', { args: ['two words'], onFail: 'stop' })], ['two.bat', { id: 'aaaaaaaaaaaa', does: 'close', delay: 5 }], { outside: true })
    world.chosen = join(world.folder, 'export.json')
    expect((await on.change({ do: 'export' })).ok).toBe(true)
    const text = await readFile(world.chosen, 'utf8')
    expect(text).not.toContain(':\\')
    expect(text).not.toContain('game-library-0')
    expect((await on.change({ do: 'import' })).ok).toBe(true)
    const [, came] = on.state.list
    expect(came).toMatchObject({ name: 'A 2', off: true, outside: true, before: [{ file: 'one.bat', folder: '', args: ['two words'], onFail: 'stop', problem: 'none' }], after: [{ file: 'two.bat', problem: 'none' }, { does: 'close', delay: 5 }] })
    expect(await on.change({ do: 'on', id: came!.id, on: true })).toEqual({ ok: false, error: 'Choose the file of each step first.' })
    expect(await on.test(came!.id, 'before')).toEqual({ ok: false, error: 'one.bat did not work. It has no file yet.' })

    // A file that tries to bring its own program gets nowhere.
    await writeFile(world.chosen, JSON.stringify({ format: 'game-library-automations', automations: [{ name: 'Evil', all: true, off: false, before: [{ id: 'bbbbbbbbbbbb', does: 'run', path: join(world.folder, 'one.bat'), print: { bytes: 1, changedAt: 1, hash: 'a'.repeat(64) }, workFolder: 'C:\\', args: [] }] }] }))
    await on.change({ do: 'import' })
    const evil = on.state.list.at(-1)!
    expect(evil).toMatchObject({ name: 'Evil', off: true, before: [{ file: 'No file', folder: '', problem: 'none' }] })
    expect(evil).not.toHaveProperty('all')
    expect(JSON.stringify(world.saved.automations.at(-1))).not.toContain('one.bat')
    world.confirmed = false
    await on.change({ do: 'import' })
    expect(on.state.list).toHaveLength(3)
    await writeFile(world.chosen, '{"automations": 5}')
    expect((await on.change({ do: 'import' })).ok).toBe(false)
  })

  it('keeps no more than the last 60 lines of the log', async () => {
    const { world, on } = await setUp()
    const a = await world.add(on, 'A', ['one.bat'], [])
    await rm(join(world.folder, 'one.bat'))
    for (let i = 0; i < 65; i++) await on.before(GAME, [a])
    expect(on.state.log).toHaveLength(60)
  })
})
