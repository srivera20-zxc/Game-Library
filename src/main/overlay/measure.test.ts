import { beforeEach, describe, expect, it } from 'vitest'
import type { Metric } from '../../shared/overlay'
import { HEAD, row } from './fixtures'
import { judge, type Facts } from './health'
import { Measurements } from './measure'
import { parseNews } from './sources'

const GAME = 7
let now = 0
let measured: Measurements
beforeEach(() => {
  now = 0
  measured = new Measurements(() => now)
  measured.hearFrame(HEAD)
})
const hear = (line: string): void => {
  const news = parseNews(line)
  if (news) measured.hear(news)
}
const value = (metric: Metric): number | undefined => measured.value(metric, GAME, 500)

/** Lets a game run, and says at the end what the overlay would show. `shown`, `riva` and `reflex`: frames per second by that source. */
function play(seconds: number, { shown, riva, reflex, type }: { shown?: number | ((ms: number) => number); riva?: number | ((ms: number) => number); reflex?: number; type?: (i: number) => string }) {
  const seen: boolean[] = []
  const due = { shown: now, riva: now }
  let i = 0
  const rate = (one: number | ((ms: number) => number)): number => (typeof one === 'number' ? one : one(now))
  for (const end = now + seconds * 1000; now < end; now += 100) {
    for (; shown && due.shown < now; due.shown += 1000 / rate(shown)) measured.hearFrame(row(due.shown, 1000 / rate(shown), { type: type?.(i++) }))
    const times: number[] = []
    for (; riva && due.riva < now; due.riva += 1000 / rate(riva)) times.push(Math.round(1e6 / rate(riva)))
    if (times.length > 0) hear(`rt ${GAME} ${times.join(' ')}|Game.exe`)
    if (reflex) hear(`reflex ${GAME} 0 ${1e9 + now * 1000} ${1e9 + now * 1000 + 2000} ${1e9 + now * 1000 + 6000} ${Math.round(1e6 / reflex)}`)
    if (now % 500 === 0) measured.look(GAME, new Set())
    seen.push(measured.generating)
  }
  return { fps: Math.round(value('fps') ?? 0), real: value('real') && Math.round(value('real')!), seen }
}

describe('frame generation', () => {
  it('knows a DLSS game by Reflex, when RivaTuner counts every frame', () => {
    expect(play(4, { shown: 120, riva: 120, reflex: 60 })).toMatchObject({ fps: 120, real: 60 })
    expect(play(4, { shown: 240, riva: 240, reflex: 60 })).toMatchObject({ fps: 240, real: 60 })
    expect(measured.generating).toBe(true)
  })

  it('knows it without PresentMon', () => {
    expect(play(4, { riva: 120, reflex: 60 })).toMatchObject({ fps: 120, real: 60 })
  })

  it('shows what reaches the screen when RivaTuner counts only the game\'s own frames', () => {
    expect(play(6, { shown: 120, riva: 60 })).toMatchObject({ fps: 120, real: 60 })
    expect(measured.sources.frames).toEqual({ state: 'limited', from: 'presentmon' })
  })

  it('knows AMD\'s and Intel\'s by the kind of each frame', () => {
    expect(play(4, { shown: 120, type: (i) => (i % 2 ? 'Intel XeSS-FG' : 'Application') })).toMatchObject({ fps: 120, real: 60 })
  })

  it('shows no real rate for a normal game, whatever drops or jumps', () => {
    const shaky = (ms: number): number => 60 + 25 * Math.sin(ms / 300)
    for (const normal of [
      { shown: 120, riva: 120, reflex: 118 },
      // Half of the frames never reach the screen.
      { shown: 60, riva: 120, reflex: 120 },
      { shown: shaky, riva: shaky, reflex: 60 },
      // PresentMon is half a second late when the rate falls to a third.
      { shown: (ms: number) => (ms % 6000 < 3500 ? 144 : 48), riva: (ms: number) => (ms % 6000 < 3000 ? 144 : 48) },
      { shown: 100 }
    ]) {
      const { seen, real } = play(12, normal)
      expect(seen).not.toContain(true)
      expect(real).toBeUndefined()
    }
  })

  it('does not blink when it goes on and off', () => {
    const { seen } = play(4, { shown: 120, riva: 120, reflex: 60 })
    seen.push(...play(4, { shown: 60, riva: 60, reflex: 60 }).seen)
    expect(seen.filter((on, i) => on !== (seen[i - 1] ?? false))).toHaveLength(2)
    expect(value('real')).toBeUndefined()
  })
})

describe('latency', () => {
  const reflex = (): void => hear(`reflex ${GAME} 0 1000000 1017000 1013000 10000`)
  const draw = (options?: Parameters<typeof row>[2]): void => { for (let i = 0; i < 100; i++) measured.hearFrame(row(i * 10, 10, { until: 4, ...options })) }

  // Frames of 10 ms: a click waits 5 ms for one, on average.
  it('takes the best that there is, and marks only the estimate', () => {
    draw()
    expect([value('latency'), measured.latencyEstimated(GAME, 500)]).toEqual([5 + 13, true])
    reflex()
    expect([value('latency'), measured.latencyEstimated(GAME, 500)]).toEqual([5 + 21, false])
    draw({ latency: '31.5' })
    expect([value('latency'), measured.latencyEstimated(GAME, 500)]).toEqual([31.5, false])
  })

  it('adds no wait when the game says when the input came', () => {
    draw()
    hear(`reflex ${GAME} 997000 1000000 1017000 1013000 10000`)
    expect(value('latency')).toBe(3 + 21)
  })

  it('is like NVIDIA\'s number at a low frame rate too', () => {
    // Path of Exile at 59 frames per second, where NVIDIA's overlay said 14.8.
    for (let i = 0; i < 100; i++) measured.hearFrame(row(i * 17, 17, { until: 3.3 }))
    hear(`reflex ${GAME} 0 1000000 1002100 1006000 17000`)
    expect(Math.abs(value('latency')! - 14.8)).toBeLessThan(1.5)
  })

  it('takes Intel\'s own number', () => {
    draw({ instrumented: '25' })
    expect(value('latency')).toBe(25)
  })

  it('goes to the end of the graphics card\'s work without PresentMon', () => {
    reflex()
    expect(value('latency')).toBe(5 + 13)
  })
})

describe('graphics card', () => {
  it('takes each number from the best source that knows it', () => {
    hear('gpu windows 50 60.5 - 2000 - 2048')
    hear('gpu afterburner 55 61 - - 40 -')
    expect([value('gpu'), value('gpuTemp'), value('gpuPower'), value('gpuClock'), value('gpuFan'), value('gpuMemory')]).toEqual([55, 61, undefined, 2000, 40, 2])
    measured.hearGpu('nvidia', { use: 90 })
    expect(value('gpu')).toBe(90)
    now = 3500
    expect(value('gpu')).toBeUndefined()
  })
})

describe('1% low with frame generation', () => {
  it('is about the frames on the screen, as the frame rate is', () => {
    for (let i = 0; i < 250; i++) {
      now += 20
      hear(`rt ${GAME} 18000 700 700 600|Game.exe`)
      hear(`reflex ${GAME} 0 ${i * 20_000} ${i * 20_000 + 2000} ${i * 20_000 + 6000} 20000`)
      if (i % 25 === 0) measured.look(GAME, new Set())
    }
    expect(Math.abs(value('fps')! - 200)).toBeLessThan(5)
    expect(Math.abs(value('real')! - 50)).toBeLessThan(2)
    expect(Math.abs(measured.value('low', GAME, 10_000)! - 200)).toBeLessThan(5)
    // A menu without it: the frames from before still count as they were.
    for (let i = 250; i < 550; i++) {
      now += 10
      hear(`rt ${GAME} 10000|Game.exe`)
      hear(`reflex ${GAME} 0 ${i * 20_000} ${i * 20_000 + 2000} ${i * 20_000 + 6000} 10000`)
      if (i % 50 === 0) measured.look(GAME, new Set())
    }
    expect(value('real')).toBeUndefined()
    expect(measured.value('low', GAME, 10_000)).toBeCloseTo(100, 0)
  })
})

describe('what is no fact', () => {
  it('marks a latency that stops before the screen', () => {
    hear(`rt ${GAME} 5000 5000|Game.exe`)
    hear(`reflex ${GAME} 0 1000000 1002000 1006000 5000`)
    expect(value('latency')).toBe(2.5 + 6)
    expect(measured.latencyEstimated(GAME, 500)).toBe(true)
  })
  it('drops an old temperature of the processor', () => {
    hear('heat afterburner 61')
    expect(value('cpuTemp')).toBe(61)
    now = 6000
    expect(value('cpuTemp')).toBeUndefined()
  })
  it('keeps the frames from before a freeze', () => {
    hear(`rt ${GAME} 5000 20000|Game.exe`)
    now = 3000
    measured.look(GAME, new Set())
    expect(value('fps')).toBeUndefined()
    hear(`rt ${GAME} 5000|Game.exe`)
    expect(measured.value('low', GAME, 10_000)).toBe(50)
  })
})

describe('judge', () => {
  const facts: Facts = { helper: 'running', presentmon: 'running', game: true, unseen: false, gpuLate: false }
  it('says what is good, what is second best, and what is missing', () => {
    expect(judge({ ...facts, frames: 'presentmon', latency: 'presentmon', gpu: 'nvidia', heat: 'coretemp' })).toEqual({
      frames: { state: 'limited', from: 'presentmon' }, latency: { state: 'ok', from: 'presentmon' }, gpu: { state: 'ok', from: 'nvidia' }, cpuHeat: { state: 'ok', from: 'coretemp' }
    })
    expect(judge({ ...facts, presentmon: 'denied', frames: 'rivatuner', gpuLate: true })).toEqual({ frames: { state: 'ok', from: 'rivatuner' }, latency: { state: 'none' }, gpu: { state: 'none' }, cpuHeat: { state: 'waiting' } })
    // Without a game, RivaTuner may still bring them.
    expect(judge({ ...facts, presentmon: 'denied', game: false }).frames).toEqual({ state: 'waiting' })
    expect(judge({ ...facts, helper: 'ended', gpu: 'nvidia' }).gpu).toEqual({ state: 'none' })
  })
})

describe('session playtime', () => {
  it('counts from when the game started, also after the overlay came later', () => {
    now = 90 * 60_000
    hear(`program ${GAME} 60000|C:\\Game.exe`)
    hear('program 8 -|')
    expect(value('session')).toBe(89 * 60_000)
    now += 60_000
    expect(value('session')).toBe(90 * 60_000)
    expect(measured.value('session', 8, 0)).toBeUndefined()
    expect(measured.value('session', undefined, 0)).toBeUndefined()
  })
})
