import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Game } from '../../shared/types'
import { belongsTo, findGameFiles } from '../hdr/game-files'
import type { System } from '../providers/system'
import { openStore } from '../store'
import { AddedGames } from './added-games'
import { readExeInfo } from './exe-info'
import { gameFolder, isLocalProgram, isShared } from './folder'
import { SteamSearch } from './steam-search'
import { findClues, spellOut, tidyFolder } from './titles'

describe('the folder of a game', () => {
  it.each([
    ['F:\\Games\\Hades\\x64\\Hades.exe', 'F:\\Games\\Hades'],
    ['F:\\Games\\Hades\\Hades.exe', 'F:\\Games\\Hades'],
    ['D:\\Foo\\Foo\\Binaries\\Win64\\Foo-Win64-Shipping.exe', 'D:\\Foo\\Foo'],
    // Never the folder that holds the other games too.
    ['F:\\Games\\bin\\a.exe', 'F:\\Games\\bin'],
    ['F:\\Games\\a.exe', 'F:\\Games'],
    ['F:\\a.exe', 'F:\\']
  ])('of %s is %s', (exe, folder) => expect(gameFolder(exe)).toBe(folder))

  it('knows folders that many programs share', () => {
    expect(['F:\\', 'F:\\Games', 'C:\\Users\\me', 'C:\\Users\\me\\Desktop', 'C:\\Users\\me\\Downloads', 'C:\\Program Files'].filter((folder) => !isShared(folder))).toEqual([])
    expect(['F:\\Games\\Hades', 'C:\\Program Files\\Thing', 'F:\\Games\\Hades\\Game'].filter(isShared)).toEqual([])
  })

  it('takes only programs on a drive of this PC', () => {
    expect(['C:\\a b\\Game.EXE'].every(isLocalProgram)).toBe(true)
    expect(['\\\\server\\a.exe', 'C:\\a.bat', 'a.exe', 'C:\\a.exe" x', 'C:\\a.lnk', undefined].some(isLocalProgram)).toBe(false)
  })
})

describe('titles', () => {
  it.each([
    ['HollowKnight-Win64-Shipping.exe', 'Hollow Knight'],
    ['hollow_knight.exe', 'hollow knight'],
    ['Portal2.exe', 'Portal 2'],
    ['FTLGame.exe', 'FTL Game'],
    ['Disco Elysium.exe', 'Disco Elysium'],
    ['eldenring_x64.exe', 'eldenring']
  ])('spells out %s', (name, title) => expect(spellOut(name)).toBe(title))

  it.each([
    ['Hades II [v1.2.3] (Early Access)', 'Hades II'],
    ['Celeste v1.4.0.0', 'Celeste'],
    ['Hollow.Knight.v1.5.78', 'Hollow Knight'],
    ['Portal 2', 'Portal 2'],
    ['StardewValley', 'Stardew Valley'],
    ['[GOG]', 'GOG']
  ])('tidies %s', (name, title) => expect(tidyFolder(name)).toBe(title.replace('GOG', '[GOG]')))
})

const item = (id: number, name: string, type = 0) => ({
  id, success: 1, type, name,
  assets: { asset_url_format: `steam/apps/${id}/\${FILENAME}`, library_capsule: 'cover.jpg', library_hero: 'hero.jpg' },
  basic_info: { short_description: `About ${name}.`, developers: [{ name: 'Studio' }], publishers: [] },
  release: { steam_release_date: 1_500_000_000 },
  tags: [{ tagid: 492, weight: 100 }, { tagid: 19, weight: 90 }],
  categories: { supported_player_categoryids: [2] }
})

/** A Steam that knows these games, and nothing about the real one. */
function fakeSteam(items: ReturnType<typeof item>[]) {
  const asked: string[] = []
  const state = { offline: false }
  const system: System = {
    run: async () => '',
    sleep: async () => undefined,
    fetch: async (address) => {
      if (state.offline) throw new Error('offline')
      const url = new URL(address)
      if (url.pathname.includes('GetTagList')) return Response.json({ response: { tags: [{ tagid: 19, name: 'Action' }] } })
      const input = JSON.parse(url.searchParams.get('input_json')!) as { search_term?: string; ids?: { appid: number }[] }
      asked.push(input.search_term ?? `#${input.ids![0]!.appid}`)
      const found = items.filter(({ id, name }) => (input.ids ? input.ids.some(({ appid }) => appid === id) : name.toLowerCase().includes(input.search_term!.toLowerCase())))
      return Response.json({ response: { store_items: found } })
    }
  }
  return { search: new SteamSearch(system), asked, state }
}

describe('programs on this PC', () => {
  let root: string
  let chosen: string | undefined
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'added-'))
    chosen = undefined
  })
  // The size of a folder is saved in the background.
  afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

  const file = async (path: string, content = 'x'): Promise<string> => {
    const full = win32.join(root, path)
    await mkdir(win32.dirname(full), { recursive: true })
    await writeFile(full, content)
    return full
  }
  const open = (steam: ReturnType<typeof fakeSteam>) => AddedGames.open({ file: openStore(root).added, choose: async () => chosen, search: steam.search, now: () => new Date('2026-01-01T00:00:00Z') })
  const pick = async (games: AddedGames, others: Game[] = []) => {
    const result = await games.pick(others)
    if (!result.ok || !result.picked) throw new Error('Nothing was picked.')
    return result.picked
  }

  it('learns the release date of a game that was added without one, and asks only once', async () => {
    const steam = fakeSteam([item(1, 'Hades II')])
    chosen = await file('Hades II\\Hades2.exe')
    await openStore(root).added.save([{ id: 'other:a', store: 'other' as const, storeGameId: 'a', title: 'Hades II', access: 'local' as const, launch: { exe: chosen, steamAppId: '1' } }])
    const games = await open(steam)
    await games.learnDates()
    expect(games.games[0]).toMatchObject({ title: 'Hades II', released: '2017-07-14' })
    await games.learnDates()
    expect(steam.asked).toEqual(['#1'])
  })

  it('reads what a program says about itself, and stays calm about other files', async () => {
    expect((await readExeInfo(process.execPath)).product).toBe('Node.js')
    expect(await readExeInfo(await file('a.exe', 'MZ nothing here'))).toEqual({})
    expect(await readExeInfo(await file('b.exe', ''))).toEqual({})
    expect(await readExeInfo(win32.join(root, 'missing.exe'))).toEqual({})
  })

  it('finds the title in the files beside a program', async () => {
    const exe = await file('Hades II v1.0\\x64\\Hades2.exe')
    expect((await findClues(exe)).titles).toEqual(['Hades II', 'Hades 2'])
    await file('Hades II v1.0\\steam_appid.txt', '1145350\n')
    await file('Hades II v1.0\\goggame-2.info', JSON.stringify({ gameId: '2', rootGameId: '1', name: 'Soundtrack' }))
    await file('Hades II v1.0\\goggame-1.info', JSON.stringify({ gameId: '1', rootGameId: '1', name: 'Hades II™' }))
    expect(await findClues(exe)).toEqual({ titles: ['Hades II', 'Hades 2'], steamAppId: '1145350' })
  })

  it('skips the names of engines and the test number of Steam', async () => {
    const exe = win32.join(root, 'Tiny Quest', 'game.exe')
    await mkdir(win32.dirname(exe))
    await copyFile(process.execPath, exe)
    await file('Tiny Quest\\steam_appid.txt', '480')
    await file('Tiny Quest\\game_Data\\app.info', 'DefaultCompany\nMy project')
    const { titles, steamAppId } = await findClues(exe)
    expect(titles).toContain('Tiny Quest')
    expect(titles).not.toContain('My project')
    expect(titles).not.toContain('game')
    expect(steamAppId).toBeUndefined()
  })

  it('adds an exact match with its details, and finds it again after a restart', async () => {
    const steam = fakeSteam([item(1, 'Hades II'), item(2, 'Hades'), item(3, 'Hades II Soundtrack', 11)])
    const games = await open(steam)
    chosen = await file('Hades II\\Hades2.exe')
    const picked = await pick(games)
    expect(picked).toMatchObject({ title: 'Hades II', sure: true, file: 'Hades2.exe', options: [{ appId: '1', title: 'Hades II', year: 2017, company: 'Studio' }] })
    expect(games.games).toEqual([])
    const added = await games.add(picked.token, 'Hades 2 (mine)', '1')
    expect(added).toMatchObject({ ok: true })
    const [game] = (await open(steam)).games
    expect(game).toMatchObject({ store: 'other', title: 'Hades 2 (mine)', installed: true, access: 'local', kind: 'game', description: 'About Hades II.', genres: ['Action'], indie: true, modes: ['single'], launch: { exe: chosen, steamAppId: '1' } })
    expect(game!.coverUrl).toMatch(/^https:\/\/.*\/1\/cover\.jpg$/)
    // Once per program, and a token works once.
    expect(await games.pick([])).toEqual({ ok: false, error: 'Hades 2 (mine) is already in your library.' })
    expect((await games.add(picked.token, 'Again')).ok).toBe(false)
  })

  it('offers what is close without choosing it, and takes a name alone', async () => {
    const steam = fakeSteam([item(1, 'Tiny Quest Deluxe')])
    const games = await open(steam)
    chosen = await file('Tiny Quest\\tq.exe')
    const picked = await pick(games)
    expect(picked).toMatchObject({ title: 'Tiny Quest', sure: false, options: [{ appId: '1' }] })
    expect((await games.add(picked.token, 'Tiny Quest')).ok).toBe(true)
    expect(games.games[0]).toMatchObject({ title: 'Tiny Quest', kind: 'game' })
    expect(games.games[0]!.coverUrl).toBeUndefined()
  })

  it('works without an answer from Steam, but never adds a cover that is missing', async () => {
    const steam = fakeSteam([item(1, 'Tiny Quest')])
    steam.state.offline = true
    const games = await open(steam)
    chosen = await file('Tiny Quest\\tq.exe')
    const picked = await pick(games)
    expect(picked).toMatchObject({ title: 'Tiny Quest', offline: true, options: [] })
    expect((await games.find('Tiny Quest')).ok).toBe(false)
    expect((await games.add(picked.token, 'Tiny Quest', '1')).ok).toBe(false)
    expect(games.games).toEqual([])
    expect((await games.add(picked.token, 'Tiny Quest')).ok).toBe(true)
  })

  it('says when a store has the game already, and does nothing when the user changes their mind', async () => {
    const games = await open(fakeSteam([]))
    expect(await games.pick([])).toEqual({ ok: true })
    chosen = 'C:\\thing.bat'
    expect((await games.pick([])).ok).toBe(false)
    chosen = await file('Owned\\bin\\o.exe')
    const owned = { id: 'steam:5', store: 'steam', installPath: win32.join(root, 'owned') } as Game
    expect((await pick(games, [owned])).already).toBe('steam:5')
    expect((await pick(games, [{ ...owned, installPath: win32.join(root, 'own') }])).already).toBeUndefined()
  })

  it('changes, moves and removes a game, and knows the same program again', async () => {
    const steam = fakeSteam([item(1, 'One'), item(2, 'Two')])
    const games = await open(steam)
    games.onChange = vi.fn()
    const first = (chosen = await file('One\\one.exe'))
    const added = await games.add((await pick(games)).token, 'One', '1')
    if (!added.ok) throw new Error(added.error)
    expect(await games.edit(added.id, 'Second', '2')).toEqual({ ok: true })
    expect(games.games[0]).toMatchObject({ id: added.id, title: 'Second', description: 'About Two.', launch: { exe: first, steamAppId: '2' } })
    steam.state.offline = true
    expect(await games.edit(added.id, 'Renamed', '2')).toEqual({ ok: true })
    expect(games.games[0]).toMatchObject({ title: 'Renamed', description: 'About Two.' })

    await rm(first)
    await games.refresh()
    expect(games.games[0]!.installed).toBe(false)
    chosen = await file('Moved\\one.exe')
    expect(await games.locate(added.id)).toEqual({ ok: true })
    expect(games.games[0]).toMatchObject({ id: added.id, installed: true, installPath: win32.join(root, 'Moved'), launch: { exe: chosen, steamAppId: '2' } })

    expect(await games.edit(added.id, 'Plain')).toEqual({ ok: true })
    expect(games.games[0]!.coverUrl).toBeUndefined()
    expect(await games.remove(added.id)).toEqual({ ok: true })
    expect(games.games).toEqual([])
    chosen = await file('One\\one.exe')
    expect(await games.add((await pick(games)).token, 'One')).toEqual({ ok: true, id: added.id })
    expect((await games.edit('other:none', 'x')).ok).toBe(false)
  })

  it('recognises the running program, also in a folder that others share', async () => {
    const own = await file('Tiny Quest\\launcher.exe')
    await file('Tiny Quest\\bin\\tiny.exe')
    const files = await findGameFiles({ store: 'other', installPath: win32.join(root, 'Tiny Quest'), launch: { exe: own } })
    expect(files.programs.sort()).toEqual(['launcher.exe', 'tiny.exe'])
    const alone = await findGameFiles({ store: 'other', installPath: 'F:\\Games', launch: { exe: 'F:\\Games\\Tiny.exe' } })
    expect(alone.programs).toEqual(['Tiny.exe'])
    expect(belongsTo(alone, { pid: 1, name: 'Tiny.exe', path: 'F:\\Games\\Tiny.exe' })).toBe(true)
    expect(belongsTo(alone, { pid: 1, name: 'Other.exe', path: 'F:\\Games\\Other.exe' })).toBe(false)
  })
})
