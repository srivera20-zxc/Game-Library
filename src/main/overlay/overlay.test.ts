import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_OVERLAY, EXAMPLE, showOnly, type GroupId, type Metric, type OverlayConfig, type Sample } from '../../shared/overlay'
import { HEAD, row } from './fixtures'
import { Overlay } from './overlay'
import { offsetIn, placeOverlay, roomFor } from './place'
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

describe('roomFor', () => {
  it('keeps the width of the window while the numbers change a little', () => {
    const first = roomFor(400, 1920)
    expect(first).toBe(448)
    expect([roomFor(440, 1920, first), roomFor(380, 1920, first)]).toEqual([448, 448])
    expect([roomFor(460, 1920, first), roomFor(100, 1920, first)]).toEqual([508, 160])
  })
  it('stays inside the screen, unless the content does not', () => {
    expect([roomFor(1900, 1920), roomFor(2000, 1920), roomFor(1000, 1100, 1200)]).toEqual([1920, 2000, 1048])
  })
  it('leaves the content at its side', () => {
    expect([offsetIn('topLeft', 400, 449), offsetIn('top', 400, 449), offsetIn('right', 400, 449), offsetIn('bottomRight', 500, 449)]).toEqual([0, 24, 49, 0])
  })
})

describe('Overlay', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const NVIDIA_CARD = 'card 10de 1 0 0'
  const setUp = ({ config = DEFAULT_OVERLAY, register = true } = {}) => {
    const current = { config }
    const window = { handle: 42, configure: vi.fn(), sample: vi.fn<(sample: Sample) => void>(), setVisible: vi.fn(), raise: vi.fn(), close: vi.fn() }
    const hear = {} as { frame(line: string): void; recorderEnds: OnEnd; helperEnds: OnEnd; gpu(reading: GpuReading): void; line(line: string): void }
    const stop = vi.fn(async () => undefined)
    const tell = vi.fn()
    const nvidia = vi.fn<Sources['nvidia']>((_card, onReading) => { hear.gpu = onReading; return { stop } })
    const shortcuts = { register: vi.fn((_key: string, _run: () => void) => register), unregister: vi.fn() }
    const onSwitch = vi.fn()
    const overlay = new Overlay({
      onSwitch, config: () => current.config, openWindow: () => window, shortcuts,
      sources: {
        helper: (onNews, onEnd, onStart) => { hear.line = (line) => { const news = parseNews(line); if (news) onNews(news) }; hear.helperEnds = onEnd; onStart({ tell }); return { stop } },
        presentmon: (onLine, onEnd) => { hear.frame = onLine; hear.recorderEnds = onEnd; return { stop } },
        nvidia
      }
    })
    return { overlay, onSwitch, window, hear, stop, tell, nvidia, shortcuts, current }
  }
  const front = (pid: number, full = true): string => `front ${pid} ${full ? 1 : 0} 0 0 100 100`
  const draw = (hear: { frame(line: string): void }, options?: Parameters<typeof row>[2], between = 10) => { if (!options?.pid) hear.frame(HEAD); for (let i = 0; i < 200; i++) hear.frame(row(i * between, between, options)) }
  const showing = (show: Partial<Record<GroupId, Metric[]>>, more: Partial<OverlayConfig> = {}): OverlayConfig => ({ ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_OVERLAY.groups, show), ...more })

  it('shows a preview without measuring anything', async () => {
    const { overlay, window, stop, shortcuts } = setUp()
    overlay.update()
    overlay.preview(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(overlay.state).toEqual({ on: false, preview: true })
    expect(window.sample.mock.calls).toEqual([[EXAMPLE]])
    expect(window.setVisible).toHaveBeenLastCalledWith(true)
    expect(vi.getTimerCount()).toBe(0)
    shortcuts.register.mock.calls[0]![1]()
    expect(overlay.state).toEqual({ on: false })
    expect(window.close).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
  })

  it('says when the user turns it on or off, but not when the app closes', async () => {
    const { overlay, onSwitch, shortcuts } = setUp()
    overlay.update()
    overlay.preview(true)
    overlay.preview(false)
    expect(onSwitch).not.toHaveBeenCalled()
    const press = shortcuts.register.mock.calls[0]![1]
    press()
    press()
    overlay.show(true)
    overlay.show(true)
    await overlay.close()
    expect(onSwitch.mock.calls).toEqual([[true], [false], [true]])
  })

  it('goes back to the real overlay after a preview', async () => {
    const { overlay, window } = setUp()
    overlay.show(true)
    overlay.preview(true)
    await vi.advanceTimersByTimeAsync(1100)
    expect(window.sample).toHaveBeenLastCalledWith(EXAMPLE)
    overlay.preview(false)
    expect(overlay.state).toMatchObject({ on: true })
    expect(overlay.state).not.toHaveProperty('preview')
    expect(window.close).not.toHaveBeenCalled()
    expect(window.sample).not.toHaveBeenLastCalledWith(EXAMPLE)
    expect(window.setVisible).toHaveBeenLastCalledWith(false)
    overlay.preview(true)
    overlay.show(false)
    expect(overlay.state).toEqual({ on: false })
    expect(window.close).toHaveBeenCalledTimes(1)
    await overlay.close()
  })

  it('runs nothing until it is on, and ends everything after', async () => {
    const { overlay, window, stop, shortcuts } = setUp()
    overlay.update()
    expect(shortcuts.register).toHaveBeenCalledWith('Control+Shift+F9', expect.any(Function))
    expect(overlay.state).toEqual({ on: false })
    shortcuts.register.mock.calls[0]![1]()
    await vi.advanceTimersByTimeAsync(600)
    expect(overlay.state.on).toBe(true)
    shortcuts.register.mock.calls[0]![1]()
    await overlay.close()
    expect(window.close).toHaveBeenCalled()
    expect(stop).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('appears for a game that fills the screen, and stays while the user is elsewhere', async () => {
    const { overlay, window, hear } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(window.setVisible).toHaveBeenLastCalledWith(false)
    draw(hear)
    hear.line(front(7))
    hear.line(NVIDIA_CARD)
    hear.gpu({ use: 90 })
    hear.line('heat hwinfo 57.5')
    await vi.advanceTimersByTimeAsync(500)
    expect(window.setVisible).toHaveBeenLastCalledWith(true)
    expect(overlay.state).toMatchObject({ on: true, program: 'Game.exe' })
    expect(window.sample.mock.lastCall![0]).toMatchObject({ values: { fps: 100, gpu: 90, cpuTemp: 57.5 }, latencyEstimated: true })
    hear.line(front(9, false))
    await vi.advanceTimersByTimeAsync(500)
    expect(window.setVisible).toHaveBeenLastCalledWith(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(window.setVisible).toHaveBeenLastCalledWith(false)
    await overlay.close()
  })

  it('goes above a game only when that covers it, and less often when that does not last', async () => {
    const { overlay, window, hear, tell } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    draw(hear)
    hear.line(front(7))
    await vi.advanceTimersByTimeAsync(500)
    expect(tell).toHaveBeenCalledWith('window 42')
    hear.line('covered 0')
    await vi.advanceTimersByTimeAsync(5000)
    expect(window.raise).not.toHaveBeenCalled()
    hear.line('covered 1')
    await vi.advanceTimersByTimeAsync(500)
    expect(window.raise).toHaveBeenCalledTimes(1)
    hear.line('covered 0')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(window.raise).toHaveBeenCalledTimes(1)
    window.raise.mockClear()
    hear.line('covered 1')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(window.raise.mock.calls.length).toBeGreaterThan(6)
    expect(window.raise.mock.calls.length).toBeLessThan(12)
    window.raise.mockClear()
    await overlay.close()
    await vi.advanceTimersByTimeAsync(11_000)
    expect(window.raise).not.toHaveBeenCalled()
  })

  it('prefers RivaTuner, and goes back to PresentMon without it', async () => {
    const { overlay, window, hear } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    draw(hear, { name: '<unknown>' })
    hear.line('rt 7 5000 5000 5000|Real.exe')
    hear.line(front(7))
    await vi.advanceTimersByTimeAsync(300)
    expect(overlay.state).toMatchObject({ on: true, program: 'Real.exe' })
    expect(window.sample.mock.lastCall![0].values).toMatchObject({ fps: 200, low: 200, latency: 21.5 })
    await vi.advanceTimersByTimeAsync(1100)
    expect(overlay.state).toMatchObject({ on: true, program: '<unknown>' })
    expect(window.sample.mock.lastCall![0].values).toMatchObject({ fps: 100 })
    await overlay.close()
  })

  it('shows new numbers as often as the user chose', async () => {
    const { overlay, window, current } = setUp()
    const count = async (refresh: number) => {
      current.config = { ...DEFAULT_OVERLAY, refresh }
      overlay.update()
      await vi.advanceTimersByTimeAsync(2000)
      window.sample.mockClear()
      await vi.advanceTimersByTimeAsync(4000)
      return window.sample.mock.calls.length
    }
    overlay.show(true)
    expect([await count(100), await count(250), await count(1000), await count(2000)]).toEqual([40, 16, 4, 2])
    await overlay.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('takes a program in a window only when asked, and never a browser', async () => {
    const { overlay, hear, current } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(600)
    draw(hear)
    hear.line(front(7, false))
    await vi.advanceTimersByTimeAsync(500)
    expect(overlay.state.program).toBeUndefined()
    current.config = { ...DEFAULT_OVERLAY, windowed: true }
    await vi.advanceTimersByTimeAsync(500)
    expect(overlay.state.program).toBe('Game.exe')
    draw(hear, { pid: 8, name: 'chrome.exe' })
    hear.line(front(8))
    await vi.advanceTimersByTimeAsync(500)
    expect(overlay.state.program).toBe('Game.exe')
    await overlay.close()
  })

  it('gives each number its own pace, and works out only what shows', async () => {
    const { overlay, window, hear } = setUp({ config: showing({ fps: ['fps'], cpu: ['cpuTemp'] }, { refresh: 100, metrics: { cpuTemp: { refresh: 1000 } } }) })
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    window.sample.mockClear()
    for (let i = 0; i < 20; i++) {
      hear.line(`heat coretemp ${50 + i}`)
      await vi.advanceTimersByTimeAsync(100)
    }
    const samples = window.sample.mock.calls.map(([{ values }]) => values)
    expect(samples).toHaveLength(20)
    expect(new Set(samples.map(({ cpuTemp }) => cpuTemp)).size).toBe(3)
    expect(Object.keys(samples.at(-1)!).sort()).toEqual(['cpuTemp', 'fps'])
    await overlay.close()
  })

  it('tells the helper what to look for, also after it started again', async () => {
    const { overlay, hear, tell, nvidia, stop } = setUp()
    overlay.show(true)
    hear.line?.('')
    await vi.advanceTimersByTimeAsync(600)
    expect(tell.mock.calls.flat()).toEqual(expect.arrayContaining(['game 0', 'cards 1', 'pace 250']))
    draw(hear)
    hear.line(NVIDIA_CARD)
    hear.gpu({ use: 90 })
    hear.line(front(7))
    await vi.advanceTimersByTimeAsync(300)
    expect(tell.mock.calls.flat()).toEqual(expect.arrayContaining(['game 7', 'cards 0', 'pace 100']))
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
    hear.recorderEnds('denied')
    hear.line('heat -')
    await vi.advanceTimersByTimeAsync(3000)
    expect(overlay.state.sources).toMatchObject({ frames: { state: 'waiting' }, latency: { state: 'waiting' }, cpuHeat: { state: 'none' } })
    news.mockClear()
    for (let i = 0; i < 40; i++) {
      hear.line('rt 7 5000 5000|Game.exe')
      hear.line('reflex 7 0 1000000 1002000 1006000 5000')
      hear.line(front(7))
      hear.line('gpu windows 50 60 - 2000 - 900')
      await vi.advanceTimersByTimeAsync(100)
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
