import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Game, GameAction } from '../shared/types'
import { buildTarget, openInStoreApp, runAction, type ActionSystem } from './actions'
import { HdrController, NOTES } from './hdr/controller'
import type { Helper } from './hdr/helper'

const steam: Game = { id: 'steam:570', store: 'steam', storeGameId: '570', title: 'Dota 2', access: 'owned', installed: true }
const epic: Game = {
  id: 'epic:Rocket',
  store: 'epic',
  storeGameId: 'Rocket',
  title: 'Ratchet & Clank',
  access: 'owned',
  installed: true,
  launch: { epicNamespace: 'ns1', epicCatalogItemId: 'cat1' }
}
const xbox: Game = {
  id: 'xbox:9NBLGGH4R315',
  store: 'xbox',
  storeGameId: '9NBLGGH4R315',
  title: 'Hades',
  access: 'gamepass',
  installed: true,
  launch: { packageFamilyName: 'Vendor.Hades_8wekyb3d8bbwe', applicationId: 'Game' }
}
const absent = (game: Game): Game => ({ ...game, installed: false })

describe('what an action opens', () => {
  it.each<[string, Game, GameAction, string]>([
    ['Steam play', steam, 'play', 'steam://rungameid/570'],
    ['Steam install', absent(steam), 'install', 'steam://install/570'],
    ['Steam uninstall', steam, 'uninstall', 'steam://uninstall/570'],
    ['Steam page', steam, 'openStorePage', 'steam://store/570'],
    ['Epic play', epic, 'play', 'com.epicgames.launcher://apps/ns1%3Acat1%3ARocket?action=launch&silent=true'],
    ['Epic install', absent(epic), 'install', 'com.epicgames.launcher://apps/ns1%3Acat1%3ARocket?action=install'],
    ['Epic uninstall', epic, 'uninstall', 'com.epicgames.launcher://store/library'],
    ['Epic page', epic, 'openStorePage', 'https://store.epicgames.com/browse?q=Ratchet%20%26%20Clank'],
    ['Xbox install', absent(xbox), 'install', 'ms-windows-store://pdp/?ProductId=9NBLGGH4R315'],
    ['Xbox page', xbox, 'openStorePage', 'ms-windows-store://pdp/?ProductId=9NBLGGH4R315'],
    ['Xbox uninstall', xbox, 'uninstall', 'ms-settings:appsfeatures'],
    [
      'Xbox page by package',
      { ...xbox, storeGameId: 'Vendor.Hades_8wekyb3d8bbwe' },
      'openStorePage',
      'ms-windows-store://pdp/?PFN=Vendor.Hades_8wekyb3d8bbwe'
    ]
  ])('%s', (_name, game, action, uri) => {
    expect(buildTarget(game, action)).toMatchObject({ ok: true, target: { kind: 'uri', uri } })
  })

  it('starts Xbox games by application id', () => {
    expect(buildTarget(xbox, 'play')).toEqual({
      ok: true,
      target: { kind: 'xboxApp', appId: 'Vendor.Hades_8wekyb3d8bbwe!Game' }
    })
  })

  it("opens the game's own page in Epic's launcher", () => {
    expect(buildTarget(epic, 'openStorePage', 'ratchet')).toMatchObject({ ok: true, target: { uri: 'com.epicgames.launcher://store/product/ratchet', needsLauncher: true } })
  })

  it.each<[string, Game, GameAction]>([
    ['Steam id with a path', { ...steam, storeGameId: '570/../1' }, 'play'],
    ['Steam id with a line break', { ...steam, storeGameId: '570\n' }, 'play'],
    ['Steam id with launch options', { ...steam, storeGameId: '570//-dev' }, 'openStorePage'],
    ['Epic name with a query', { ...epic, storeGameId: 'a?action=install' }, 'play'],
    ['Epic namespace that is encoded', { ...epic, launch: { ...epic.launch, epicNamespace: 'a%3Ab' } }, 'play'],
    ['Epic details missing', { ...epic, launch: undefined }, 'play'],
    ['Xbox package with a path', { ...xbox, launch: { ...xbox.launch, packageFamilyName: '..\\x_8wekyb3d8bbwe' } }, 'play'],
    ['Xbox application with a space', { ...xbox, launch: { ...xbox.launch, applicationId: 'Game /x' } }, 'play'],
    ['Xbox application missing', { ...xbox, launch: { packageFamilyName: 'Vendor.Hades_8wekyb3d8bbwe' } }, 'play'],
    ['network folder', { ...steam, installPath: '\\\\server\\share' }, 'openFolder'],
    ['relative folder', { ...steam, installPath: 'games' }, 'openFolder'],
    ['play when not installed', absent(steam), 'play'],
    ['install when installed', steam, 'install']
  ])('refuses: %s', (_name, game, action) => {
    expect(buildTarget(game, action).ok).toBe(false)
  })
})

describe('running an action', () => {
  let directory: string
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'game-library-'))
    await writeFile(join(directory, 'game.exe'), '')
  })
  afterAll(() => rm(directory, { recursive: true, force: true }))

  function fakeSystem(overrides: Partial<ActionSystem> = {}): { system: ActionSystem; opened: string[] } {
    const opened: string[] = []
    const open = async (what: string): Promise<void> => void opened.push(what)
    const system = { openUri: open, startXboxApp: open, openFolder: open, startProgram: open, runProgram: async (path: string, args: string | string[]) => open(`${path} ${[args].flat().join('|')}`.trim()), isLauncherInstalled: async () => true }
    return { opened, system: { ...system, ...overrides } }
  }

  it('opens the link once', async () => {
    const { system, opened } = fakeSystem()
    expect(await runAction(steam, 'play', system)).toEqual({ ok: true })
    expect(opened).toEqual(['steam://rungameid/570'])
  })

  it('names the missing launcher and opens nothing', async () => {
    const { system, opened } = fakeSystem({ isLauncherInstalled: async () => false })
    expect(await runAction(epic, 'play', system)).toEqual({
      ok: false,
      error: 'The Epic Games Launcher is not installed on this PC.'
    })
    expect(opened).toEqual([])
  })

  it('opens store pages on the website when the launcher is missing', async () => {
    const { system, opened } = fakeSystem({ isLauncherInstalled: async () => false, epicPage: async () => 'ratchet' })
    expect(await runAction(steam, 'openStorePage', system)).toEqual({ ok: true })
    expect(await runAction(epic, 'openStorePage', system)).toEqual({ ok: true })
    expect(opened).toEqual(['https://store.steampowered.com/app/570', 'https://store.epicgames.com/p/ratchet'])
  })

  it('opens a page in the app of its store, or leaves it to the caller', async () => {
    const { system, opened } = fakeSystem()
    expect(await openInStoreApp(steam, system)).toBe(true)
    expect(opened).toEqual(['steam://store/570'])
    const others = [[steam, { isLauncherInstalled: async () => false }], [steam, { isLauncherInstalled: async () => Promise.reject(new Error('no')) }], [steam, { openUri: async () => Promise.reject(new Error('no')) }], [xbox, {}], [epic, {}], [{ ...steam, storeGameId: '1/../2' }, {}]] as const
    for (const [game, patch] of others) {
      const { system, opened } = fakeSystem(patch)
      expect(await openInStoreApp(game, system)).toBe(false)
      expect(opened).toEqual([])
    }
  })

  it("searches the website when Epic's launcher does not know the page", async () => {
    const search = 'https://store.epicgames.com/browse?q=Ratchet%20%26%20Clank'
    for (const epicPage of [async () => undefined, async () => 'a/../b?c', async () => Promise.reject(new Error('gone'))]) {
      const { system, opened } = fakeSystem({ epicPage })
      expect(await runAction(epic, 'openStorePage', system)).toMatchObject({ ok: true, note: expect.stringContaining('browser') })
      expect(opened).toEqual([search])
    }
  })

  it('opens only folders that exist', async () => {
    const { system, opened } = fakeSystem()
    const at = (installPath: string): Game => ({ ...steam, installPath })
    expect((await runAction(at(join(directory, 'gone')), 'openFolder', system)).ok).toBe(false)
    expect((await runAction(at(join(directory, 'game.exe')), 'openFolder', system)).ok).toBe(false)
    expect(await runAction(at(directory), 'openFolder', system)).toEqual({ ok: true })
    expect(opened).toEqual([directory])
  })

  it('reports when Windows refuses', async () => {
    const { system } = fakeSystem({ openUri: async () => Promise.reject(new Error('No handler for steam://x?token=abc')) })
    const result = await runAction(steam, 'play', system)
    expect(result).toEqual({ ok: false, error: 'Windows could not open this. No handler for [link]' })
  })

  describe('with HDR', () => {
    const steps: string[] = []
    const beforePlay = async (): Promise<{ note?: string; cancel(): Promise<void> }> => {
      steps.push('hdr')
      await Promise.resolve()
      steps.push('hdr done')
      return { note: 'A note.', cancel: async () => void steps.push('cancel') }
    }
    const open = async (what: string): Promise<void> => void steps.push(what)
    const run = (game: Game, action: GameAction, over: Partial<ActionSystem> = {}) => {
      steps.length = 0
      return runAction(game, action, fakeSystem({ openUri: open, startXboxApp: open, beforePlay, ...over }).system)
    }

    it.each([
      [steam, 'steam://rungameid/570'],
      [xbox, 'Vendor.Hades_8wekyb3d8bbwe!Game']
    ])('finishes before the game opens, and passes the note on', async (game, target) => {
      expect(await run(game, 'play')).toEqual({ ok: true, note: 'A note.' })
      expect(steps).toEqual(['hdr', 'hdr done', target])
    })

    it('stays out of every other action, and of games that cannot open', async () => {
      await run(absent(steam), 'install')
      await run(steam, 'uninstall')
      await run(steam, 'openStorePage')
      expect(steps).not.toContain('hdr')
      await run(steam, 'play', { isLauncherInstalled: async () => false })
      await run({ ...steam, storeGameId: 'x' }, 'play')
      expect(steps).toEqual([])
    })

    it('is undone when the launcher does not open', async () => {
      expect((await run(steam, 'play', { openUri: async () => Promise.reject(new Error('No handler')) })).ok).toBe(false)
      expect(steps).toEqual(['hdr', 'hdr done', 'cancel'])
    })

    it('stops the game when that is what the user wants, with their answer', async () => {
      expect(await run(steam, 'play', { beforePlay: async () => ({ stop: { ok: true, note: 'Not started.' }, cancel: async () => void steps.push('cancel') }) })).toEqual({ ok: true, note: 'Not started.' })
      expect(steps).toEqual([])
    })

    it('never stops the game when it fails', async () => {
      expect(await run(steam, 'play', { beforePlay: async () => Promise.reject(new Error('broken')) })).toEqual({ ok: true })
      expect(steps).toEqual(['steam://rungameid/570'])
    })

    const never = new Promise<never>(() => undefined)
    const answers = {
      'the helper never answers': () => never,
      'the helper cannot start': () => Promise.reject(new Error('blocked'))
    }
    it.each([
      ['the helper never answers', NOTES.slow, 3_000],
      ['the helper cannot start', NOTES.failed, 0]
    ] as const)('opens the game when %s', async (problem, note, afterMs) => {
      vi.useFakeTimers()
      try {
        const answer = answers[problem]
        const hdr = new HdrController({
          screen: { main: () => ({ id: 1, hdr: false }), hdr: () => false, onChange: () => () => undefined },
          settings: () => ({ hdrOffAfter: true }),
          file: { load: async () => null, save: async () => undefined },
          openHelper: (): Helper => ({ displays: answer, processes: answer, setHdr: answer, close: () => undefined }),
          processes: { list: async () => [], alive: async () => [], steamGameOpen: async () => false },
          findFiles: async () => ({ folders: [], programs: ['game.exe'] })
        })
        const result = run(steam, 'play', { beforePlay: (game) => hdr.beforeLaunch(game, true) })
        await vi.advanceTimersByTimeAsync(Math.max(0, afterMs - 1))
        expect(steps).toEqual(afterMs > 0 ? [] : ['steam://rungameid/570'])
        await vi.advanceTimersByTimeAsync(1)
        expect(steps).toEqual(['steam://rungameid/570'])
        expect(await result).toEqual({ ok: true, note })
      } finally {
        vi.useRealTimers()
      }
    })
  })
})

describe('a game that the user added', () => {
  const added: Game = { id: 'other:1', store: 'other', storeGameId: '1', title: 'Mine', access: 'local', installed: true, installPath: 'C:\\Mine', launch: { exe: 'C:\\Mine\\mine.exe', steamAppId: '7' } }

  it('starts its own program, and only a program on a local drive', () => {
    expect(buildTarget(added, 'play')).toEqual({ ok: true, target: { kind: 'program', path: 'C:\\Mine\\mine.exe' } })
    for (const exe of [undefined, '\\\\server\\mine.exe', 'C:\\mine.bat']) expect(buildTarget({ ...added, launch: { exe } }, 'play').ok).toBe(false)
  })

  it('opens its page on Steam when it has one, and has nothing to install or uninstall', () => {
    expect(buildTarget(added, 'openStorePage')).toMatchObject({ target: { uri: 'https://store.steampowered.com/app/7' } })
    expect(buildTarget({ ...added, launch: { exe: 'C:\\a.exe' } }, 'openStorePage').ok).toBe(false)
    expect(buildTarget(added, 'uninstall').ok).toBe(false)
    expect(buildTarget({ ...added, installed: false }, 'install').ok).toBe(false)
  })

  it('goes through HDR and playtime first, and says when the program is gone', async () => {
    const steps: string[] = []
    const system = { openUri: async () => undefined, startXboxApp: async () => undefined, openFolder: async () => undefined, startProgram: async (path: string) => void steps.push(path), runProgram: async () => undefined, isLauncherInstalled: async () => false, beforePlay: async () => (steps.push('before'), { cancel: async () => undefined }) }
    expect(await runAction({ ...added, launch: { exe: process.execPath } }, 'play', system)).toEqual({ ok: true })
    expect(steps).toEqual(['before', process.execPath])
    expect(await runAction({ ...added, launch: { exe: 'C:\\not here\\a.exe' } }, 'play', system)).toMatchObject({ ok: false })
    expect(steps).toHaveLength(2)
  })
})

describe('games of GOG, Ubisoft, EA and Battle.net', () => {
  const game = (store: Game['store'], storeGameId: string, more: Partial<Game> = {}): Game => ({ id: `${store}:${storeGameId}`, store, storeGameId, title: 'A & B', access: 'local', installed: true, installPath: 'C:\\Games\\A', ...more })
  const run = async (one: Game, action: 'play' | 'install', launcher?: string) => {
    const opened: string[] = []
    const open = async (what: string): Promise<void> => void opened.push(what)
    const result = await runAction(one, action, { openUri: open, startXboxApp: open, openFolder: open, startProgram: open, runProgram: async (path, args, folder) => open([path, ...[args].flat(), folder].join('|')), isLauncherInstalled: async () => launcher !== undefined, launcherPath: async () => launcher })
    return [opened, result] as const
  }

  it('play through their launchers', async () => {
    expect((await run(game('ubisoft', 'a-b', { launch: { ubisoftId: '857' } }), 'play', 'C:\\U\\u.exe'))[0]).toEqual(['uplay://launch/857/0'])
    expect((await run(game('ea', 'Origin.SFT.50.1'), 'play', 'C:\\E\\e.exe'))[0]).toEqual(['origin2://game/launch?offerIds=Origin.SFT.50.1'])
    expect((await run(game('battlenet', 'WoW'), 'play', 'C:\\B\\b.exe'))[0]).toEqual(['C:\\B\\b.exe|--exec=launch WoW|C:\\B'])
    expect((await run(game('gog', '1207658924'), 'play', 'C:\\G\\g.exe'))[0]).toEqual(['C:\\G\\g.exe|/command=runGame|/gameId=1207658924|/path=C:\\Games\\A|C:\\G'])
  })
  it('say which launcher is missing, but GOG games start without it', async () => {
    for (const one of [game('ubisoft', 'a', { launch: { ubisoftId: '1' } }), game('ea', 'x'), game('battlenet', 'WoW'), game('battlenet', 'new_game')]) expect(await run(one, 'play')).toMatchObject([[], { ok: false, error: expect.stringContaining('not installed on this PC') }])
    expect((await run(game('gog', '1', { launch: { exe: process.execPath } }), 'play'))[0]).toEqual([process.execPath])
    const [opened] = await run(game('gog', '1', { launch: { exe: process.execPath, args: '-conf "a b.conf"', folder: 'C:\\Games\\A' } }), 'play')
    expect(opened).toEqual([`${process.execPath}|-conf "a b.conf"|C:\\Games\\A`])
  })
  it('open the launcher, and say so, when there is no link to the game itself', async () => {
    const [opened, result] = await run(game('ubisoft', 'a-b', { installed: false, access: 'owned' }), 'install', 'C:\\U\\u.exe')
    expect(opened).toEqual(['C:\\U\\u.exe|C:\\U'])
    expect(result).toEqual({ ok: true, note: expect.stringContaining('Choose A & B there') })
  })
  it('never put an unknown id into a link', () => {
    for (const store of ['gog', 'ea'] as const) expect(buildTarget(game(store, 'x&autoDownload=1 "'), 'play').ok).toBe(false)
    expect(buildTarget(game('ubisoft', 'a', { launch: { ubisoftId: '1/../2' } }), 'play').ok).toBe(false)
    expect(buildTarget(game('battlenet', 'WoW --x'), 'play')).toMatchObject({ target: { kind: 'launcher', args: [] } })
    expect(buildTarget(game('gog', '1'), 'openStorePage')).toMatchObject({ target: { uri: 'https://www.gog.com/en/games?query=A%20%26%20B' } })
  })
})
