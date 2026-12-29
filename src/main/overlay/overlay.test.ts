import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_OVERLAY, layoutOf, showOnly, type GroupId, type Metric, type OverlayConfig } from '../../shared/overlay'
import { Overlay, type OverlayOptions } from './overlay'
import { offsetIn, placeOverlay } from './place'
import { parseNews, type End, type GpuReading, type Sources } from './sources'

type OnEnd = (end: End) => void

describe('placeOverlay', () => {
  const screen = { x: 100, y: 0, width: 1000, height: 500 }
  const at = (spot: OverlayConfig['spot'], width = 200) => { const { x, y } = placeOverlay({ spot, marginX: 10, marginY: 20 }, { width, height: 100 }, screen); return [x, y] }
  it('goes to its corner or side, inside the screen', () => {
    expect([at('topLeft'), at('top'), at('right'), at('bottomRight')]).toEqual([[110, 20], [500, 20], [890, 200], [890, 380]])
    expect(at('bottomRight', 3000)[0]).toBe(100)
  })
})

it('leaves the content of a wider window at its side', () => {
  expect([offsetIn('topLeft', 400, 449), offsetIn('top', 400, 449), offsetIn('right', 400, 449), offsetIn('bottomRight', 500, 449)]).toEqual([0, 24, 49, 0])
})

describe('Overlay', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const LOOK = layoutOf(DEFAULT_OVERLAY)
  const NVIDIA_CARD = 'card 10de 1 0 0'
  const setUp = ({ config = DEFAULT_OVERLAY, register = true, games = undefined as OverlayOptions['games'] } = {}) => {
    const current = { config }
    const window = { configure: vi.fn(), close: vi.fn() }
    const openPreview = vi.fn(() => window)
    const hear = {} as { frame(line: string): void; recorderEnds: OnEnd; helperEnds: OnEnd; gpu(reading: GpuReading): void; line(line: string): void }
    const stop = vi.fn(async () => undefined)
    const tell = vi.fn<(order: string) => void>()
    /** The lines that RivaTuner got, without the codes for the look. Empty: none. */
    const drawn = () => tell.mock.calls.flatMap(([order]) => (order.startsWith('draw ') ? [order === 'draw -' ? '' : Buffer.from(order.slice(5), 'base64').toString().replace(/<[^>]*>|\x08/g, '').replace(/ +/g, ' ').trim()] : []))
    const presentmon = vi.fn<Sources['presentmon']>((onLine, onEnd) => { hear.frame = onLine; hear.recorderEnds = onEnd; return { stop } })
    const nvidia = vi.fn<Sources['nvidia']>((_card, onReading) => { hear.gpu = onReading; return { stop } })
    const shortcuts = { register: vi.fn((_key: string, _run: () => void) => register), unregister: vi.fn() }
    const onSwitch = vi.fn()
    const overlay = new Overlay({
      onSwitch, config: () => current.config, openPreview, scaleAt: () => 1, shortcuts, games,
      sources: {
        helper: (onNews, onEnd, onStart) => { hear.line = (line) => { const news = parseNews(line); if (news) onNews(news) }; hear.helperEnds = onEnd; onStart({ tell }); return { stop } },
        presentmon,
        nvidia
      }
    })
    return { overlay, onSwitch, window, openPreview, drawn, presentmon, hear, stop, tell, nvidia, shortcuts, current }
  }
  const front = (pid: number, full = true): string => `front ${pid} ${full ? 1 : 0} 0 0 100 100`
  const showing = (show: Partial<Record<GroupId, Metric[]>>, more: Partial<OverlayConfig> = {}): OverlayConfig => ({ ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_OVERLAY.groups, show), ...more })

  /** Its frames as RivaTuner shares them, for this long. */
  const play = async (hear: { line(line: string): void }, ms: number, pid = 7, name = 'Game.exe') => {
    for (let at = 0; at < ms; at += 100) {
      hear.line(`rt ${pid} ${Array(10).fill(10_000).join(' ')}|${name}`)
      await vi.advanceTimersByTimeAsync(100)
    }
  }

  it('shows a preview without a game in a window, and measures nothing', async () => {
    const { overlay, window, openPreview, stop, shortcuts } = setUp()
    overlay.update()
    overlay.preview(LOOK)
    await vi.advanceTimersByTimeAsync(600)
    expect(overlay.state).toEqual({ on: false, preview: true })
    expect(window.configure.mock.calls).toEqual([[DEFAULT_OVERLAY]])
    expect(vi.getTimerCount()).toBe(0)
    shortcuts.register.mock.calls[0]![1]()
    expect(overlay.state).toEqual({ on: false })
    expect(openPreview).toHaveBeenCalledTimes(1)
    expect(window.close).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
  })

  it('previews a look that is not saved, and leaves the saved one for games', async () => {
    const { overlay, window, drawn, hear } = setUp({ config: showing({ fps: ['fps'] }) })
    const draft = layoutOf(showing({ cpu: ['cpu'] }))
    overlay.show(true)
    overlay.preview(LOOK)
    overlay.changePreview(draft)
    expect(window.configure).toHaveBeenLastCalledWith({ ...DEFAULT_OVERLAY, ...draft })
    await vi.advanceTimersByTimeAsync(100)
    hear.line(front(7))
    await play(hear, 1000)
    expect(overlay.state).toMatchObject({ on: true, program: 'Game.exe' })
    expect(overlay.state.preview).toBeUndefined()
    expect(drawn().filter(Boolean).every((line) => line.startsWith('FPS'))).toBe(true)
    // A change that was still on its way.
    overlay.changePreview(draft)
    expect(overlay.state.preview).toBeUndefined()
    // Asked for during the game, it shows there.
    overlay.preview(draft)
    expect(drawn().at(-1)).toBe('CPU: 38%')
    await play(hear, 500)
    expect(drawn().at(-1)).toBe('CPU: 38%')
    overlay.preview()
    expect(drawn().at(-1)).toBe('FPS: 100')
    await overlay.close()
  })

  it('tells the list of games what shows, and forgets it when it goes off', async () => {
    const games = { state: { riva: 'open' as const }, hear: vi.fn(), look: vi.fn<NonNullable<OverlayOptions['games']>['look']>(), forget: vi.fn() }
    const { overlay, hear } = setUp({ games })
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    hear.line('apps 1|7 10007 C:\\Game.exe')
    expect(games.hear).toHaveBeenCalledTimes(1)
    hear.line(front(7))
    await play(hear, 1000)
    expect(games.look.mock.lastCall![0]).toMatchObject({ target: 7, drawing: false })
    hear.line('drawn 1')
    await play(hear, 1000)
    const scene = games.look.mock.lastCall![0]
    expect([scene.drawing, scene.draws(7), scene.draws(8)]).toEqual([true, true, false])
    expect(overlay.state.riva).toBe('open')
    games.forget.mockClear()
    overlay.show(false)
    expect(games.forget).toHaveBeenCalled()
    await overlay.close()
  })

  it('never has a window while there is a game, also for a preview', async () => {
    const { overlay, window, openPreview, drawn, hear } = setUp({ config: showing({ fps: ['fps'] }) })
    const look = layoutOf(showing({ fps: ['fps'] }))
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    hear.line(front(7))
    await play(hear, 1000)
    expect(drawn().at(-1)).toBe('FPS: 100')
    expect(openPreview).not.toHaveBeenCalled()
    overlay.preview(look)
    expect(drawn().at(-1)).toBe('FPS: 118')
    await play(hear, 500)
    overlay.preview()
    expect(drawn().at(-1)).toBe('FPS: 100')
    expect(openPreview).not.toHaveBeenCalled()
    hear.line('front -')
    await vi.advanceTimersByTimeAsync(3000)
    overlay.preview(look)
    expect(openPreview).toHaveBeenCalledTimes(1)
    hear.line(front(7))
    await play(hear, 500)
    expect(window.close).toHaveBeenCalledTimes(1)
    await overlay.close()
  })

  it('says when the user turns it on or off, but not when the app closes', async () => {
    const { overlay, onSwitch, shortcuts } = setUp()
    overlay.update()
    overlay.preview(LOOK)
    overlay.preview()
    expect(onSwitch).not.toHaveBeenCalled()
    const press = shortcuts.register.mock.calls[0]![1]
    press()
    press()
    overlay.show(true)
    overlay.show(true)
    await overlay.close()
    expect(onSwitch.mock.calls).toEqual([[true], [false], [true]])
  })

  it('runs nothing until it is on, and ends everything after', async () => {
    const { overlay, hear, stop, shortcuts } = setUp()
    overlay.update()
    expect(shortcuts.register).toHaveBeenCalledWith('Control+Shift+F9', expect.any(Function))
    expect(overlay.state).toEqual({ on: false })
    shortcuts.register.mock.calls[0]![1]()
    await vi.advanceTimersByTimeAsync(100)
    hear.line(front(7))
    hear.line(NVIDIA_CARD)
    await play(hear, 1000)
    expect(overlay.state).toMatchObject({ on: true, program: 'Game.exe' })
    shortcuts.register.mock.calls[0]![1]()
    await overlay.close()
    // The helper, PresentMon and NVIDIA's tool.
    expect(stop).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('runs the measuring programs only during a game, and only for numbers that show', async () => {
    const { overlay, presentmon, nvidia, stop, hear, current, tell } = setUp({ config: showing({ fps: ['fps', 'low'], cpu: ['cpu'] }) })
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    hear.line(NVIDIA_CARD)
    hear.line(front(7))
    await play(hear, 1500)
    expect(overlay.state.program).toBe('Game.exe')
    expect([presentmon, nvidia].map(({ mock }) => mock.calls.length)).toEqual([0, 0])
    expect(tell).not.toHaveBeenCalledWith('cards 1')
    current.config = DEFAULT_OVERLAY
    overlay.update()
    await play(hear, 1500)
    expect([presentmon, nvidia].map(({ mock }) => mock.calls.length)).toEqual([1, 1])
    current.config = showing({ latency: ['latency'] })
    overlay.update()
    await play(hear, 1500)
    expect(stop).toHaveBeenCalledTimes(1)
    hear.line('front -')
    await vi.advanceTimersByTimeAsync(4000)
    expect(overlay.state.program).toBeUndefined()
    expect(stop).toHaveBeenCalledTimes(2)
    hear.line(front(7))
    await play(hear, 1500)
    expect([presentmon, nvidia].map(({ mock }) => mock.calls.length)).toEqual([2, 1])
    await overlay.close()
  })

  it('never records for the frame rate, the 1% low, and the use of the graphics card and the processor', async () => {
    const { overlay, presentmon, hear } = setUp({ config: showing({ fps: ['fps', 'low', 'frameTime'], gpu: ['gpu', 'gpuTemp', 'gpuPower', 'gpuClock', 'gpuFan'], vram: ['gpuMemory'], cpu: ['cpu', 'cpuTemp', 'cpuCore'], ram: ['memory'], time: ['time', 'session'] }) })
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    hear.line(`program 7 ${Date.now()}|D:\\Games\\Game.exe`)
    hear.line(front(7))
    await vi.advanceTimersByTimeAsync(3000)
    await play(hear, 3000)
    expect(overlay.state.program).toBe('Game.exe')
    expect(presentmon).not.toHaveBeenCalled()
    await overlay.close()
  })

  it('records from the moment that a game opens, before RivaTuner is in it, and goes on without a break', async () => {
    const { overlay, presentmon, hear, stop } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(presentmon).not.toHaveBeenCalled()
    hear.line(`program 7 ${Date.now()}|D:\\Games\\Game.exe`)
    hear.line(front(7))
    await vi.advanceTimersByTimeAsync(600)
    expect(overlay.state.program).toBeUndefined()
    expect(presentmon).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(14_000)
    await play(hear, 10_000)
    expect(overlay.state.program).toBe('Game.exe')
    expect(presentmon).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
    hear.line('front -')
    await vi.advanceTimersByTimeAsync(2000)
    expect(stop).toHaveBeenCalledTimes(1)
    await overlay.close()
  })

  it('does not go on recording for a program that turns out to be no game, or was open for long', async () => {
    const { overlay, presentmon, hear, stop } = setUp()
    const open = (pid: number, age: number, name: string) => { hear.line(`program ${pid} ${Date.now() - age}|C:\\${name}`); hear.line(front(pid)) }
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    open(5, 0, 'chrome.exe')
    await vi.advanceTimersByTimeAsync(1000)
    open(6, 60_000, 'Slides.exe')
    await vi.advanceTimersByTimeAsync(1000)
    expect(presentmon).not.toHaveBeenCalled()
    open(7, 0, 'Slides.exe')
    await vi.advanceTimersByTimeAsync(10_000)
    expect([presentmon, stop].map(({ mock }) => mock.calls.length)).toEqual([1, 0])
    await vi.advanceTimersByTimeAsync(15_000)
    expect([presentmon, stop].map(({ mock }) => mock.calls.length)).toEqual([1, 1])
    await overlay.close()
  })

  it('follows the work of the graphics card only while its time per frame shows', async () => {
    const { overlay, presentmon, hear, current } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    hear.line(front(7))
    await play(hear, 1000)
    current.config = showing({ latency: ['latency'], gpu: ['gpuTime'] })
    overlay.update()
    await play(hear, 1000)
    expect(presentmon.mock.calls.map(([, , gpuTime]) => gpuTime)).toEqual([false, true])
    await overlay.close()
  })

  it('appears for a game that fills the screen, and stays while the user is elsewhere', async () => {
    const { overlay, drawn, hear } = setUp({ config: showing({ fps: ['fps'], gpu: ['gpu'], cpu: ['cpuTemp'] }) })
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(drawn()).toEqual([''])
    hear.line(front(7))
    hear.line(NVIDIA_CARD)
    hear.line('heat hwinfo 57.5')
    await play(hear, 600)
    hear.gpu({ use: 90 })
    await play(hear, 500)
    expect(overlay.state).toMatchObject({ on: true, program: 'Game.exe' })
    expect(drawn().at(-1)).toBe('FPS: 100 | GPU: 90% | CPU: 58°C')
    hear.line(front(9, false))
    await play(hear, 500)
    expect(drawn().at(-1)).not.toBe('')
    await vi.advanceTimersByTimeAsync(3000)
    expect(drawn().at(-1)).toBe('')
    await overlay.close()
  })

  it('says when RivaTuner is not in the game, or does not take the line', async () => {
    const { overlay, hear, presentmon } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    hear.line('program 5 1000|C:\\Browser\\chrome.exe')
    hear.line(front(5))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(overlay.state.sources!.frames).toEqual({ state: 'waiting' })
    hear.line('program 7 1000|D:\\Games\\Game.exe')
    hear.line(front(7))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(overlay.state.sources!.frames).toEqual({ state: 'waiting' })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(overlay.state.sources!.frames).toEqual({ state: 'none' })
    expect(presentmon).not.toHaveBeenCalled()
    await play(hear, 3000)
    expect(overlay.state.sources!.frames).toEqual({ state: 'ok', from: 'rivatuner' })
    hear.line('drawn 0')
    await play(hear, 500)
    expect(overlay.state.problem).toContain('RivaTuner')
    hear.line('drawn 1')
    await play(hear, 500)
    expect(overlay.state.problem).toBeUndefined()
    await overlay.close()
  })

  it('shows new numbers as often as the user chose', async () => {
    const { overlay, drawn, hear, current } = setUp({ config: showing({ cpu: ['cpuTemp'] }) })
    let heat = 0
    const count = async (refresh: number) => {
      current.config = { ...current.config, refresh }
      overlay.update()
      const go = async (ms: number) => { for (let at = 0; at < ms; at += 50) { hear.line(`heat coretemp ${heat++ % 80}`); if (at % 100 === 0) hear.line('rt 7 10000 10000|Game.exe'); await vi.advanceTimersByTimeAsync(50) } }
      await go(2000)
      const before = drawn().length
      await go(4000)
      return drawn().length - before
    }
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    hear.line(front(7))
    expect([await count(100), await count(250), await count(1000), await count(2000)]).toEqual([40, 16, 4, 2])
    await overlay.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('takes a program in a window only when asked, and never a browser', async () => {
    const { overlay, hear, current } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(600)
    hear.line(front(7, false))
    await play(hear, 500)
    expect(overlay.state.program).toBeUndefined()
    current.config = { ...DEFAULT_OVERLAY, windowed: true }
    await play(hear, 500)
    expect(overlay.state.program).toBe('Game.exe')
    hear.line(front(8))
    hear.line('rt 8 10000|chrome.exe')
    await play(hear, 500)
    expect(overlay.state.program).toBe('Game.exe')
    await overlay.close()
  })

  it('tells the helper what to look for, also after it started again', async () => {
    const { overlay, hear, tell, nvidia, stop } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(tell.mock.calls.flat()).toEqual(expect.arrayContaining(['game 0', 'cards 0', 'pace 250']))
    hear.line(NVIDIA_CARD)
    hear.line(front(7))
    await play(hear, 300)
    expect(tell.mock.calls.flat()).toEqual(expect.arrayContaining(['game 7', 'cards 1', 'pace 100']))
    hear.gpu({ use: 90 })
    await play(hear, 600)
    expect(tell.mock.calls.flat().filter((order) => order.startsWith('cards')).at(-1)).toBe('cards 0')
    hear.line(NVIDIA_CARD)
    expect(nvidia).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
    hear.line('card 1002 3 0 0')
    expect(nvidia).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledTimes(1)
    await overlay.close()
  })

  it('says where each number comes from, and only when that has lasted', async () => {
    const { overlay, hear } = setUp()
    const news = vi.fn()
    overlay.onChange = news
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(overlay.state.sources).toEqual({ frames: { state: 'waiting' }, latency: { state: 'waiting' }, gpu: { state: 'waiting' }, cpuHeat: { state: 'waiting' } })
    hear.line('heat -')
    await vi.advanceTimersByTimeAsync(3000)
    expect(overlay.state.sources).toMatchObject({ frames: { state: 'waiting' }, latency: { state: 'waiting' }, cpuHeat: { state: 'none' } })
    news.mockClear()
    for (let i = 0; i < 40; i++) {
      hear.line('reflex 7 0 1000000 1002000 1006000 5000')
      hear.line(front(7))
      hear.line('gpu windows 50 60 - 2000 - 900')
      await play(hear, 100)
    }
    expect(overlay.state.sources).toEqual({ frames: { state: 'ok', from: 'rivatuner' }, latency: { state: 'limited', from: 'reflex' }, gpu: { state: 'limited', from: 'windows' }, cpuHeat: { state: 'none' } })
    // The game, and the news of the sources in one or two goes.
    expect(news.mock.calls.length).toBeLessThanOrEqual(4)
    expect(overlay.state.problem).toBeUndefined()
    await overlay.close()
    expect(overlay.state.sources).toBeUndefined()
  })

  it('stays on a game that freezes in front, and leaves it when something else is in front', async () => {
    const { overlay, hear } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    hear.line('rt 7 5000 5000|Game.exe')
    hear.line(front(7))
    await vi.advanceTimersByTimeAsync(5000)
    expect(overlay.state.program).toBe('Game.exe')
    hear.line(front(8))
    await vi.advanceTimersByTimeAsync(600)
    expect(overlay.state.program).toBeUndefined()
    await overlay.close()
  })

  it('says when another program has the shortcut, and takes it once it is free', () => {
    const taken = setUp({ register: false })
    taken.overlay.update()
    taken.overlay.update()
    expect(taken.overlay.state.problem).toContain('used by another program')
    taken.shortcuts.register.mockReturnValue(true)
    taken.overlay.update()
    expect(taken.overlay.state.problem).toBeUndefined()
    const { calls } = taken.shortcuts.register.mock
    calls.at(-1)![1]()
    expect(taken.overlay.state.on).toBe(true)
    taken.overlay.update()
    expect(calls).toHaveLength(3)
    void taken.overlay.close()
  })

  it('changes and removes the shortcut with the settings', () => {
    const { overlay, shortcuts, current } = setUp()
    overlay.update()
    current.config = { ...DEFAULT_OVERLAY, shortcut: 'Alt+P' }
    overlay.update()
    expect(shortcuts.unregister).toHaveBeenLastCalledWith('Control+Shift+F9')
    expect(shortcuts.register).toHaveBeenLastCalledWith('Alt+P', expect.any(Function))
    current.config = { ...current.config, enabled: false }
    overlay.update()
    expect(shortcuts.unregister).toHaveBeenLastCalledWith('Alt+P')
  })
})
