import { describe, expect, it, vi } from 'vitest'
import type { Game } from '../../shared/types'
import { gameOf, OverlayGames, parseGameRecords, type GameRecords, type Scene } from './games'
import { parseNews, type FrontWindow, type ProfileAnswer } from './sources'

const game = (id: string, installPath: string, more: Partial<Game> = {}): Game => ({ id, title: `Game ${id}`, installed: true, installPath, ...more }) as Game
const DOTA = 'C:\\Steam\\steamapps\\common\\dota 2 beta\\game\\bin\\win64\\dota2.exe'
const D3D10 = '10006', D3D11 = '10007'

describe('gameOf', () => {
  it('finds the game by its folder or its program, and never by a folder that many share', () => {
    const games = [game('a', 'C:\\Games\\A'), game('b', 'C:\\Games\\A\\Extra\\'), game('c', 'C:\\Games\\C', { installed: false }), game('d', 'C:\\', {}), game('e', '', { installPath: undefined, launch: { exe: 'D:\\Tools\\Old.exe' } as Game['launch'] })]
    const id = (path: string) => gameOf(games, path)?.id
    expect(['c:/games/a/bin/x.exe', 'C:\\Games\\A\\extra\\x.exe', 'C:\\Games\\AB\\x.exe', 'C:\\Games\\C\\x.exe', 'd:\\tools\\OLD.exe'].map(id)).toEqual(['a', 'b', undefined, undefined, 'e'])
  })
})

describe('OverlayGames', () => {
  const setUp = async (records: GameRecords = {}) => {
    let now = 1_000_000
    let saved = records
    let answer: ProfileAnswer = { kind: 'done', was: 'new' }
    const profile = vi.fn(async () => answer)
    const openFolder = vi.fn(async () => undefined)
    const open = () => OverlayGames.open({
      file: { load: async () => saved, save: async (next) => { saved = next } },
      gameOf: (path) => (path === DOTA ? { id: 'steam:570', title: 'Dota 2', installed: true } as Game : undefined),
      profile, openFolder, onChange: () => undefined, now: () => now
    })
    const games = await open()
    /** Looks for this long. `draws`: the programs whose frames count. */
    const look = (ms: number, { target, draws = target ? [target] : [], front, drawing = target !== undefined }: Partial<Omit<Scene, 'draws'>> & { draws?: number[]; target?: number } = {}) => {
      for (let at = 0; at <= ms; at += 500) {
        games.look({ target, front: front ?? (target ? full(target) : undefined), drawing, draws: (pid) => draws.includes(pid), startedAt: () => undefined })
        now += 500
      }
    }
    const list = (...apps: string[]) => { const news = parseNews(['apps 1', ...apps].join('|')); if (news?.kind === 'apps') games.hear(news) }
    return { games, look, list, profile, openFolder, open, saved: () => saved, answers: (next: ProfileAnswer) => { answer = next } }
  }
  const full = (pid: number) => ({ pid, full: true }) as FrontWindow
  const states = (games: OverlayGames) => games.state.games?.map(({ program, state }) => `${program} ${state}`)

  it('lists the games that are open, and no other programs', async () => {
    const { games, look, list } = await setUp()
    list(`1 10000 C:\\Tools\\Launcher.exe`, `2 ${D3D11} C:\\Discord\\Discord.exe`, `3 1000a C:\\Other\\Second.exe`, `7 ${D3D11} ${DOTA}`)
    look(500, { target: 7 })
    expect(games.state).toEqual({
      riva: 'open',
      games: [
        { program: 'dota2.exe', title: 'Dota 2', gameId: 'steam:570', playing: true, api: 'DirectX 11', state: 'showing' },
        { program: 'Second.exe', title: 'Second.exe', api: 'Vulkan', state: 'showing' }
      ]
    })
    look(0, { drawing: false })
    expect(states(games)).toEqual(['Second.exe waiting', 'dota2.exe waiting'])
    games.forget()
    expect(games.state).toEqual({})
  })

  it('warns once when RivaTuner takes a game for DirectX 10, and not before it is sure', async () => {
    const { games, look, list, saved } = await setUp()
    list(`7 ${D3D10} ${DOTA}`)
    look(2000, { target: 7 })
    expect(states(games)).toEqual(['dota2.exe starting'])
    list(`7 ${D3D11} ${DOTA}`)
    look(5000, { target: 7 })
    expect(states(games)).toEqual(['dota2.exe showing'])
    expect(saved()).toEqual({})
    list(`7 ${D3D10} ${DOTA}`)
    look(3500, { target: 7 })
    expect(games.state).toMatchObject({ games: [{ state: 'doubtful', api: 'DirectX 10' }], warning: { program: 'dota2.exe', title: 'Dota 2', state: 'doubtful' } })
    // It stays when the game draws nothing for a while.
    look(1000)
    expect(states(games)).toEqual(['dota2.exe doubtful'])
    await games.answer('dota2.exe', 'told')
    look(5000, { target: 7 })
    expect(games.state.warning).toBeUndefined()
    await games.answer('DOTA2.exe', 'seen')
    look(500, { target: 7 })
    expect(states(games)).toEqual(['dota2.exe showing'])
  })

  it('gives no message for a game of 32 bits, or one that is not being played', async () => {
    const { games, look, list } = await setUp()
    list('7 6 C:\\Old\\Old.exe', `8 ${D3D10} ${DOTA}`)
    look(4000, { target: 7, draws: [7, 8] })
    expect(states(games)).toEqual(['Old.exe doubtful', 'dota2.exe doubtful'])
    expect(games.state.warning).toBeUndefined()
    look(500, { target: 8, draws: [7, 8] })
    expect(games.state.warning?.program).toBe('dota2.exe')
  })

  it('fixes a game, and sees at the next start that it worked, also after this app was closed', async () => {
    const { games, look, list, profile, open } = await setUp()
    list(`7 ${D3D10} ${DOTA}`)
    look(4000, { target: 7 })
    expect(await games.answer('dota2.exe', 'fix')).toEqual({ ok: true, note: 'Restart Dota 2 to see the overlay.' })
    expect(profile).toHaveBeenCalledWith({ change: 'fix', program: 'dota2.exe' })
    look(4000, { target: 7 })
    expect(games.state).toMatchObject({ games: [{ state: 'restart' }], fixed: [{ title: 'Dota 2', state: 'restart' }] })
    expect(games.state.warning).toBeUndefined()
    expect((await open()).state.fixed).toEqual([{ program: 'dota2.exe', title: 'Dota 2', gameId: 'steam:570', state: 'restart' }])
    list(`9 ${D3D11} ${DOTA}`)
    look(4000, { target: 9 })
    expect(games.state).toMatchObject({ games: [{ state: 'showing', fixed: true }], fixed: [{ state: 'works' }] })
    expect(await games.answer('dota2.exe', 'undo')).toMatchObject({ ok: true })
    expect(profile).toHaveBeenLastCalledWith({ change: 'undo', program: 'dota2.exe', was: 'new' })
    expect(games.state.fixed).toBeUndefined()
  })

  it('says when the fix took the overlay away, and when it did not help', async () => {
    const fixed: GameRecords = { 'dota2.exe': { program: 'dota2.exe', title: 'Dota 2', told: true, fix: { was: 'section', pid: 7, state: 'restart' } } }
    const lost = await setUp(fixed)
    lost.list(`9 - ${DOTA}`)
    lost.look(2000, { front: full(9) })
    expect(states(lost.games)).toEqual(['dota2.exe starting'])
    lost.look(20_000, { front: full(9) })
    expect(lost.games.state).toMatchObject({ games: [{ state: 'lost' }], fixed: [{ state: 'lost' }], warning: { state: 'lost' } })
    await lost.games.answer('dota2.exe', 'undo')
    // It was a real DirectX 10 game, so no new warning.
    expect(lost.saved()).toEqual({ 'dota2.exe': { program: 'dota2.exe', title: 'Dota 2', told: true, seen: true } })

    const still = await setUp(fixed)
    still.list(`9 ${D3D10} ${DOTA}`)
    still.look(4000, { target: 9 })
    expect(still.games.state).toMatchObject({ games: [{ state: 'doubtful' }], fixed: [{ state: 'still' }] })
    expect(still.games.state.warning).toBeUndefined()
  })

  it('says that RivaTuner is not in a game from the library', async () => {
    const { games, look, list } = await setUp()
    list(`9 - ${DOTA}`)
    look(20_000, { front: full(9) })
    expect(states(games)).toEqual(['dota2.exe absent'])
    list('5 - C:\\Any\\Film.exe')
    look(21_000, { front: full(5) })
    expect(games.state.games).toBeUndefined()
  })

  it('changes nothing for a game that it does not know, or when Windows did not', async () => {
    const { games, look, list, profile, openFolder, answers, saved } = await setUp()
    expect(await games.answer('other.exe', 'fix')).toMatchObject({ ok: false })
    expect(await games.answer('other.exe', 'seen')).toEqual({ ok: true })
    expect(profile).not.toHaveBeenCalled()
    list(`7 ${D3D10} ${DOTA}`)
    look(4000, { target: 7 })
    for (const kind of ['refused', 'failed', 'odd', 'closed'] as const) {
      answers({ kind })
      expect(await games.answer('dota2.exe', 'fix')).toMatchObject({ ok: false })
    }
    expect(saved()['dota2.exe']!.fix).toBeUndefined()
    const both = [games.answer('dota2.exe', 'fix'), games.answer('dota2.exe', 'fix')]
    expect((await both[1])!).toMatchObject({ ok: false, error: 'Windows is still asking about the last change.' })
    await both[0]
    answers({ kind: 'folder', path: 'C:\\RTSS\\Profiles' })
    await games.answer('dota2.exe', 'folder')
    expect(openFolder).toHaveBeenCalledWith('C:\\RTSS\\Profiles')
  })
})

it('keeps only good records', () => {
  const good = { program: 'A.exe', title: 'A', gameId: 'x', seen: true, warn: 'lost', fix: { was: 'new', pid: 4, state: 'works' } }
  expect(parseGameRecords({ 'a.exe': good, 'b.exe': { ...good, program: '..\\b.exe' }, 'c.exe': null, 'd.exe': { program: 'D.exe', title: 'D', fix: { was: 1, state: 'works' } } })).toEqual({ 'a.exe': good, 'd.exe': { program: 'D.exe', title: 'D' } })
  expect([null, [], 'x'].map(parseGameRecords)).toEqual([undefined, undefined, undefined])
})
