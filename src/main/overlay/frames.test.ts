import { describe, expect, it } from 'vitest'
import { HEAD, row } from './fixtures'
import { average, FrameReader, lowOf, rateOf, ReflexReader, RivaReader } from './frames'

describe('lowOf', () => {
  it('counts the slowest frame in a hundred', () => {
    expect(lowOf(Array.from({ length: 100 }, (_, i) => (i < 2 ? 50 : 10)))).toBe(20)
    // Four frames for each one of the game, which come at once. One of them is late.
    const bursts = Array.from({ length: 400 }, (_, i) => (i % 4 ? 1 : i === 200 ? 77 : 17))
    expect(lowOf(bursts)).toBeCloseTo(1000 / 17)
    expect(lowOf(bursts.map((time) => Math.min(time, 17)), 4)).toBeCloseTo(200)
    expect(lowOf(bursts, 4)).toBeCloseTo(50)
    expect(lowOf([10], 4)).toBe(100)
    expect([lowOf([]), rateOf([]), average([NaN])]).toEqual([undefined, undefined, undefined])
  })
})

describe('FrameReader', () => {
  const read = (lines: string[], now = () => 0) => {
    const reader = new FrameReader(now)
    for (const line of lines) reader.hear(line)
    return reader
  }

  it('gives the frames of a period', () => {
    const reader = read([HEAD, ...Array.from({ length: 200 }, (_, i) => row(i * 10, i === 150 ? 50 : 10))])
    expect(reader.recent(7, 'between', 500)).toHaveLength(51)
    expect(rateOf(reader.recent(7, 'between', 100))).toBe(100)
    expect(lowOf(reader.recent(7, 'between', 500))).toBe(20)
    expect([average(reader.recent(7, 'estimated', 500)), average(reader.recent(7, 'gpu', 500)), average(reader.recent(7, 'cpu', 500))]).toEqual([19, 6, 4])
  })

  it('reads a recording that leaves out the graphics card', () => {
    const without = (line: string) => line.split(',').filter((_, i) => HEAD.split(',')[i] !== 'MsGPUBusy').join(',')
    const reader = read([HEAD, row(10, 10), row(20, 10, { type: 'AMD_AFMF' })].map(without))
    expect([rateOf(reader.recent(7, 'between', 500)), average(reader.recent(7, 'estimated', 500)), average(reader.recent(7, 'cpu', 500)), reader.generatedRatio(7, 500)]).toEqual([100, 19, 4, 2])
    expect(average(reader.recent(7, 'gpu', 500))).toBeUndefined()
  })

  it('keeps programs and their drawing surfaces apart, and copes with a comma in a name', () => {
    const reader = read([HEAD, row(10, 10, { name: 'A, B.exe' }), row(20, 10, { name: 'A, B.exe' }), row(20, 100, { name: 'A, B.exe', chain: '0x2' }), row(20, 40, { pid: 8 })])
    expect(reader.programOf(7)).toBe('A, B.exe')
    expect([rateOf(reader.recent(7, 'between', 500)), rateOf(reader.recent(8, 'between', 500))]).toEqual([100, 25])
  })

  it('forgets a program that stopped drawing', () => {
    let now = 0
    const reader = read([HEAD, row(10, 10), row(20, 12), 'nonsense', row(30, NaN)], () => now)
    expect(reader.recent(7, 'between', 500)).toEqual([10, 12])
    now = 3000
    expect(reader.recent(7, 'between', 500)).toEqual([])
    expect(reader.programOf(7)).toBeUndefined()
  })

  it('reads nothing from a table without the columns it needs, and starts anew with a new table', () => {
    expect(read(['Application,ProcessID', 'Game.exe,7']).programOf(7)).toBeUndefined()
    const reader = read([HEAD, row(90_000, 10), HEAD, row(10, 20)])
    expect(reader.recent(7, 'between', 500)).toEqual([20])
  })

  it('counts the pictures that AMD or Intel put between two frames, by when each reached the screen', () => {
    // As PresentMon 2.3.1 writes them: both rows count from the last picture of the frame before.
    const pair = (at: number) => [row(at, 10, { type: 'AMD AFMF', until: 5 }), row(at, 20, { until: 15 })]
    const reader = read([HEAD, ...Array.from({ length: 50 }, (_, i) => pair(i * 20)).flat()])
    expect(rateOf(reader.recent(7, 'between', 500))).toBe(100)
    expect(reader.generatedRatio(7, 500)).toBe(2)
    expect(average(reader.recent(7, 'gpu', 500))).toBe(6)
    expect(read([HEAD, row(10, 10), row(20, 10, { type: 'Unknown' })]).generatedRatio(7, 500)).toBeUndefined()
  })
})

describe('RivaReader', () => {
  it('gives the newest frames that last as long as asked', () => {
    let now = 0
    const reader = new RivaReader(() => now)
    reader.hear({ pid: 7, program: 'Game.exe', times: [900, ...Array<number>(500).fill(20)] })
    reader.hear({ pid: 7, program: 'Game.exe', times: Array<number>(50).fill(10) })
    expect(rateOf(reader.recent(7, 500))).toBe(100)
    expect(lowOf(reader.recent(7, 10_000))).toBe(50)
    reader.hear({ pid: 7, program: 'Game.exe', times: Array<number>(30_000).fill(2.5) })
    expect(reader.recent(7, 60_000)).toHaveLength(24_000)
    now = 1001
    expect(reader.recent(7, 500)).toEqual([])
    expect(reader.programOf(7)).toBeUndefined()
  })
})

describe('ReflexReader', () => {
  it('averages the newest samples of one game, until they stop', () => {
    let now = 0
    const reader = new ReflexReader(() => now)
    for (const toPresent of [40, 10, 20]) {
      reader.hear({ pid: 7, toPresent, frameTime: 16 })
      now += 400
    }
    expect(reader.average(7, 'toPresent', 500)).toBe(15)
    expect(reader.average(7, 'toGpuEnd', 500)).toBeUndefined()
    expect(reader.average(8, 'toPresent', 500)).toBeUndefined()
    now += 1000
    expect(reader.average(7, 'toPresent', 500)).toBeUndefined()
  })
})
