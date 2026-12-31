import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { Game, InstalledGame, Provider, Result } from '../../shared/types'
import { AppLibrary } from '../app-library'
import { makeFiles } from '../providers/testing'
import { openStore } from '../store'
import { LauncherWatcher } from '../watcher'
import { Automations } from './automations'
import type { Running } from './start'

/** The whole way from Play, with programs that only write down that they ran. */
async function setUp() {
  const folder = await makeFiles({ 'set up.bat': 'x', 'put back.bat': 'x' })
  const order: string[] = []
  const store = openStore(join(folder, 'data'))
  const program = (): Running => ({ pid: 0, ended: Promise.resolve(code), output: () => undefined, end: async () => undefined, letGo: () => undefined })
  let code = 0
  let chosen = ''
  const automations = await Automations.open({
    file: store.automations,
    starter: { start: async ({ line }, _window, wait) => (order.push(`${line.includes('set up') ? 'set up' : 'put back'}${wait ? '' : ' with it'}`), program()) },
    findOpen: async () => [], findHost: async () => 'C:\\Windows\\System32\\cmd.exe', send: async () => 0, gameFolders: () => [], wanted: (id) => app.automationsOf(id), game: (id) => app.games.find((game) => game.id === id),
    following: () => false, openGames: async () => [], chooseFile: async () => join(folder, chosen), chooseFolder: async () => undefined, chooseExport: async () => undefined, chooseImport: async () => undefined,
    confirm: async () => true, showFile: () => undefined, onChange: () => app?.refresh()
  })
  const games = ['1', '2'].map((id): InstalledGame => ({ id: `steam:${id}`, store: 'steam', storeGameId: id, title: `Game ${id}`, installPath: `D:\\Games\\${id}` }) as InstalledGame)
  const steam = { store: 'steam', isLauncherInstalled: async () => true, scanInstalled: async () => games, fetchLibrary: async () => [], watchPaths: async () => [] } as unknown as Provider
  const hdr = { beforeLaunch: vi.fn(async () => (order.push('hdr'), { note: 'HDR is on.', cancel: async () => void order.push('hdr back') })), answer: async (): Promise<Result> => ({ ok: true }), turnBackOn: async (): Promise<Result> => ({ ok: true }), switchByHand: async (): Promise<Result> => ({ ok: true }), canTurnOn: async () => true, getState: () => ({ mainDisplay: 'off' as const, turnedOn: false }), close: async () => undefined }
  const playtime = { beforeLaunch: vi.fn(async (_game: Pick<Game, 'id'>, watch?: boolean) => (order.push(watch ? 'watch' : 'count'), { cancel: async () => undefined })), move: () => undefined, fill: (all: Game[]) => all, count: 0, clear: async () => undefined, close: async () => undefined }
  const system = { openUri: async (uri: string) => void order.push(uri), startXboxApp: async () => undefined, openFolder: async () => undefined, startProgram: async () => undefined, runProgram: async () => undefined }
  const nothing = async (): Promise<Result> => ({ ok: true })
  const app: AppLibrary = await AppLibrary.open({
    store, providers: [steam], hdr, playtime, automations, system, region: async () => undefined, watcher: (onSettled) => new LauncherWatcher(onSettled),
    steamKey: { getStatus: async () => ({ connection: 'connected' }), setKey: nothing, disconnect: nothing, close: async () => undefined }
  })
  onTestFinished(() => app.close())
  app.rescan('steam')
  await vi.waitFor(() => expect(app.games).toHaveLength(2))
  const pick = async (file: string): Promise<string> => {
    chosen = file
    const picked = await app.pickAutomationFile()
    return picked.ok ? picked.picked!.token : ''
  }
  const step = { does: 'run' as const, args: [] as string[], window: 'hidden' as const, limit: 60, delay: 0, mayChange: false, admin: false }
  const saved = await app.saveAutomation({ name: 'Night', icon: 'automatic', outside: false, before: [{ ...step, id: '111111111111', then: 'wait', onFail: 'stop', file: await pick('set up.bat') }], after: [{ ...step, id: '222222222222', then: 'wait', onFail: 'go', file: await pick('put back.bat') }] })
  expect(saved).toEqual({ ok: true })
  const id = (await app.getSnapshot()).automations!.list[0]!.id
  return { app, automations, order, system, playtime, id, setCode: (next: number) => (code = next) }
}

it('runs the steps, then HDR, then the hours, then the game', async () => {
  const { app, automations, order, id } = await setUp()
  await app.updateGames(['steam:1'], { automations: { [id]: true } })
  expect(await app.runAction('steam:1', 'play')).toEqual({ ok: true, note: 'HDR is on.' })
  expect(order).toEqual(['set up', 'hdr', 'watch', 'steam://rungameid/1'])
  automations.gameClosed('steam:1', Date.now())
  await vi.waitFor(() => expect(order.at(-1)).toBe('put back'))
  order.length = 0
  await app.runAction('steam:2', 'play')
  expect(order).toEqual(['hdr', 'count', 'steam://rungameid/2'])
})

it('does not start a game when a step says so, or with an answer from the user', async () => {
  const { app, order, id, setCode } = await setUp()
  await app.updateGames(['steam:1'], { automations: { [id]: true } })
  setCode(1)
  expect(await app.runAction('steam:1', 'play')).toMatchObject({ ok: false, error: expect.stringContaining('Game 1 was not started') })
  await vi.waitFor(() => expect(order).toEqual(['set up', 'put back']))
})

it('puts everything back when Windows does not open the game', async () => {
  const { app, order, system, id } = await setUp()
  await app.updateGames(['steam:1'], { automations: { [id]: true } })
  system.openUri = async () => Promise.reject(new Error('No handler'))
  expect((await app.runAction('steam:1', 'play')).ok).toBe(false)
  await vi.waitFor(() => expect(order).toEqual(['set up', 'hdr', 'watch', 'hdr back', 'put back']))
  expect((await app.getSnapshot()).automations!.open).toEqual([])
})

it('follows a collection and "all games", and the game itself has the last word', async () => {
  const { app, id } = await setUp()
  await app.createCollection({ name: 'On this PC', automatic: { match: 'all', rules: [{ field: 'installed', is: true }] }, automations: [id, 'ffffffffffff'] })
  expect((await app.getSnapshot()).collections[0]!.automations).toEqual([id])
  expect(app.automationsOf('steam:2')).toEqual([id])
  await app.updateGames(['steam:2'], { automations: { [id]: false } })
  expect(app.automationsOf('steam:2')).toEqual([])
  await app.changeAutomations({ do: 'all', id, on: true })
  expect([app.automationsOf('steam:1'), app.automationsOf('steam:2')]).toEqual([[id], []])
  await app.updateGames(['steam:2'], { automations: { [id]: null } })
  expect(app.automationsOf('steam:2')).toEqual([id])
  expect((await app.updateGames(['steam:2'], { automations: { ffffffffffff: true } })).ok).toBe(false)
  await app.updateGames(['steam:2'], { automations: { [id]: false } })
  // Nothing keeps a switch for one that is gone.
  await app.changeAutomations({ do: 'remove', id })
  const { userData, collections, automations } = await app.getSnapshot()
  expect(userData).toEqual({})
  expect(collections).toEqual([{ name: 'On this PC', automatic: { match: 'all', rules: [{ field: 'installed', is: true }] } }])
  expect(automations!.list).toEqual([])
})
