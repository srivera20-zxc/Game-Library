import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_OVERLAY, EXAMPLE, type OverlayConfig, type Sample } from '../../shared/overlay'
import { FrameReader, RivaReader } from './frames'
import { Overlay } from './overlay'
import { placeOverlay } from './place'
import { parseFront, parseGpu, parseHeat, parseRiva, PcMeter, type GpuReading, type FrontWindow, type Hears } from './sources'

const HEAD = 'Application,ProcessID,SwapChainAddress,TimeInMs,MsBetweenDisplayChange,MsUntilDisplayed,MsPCLatency,CPUStartTimeInMs,MsCPUBusy,MsGPUBusy'
const row = (at: number, between: number, { pid = 7, name = 'Game.exe', chain = '0x1', latency = 'NA' } = {}) => `${name},${pid},${chain},${at},${between},10,${latency},${at - 9},4,6`

describe('FrameReader', () => {
  it('works out frame rate, 1% low, and an estimated latency', () => {
    const reader = new FrameReader(() => 0)
    reader.hear(HEAD)
    for (let i = 0; i < 200; i++) reader.hear(row(i * 10, i === 150 || i === 50 ? 50 : 10))
    const stats = reader.stats(7)!
    expect(stats.fps).toBeCloseTo(1000 / ((50 * 10 + 50) / 51), 0)
    expect(stats.low).toBe(100)
    expect(stats).toMatchObject({ latency: 19, latencyEstimated: true, gpuTime: 6, cpuTime: 4 })
  })

  it('counts the slowest frame in a hundred', () => {
    const reader = new FrameReader(() => 0)
    reader.hear(HEAD)
    for (let i = 0; i < 100; i++) reader.hear(row(i * 10, i < 2 ? 50 : 10))
    expect(reader.stats(7)!.low).toBe(20)
  })

  it('prefers the latency that the game reports', () => {
    const reader = new FrameReader(() => 0)
    for (const line of [HEAD, row(10, 10), row(20, 10, { latency: '31.5' })]) reader.hear(line)
    expect(reader.stats(7)).toMatchObject({ latency: 31.5 })
    expect(reader.stats(7)).not.toHaveProperty('latencyEstimated')
  })

  it('keeps programs and their drawing surfaces apart, and copes with a comma in a name', () => {
    const reader = new FrameReader(() => 0)
    reader.hear(HEAD)
    for (let i = 0; i < 10; i++) reader.hear(row(i * 10, 10, { name: 'A, B.exe' }))
    reader.hear(row(5, 100, { chain: '0x2' }))
    reader.hear(row(5, 100, { pid: 8, name: 'Other.exe' }))
    expect(reader.stats(7)!.fps).toBe(100)
    expect(reader.programOf(7)).toBe('A, B.exe')
  })

  it('forgets a program that stopped drawing', () => {
    let now = 0
    const reader = new FrameReader(() => now)
    for (const line of [HEAD, row(10, 10), row(20, 12), 'nonsense', row(30, NaN)]) reader.hear(line)
    expect(reader.stats(7)!.frameTime).toBe(11)
    now = 3000
    expect(reader.stats(7)).toBeUndefined()
  })

  it('reads nothing from a table without the columns it needs', () => {
    const reader = new FrameReader(() => 0)
    reader.hear('Application,ProcessID')
    reader.hear('Game.exe,7')
    expect(reader.programOf(7)).toBeUndefined()
  })
})

describe('RivaReader', () => {
  it('averages the last half second, and takes the 1% low from ten, or as the user chose', () => {
    let now = 0
    const reader = new RivaReader(() => now)
    reader.hear({ pid: 7, program: 'Game.exe', times: [900, ...Array<number>(500).fill(20)] })
    reader.hear({ pid: 7, program: 'Game.exe', times: Array<number>(50).fill(10) })
    expect(reader.stats(7)).toEqual({ fps: 100, low: 50, frameTime: 10 })
    reader.hear({ pid: 7, program: 'Game.exe', times: Array<number>(1000).fill(10) })
    expect(reader.stats(7)!.low).toBe(100)
    expect(reader.stats(7, { low: { seconds: 60 }, fps: { seconds: 5 } })).toEqual({ fps: 100, low: 50, frameTime: 10 })
    now = 1001
    expect(reader.stats(7)).toBeUndefined()
    expect(reader.programOf(7)).toBeUndefined()
  })
})

describe('sources', () => {
  it('reads the frames that RivaTuner shares', () => {
    expect(parseRiva('rt 42 3259 0 12000|A, B.exe\r')).toEqual({ pid: 42, program: 'A, B.exe', times: [3.259, 12] })
    expect(['rt 42|Game.exe', 'rt x 1|Game.exe', 'rt 42 5'].map(parseRiva)).toEqual([undefined, undefined, undefined])
  })

  it('reads the graphics card, also when it cannot tell everything', () => {
    expect(parseGpu('92, 66, 412.5, 2685, 10362, [N/A]')).toEqual({ use: 92, temperature: 66, power: 412.5, clock: 2685, memoryMb: 10362, fan: undefined })
    expect(parseGpu('No devices were found')).toBeUndefined()
  })

  it('reads the temperature of the processor', () => {
    expect(['cpu 57.5', 'cpu -', '42 1 0 0 1920 1080', '-'].map(parseHeat)).toEqual([57.5, undefined, false, false])
  })

  it('reads the window in front', () => {
    expect(parseFront('42 1 -1920 0 1920 1080')).toEqual({ pid: 42, full: true, x: -1920, y: 0, width: 1920, height: 1080 })
    expect(parseFront('-')).toBeUndefined()
  })

  it('compares two looks at the processor', () => {
    const times = (idle: number, user: number) => ({ model: '', speed: 0, times: { idle, user, nice: 0, sys: 0, irq: 0 } })
    const looks = [[times(0, 0), times(0, 0)], [times(50, 50), times(100, 0)]]
    const meter = new PcMeter(() => looks.shift()!)
    expect(meter.look().cpu).toBeUndefined()
    expect(meter.look()).toMatchObject({ cpu: 25, cpuCore: 50 })
  })
})

describe('placeOverlay', () => {
  const screen = { x: 100, y: 0, width: 1000, height: 500 }
  const at = (spot: OverlayConfig['spot'], width = 200) => { const { x, y } = placeOverlay({ spot, marginX: 10, marginY: 20 }, { width, height: 100 }, screen); return [x, y] }
  it('goes to its corner or side, inside the screen', () => {
    expect([at('topLeft'), at('top'), at('right'), at('bottomRight')]).toEqual([[110, 20], [500, 20], [890, 200], [890, 380]])
    expect(at('bottomRight', 3000)[0]).toBe(100)
  })
})

describe('Overlay', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const setUp = ({ config = DEFAULT_OVERLAY, program = 'pm.exe', register = true } = {}) => {
    const current = { config }
    const window = { configure: vi.fn(), sample: vi.fn<(sample: Sample) => void>(), setVisible: vi.fn(), close: vi.fn() }
    const hear = {} as { frame(line: string): void; end(): void; gpu(reading: GpuReading): void } & Hears
    const stop = vi.fn(async () => undefined)
    const shortcuts = { register: vi.fn((_key: string, _run: () => void) => register), unregister: vi.fn() }
    const overlay = new Overlay({
      config: () => current.config, openWindow: () => window, shortcuts,
      sources: {
        findPresentMon: async () => program || undefined,
        watchFrames: (_program, onLine, onEnd) => { hear.frame = onLine; hear.end = onEnd; return { stop } },
        watchGpu: (onReading) => { hear.gpu = onReading; return { stop } },
        watchFront: (hears) => { Object.assign(hear, hears); return { stop } }
      }
    })
    return { overlay, window, hear, stop, shortcuts, current }
  }
  const front = (pid: number, full = true): FrontWindow => ({ pid, full, x: 0, y: 0, width: 100, height: 100 })
  const draw = (hear: { frame(line: string): void }, options?: Parameters<typeof row>[2]) => { hear.frame(HEAD); for (let i = 0; i < 10; i++) hear.frame(row(i * 10, 10, options)) }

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

  it('goes back to the real overlay after a preview', async () => {
    const { overlay, window } = setUp()
    overlay.show(true)
    overlay.preview(true)
    await vi.advanceTimersByTimeAsync(1100)
    expect(window.sample).toHaveBeenLastCalledWith(EXAMPLE)
    overlay.preview(false)
    expect(overlay.state).toEqual({ on: true })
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
    expect(stop).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('appears for a game that fills the screen, and stays while the user is elsewhere', async () => {
    const { overlay, window, hear } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(window.setVisible).toHaveBeenLastCalledWith(false)
    draw(hear)
    hear.front(front(7))
    hear.gpu({ use: 90 })
    hear.heat(57.5)
    await vi.advanceTimersByTimeAsync(500)
    expect(window.setVisible).toHaveBeenLastCalledWith(true)
    expect(overlay.state).toEqual({ on: true, program: 'Game.exe' })
    expect(window.sample.mock.lastCall![0]).toMatchObject({ values: { fps: 100, gpu: 90, cpuTemp: 57.5 }, latencyEstimated: true })
    hear.front(front(9, false))
    await vi.advanceTimersByTimeAsync(500)
    expect(window.setVisible).toHaveBeenLastCalledWith(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(window.setVisible).toHaveBeenLastCalledWith(false)
    await overlay.close()
  })

  it('prefers RivaTuner, and goes back to PresentMon without it', async () => {
    const { overlay, window, hear } = setUp()
    overlay.show(true)
    await vi.advanceTimersByTimeAsync(100)
    draw(hear, { name: '<unknown>' })
    hear.riva({ pid: 7, program: 'Real.exe', times: [5, 5, 5] })
    hear.front(front(7))
    await vi.advanceTimersByTimeAsync(300)
    expect(overlay.state).toEqual({ on: true, program: 'Real.exe', riva: true })
    expect(window.sample.mock.lastCall![0].values).toMatchObject({ fps: 200, low: 200, frameTime: 5, latency: 19 })
    await vi.advanceTimersByTimeAsync(1100)
    expect(overlay.state).toEqual({ on: true, program: '<unknown>' })
    expect(window.sample.mock.lastCall![0].values).toMatchObject({ fps: 100 })
    await overlay.close()
  })

  it('shows new numbers as often as the user chose', async () => {
    const { overlay, window, current } = setUp()
    const count = async (refresh: number) => {
      current.config = { ...DEFAULT_OVERLAY, refresh }
      overlay.update()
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
    hear.front(front(7, false))
    await vi.advanceTimersByTimeAsync(500)
    expect(overlay.state.program).toBeUndefined()
    current.config = { ...DEFAULT_OVERLAY, windowed: true }
    await vi.advanceTimersByTimeAsync(500)
    expect(overlay.state.program).toBe('Game.exe')
    draw(hear, { pid: 8, name: 'chrome.exe' })
    hear.front(front(8))
    await vi.advanceTimersByTimeAsync(500)
    expect(overlay.state.program).toBe('Game.exe')
    await overlay.close()
  })

  it('says what is missing, and when another program has the shortcut', async () => {
    const without = setUp({ program: '' })
    without.overlay.show(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(without.overlay.state.problem).toContain('RivaTuner')
    await without.overlay.close()
    const taken = setUp({ register: false })
    taken.overlay.update()
    taken.overlay.update()
    expect(taken.overlay.state.problem).toContain('used by another program')
    expect(taken.shortcuts.register).toHaveBeenCalledTimes(1)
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
