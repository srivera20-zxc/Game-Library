import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { findPresentMon, keepRunning, knowsPcLatency, parseGpu, parseNews, parseProfileAnswer, PcMeter, presentMonArgs, readEnd, watchHelper, type End, type News } from './sources'

describe('parseNews', () => {
  it('reads the window in front', () => {
    expect(parseNews('front 42 1 -1920 0 1920 1080')).toEqual({ kind: 'front', front: { pid: 42, full: true, x: -1920, y: 0, width: 1920, height: 1080 } })
    expect(parseNews('front -')).toEqual({ kind: 'front' })
    expect(['key 2', 'key', 'watching 1'].map(parseNews)).toEqual([{ kind: 'key', id: 2 }, undefined, { kind: 'watching' }])
  })

  it('reads the frames that RivaTuner shares', () => {
    expect(parseNews('rt 42 3259 0 12000|A, B.exe\r')).toEqual({ kind: 'riva', frames: { pid: 42, program: 'A, B.exe', times: [3.259, 12] } })
    expect(['rt 42|Game.exe', 'rt x 1|Game.exe', 'rt 42 5', '', 'nonsense 1'].map(parseNews)).toEqual(Array(5).fill(undefined))
  })

  it('reads the times of Reflex, and drops impossible ones', () => {
    const start = 1_798_330_056_145_485
    const frame = (...times: number[]) => { const news = parseNews(`reflex 7 ${times.join(' ')}`); return news?.kind === 'reflex' ? news.frame : undefined }
    expect(frame(0, start, start + 17_000, start + 13_000, 4077)).toEqual({ pid: 7, toPresent: 17, toGpuEnd: 13, frameTime: 4.077 })
    expect(frame(start - 5000, start, start + 17_000, start + 13_000, 4077)).toMatchObject({ toPresent: 22, toGpuEnd: 18 })
    // No input, one from long ago, and one from after the frame.
    for (const input of [0, start - 900_000, start + 90_000]) expect(frame(input, start, start + 17_000, start + 13_000, 4077)).toMatchObject({ toPresent: 17 })
    expect(frame(0, start, 0, start + 600_000, 4077)).toEqual({ pid: 7, toPresent: undefined, toGpuEnd: undefined, frameTime: 4.077 })
    expect(frame(0, start, start - 1, start - 1, 0)).toBeUndefined()
    expect(frame(0, 0, start, start, 4077)).toBeUndefined()
  })

  it('reads the programs that RivaTuner is in', () => {
    expect(parseNews('apps 1|42 10006 C:\\Games\\A, B.exe|7 - D:\\C.exe|x')).toEqual({ kind: 'apps', open: true, apps: [{ pid: 42, path: 'C:\\Games\\A, B.exe', flags: 0x10006 }, { pid: 7, path: 'D:\\C.exe' }] })
    expect(parseNews('apps 0')).toEqual({ kind: 'apps', open: false, apps: [] })
  })

  it('reads what became of a change to its settings', () => {
    expect(['profile done value:1\r\n', 'profile done', 'profile folder C:\\a b\\Profiles', 'profile gone', 'profile strange', ''].map(parseProfileAnswer)).toEqual([
      { kind: 'done', was: 'value:1' }, { kind: 'done', was: '' }, { kind: 'folder', path: 'C:\\a b\\Profiles' }, { kind: 'gone' }, { kind: 'failed' }, { kind: 'failed' }
    ])
  })

  it('reads temperatures and cards', () => {
    expect(['heat hwinfo 57.5', 'heat -', 'heat unheard 40'].map(parseNews)).toEqual([{ kind: 'heat', source: 'hwinfo', value: 57.5 }, { kind: 'heat' }, { kind: 'heat' }])
    expect(parseNews('card 1002 3 0 1')).toEqual({ kind: 'card', card: { vendor: '1002', bus: 3, device: 0, function: 1 } })
    expect(parseNews('gpu windows 12.5 50 - 2100 - 900')).toEqual({ kind: 'gpu', source: 'windows', reading: { use: 12.5, temperature: 50, clock: 2100, memoryMb: 900 } })
    expect(parseGpu('92, 66, 412.5, 2685, [N/A], 10362'.split(','))).toEqual({ use: 92, temperature: 66, power: 412.5, clock: 2685, fan: undefined, memoryMb: 10362 })
    expect(parseGpu(['No devices were found'])).toBeUndefined()
  })
})

describe('PresentMon', () => {
  it('is asked for the latency of the game only when it knows how', () => {
    expect(['2.3.1', '2.4.0', '2.6.1', '2.10.0', '3.0.0'].map((version) => knowsPcLatency(`C:\\a\\PresentMon-${version}-x64.exe`))).toEqual([false, true, true, true, true])
  })
  it('leaves out the keys and the mouse, and the graphics card unless its time shows', () => {
    const asked = (gpuTime: boolean) => presentMonArgs('C:\\a\\PresentMon-2.3.1-x64.exe', 'Test', gpuTime).filter((option) => option.startsWith('--no_track'))
    expect(asked(false)).toEqual(['--no_track_input', '--no_track_gpu'])
    expect(asked(true)).toEqual(['--no_track_input'])
  })

  it('knows a lack of rights from other trouble', () => {
    expect(readEnd('error: failed to start trace session: access denied.\r\n')).toBe('denied')
    expect(readEnd('error: failed to start trace session: error code 1450.\r\n')).toBe('ended')
  })

  it('takes the copy of this app first, and only Intel\'s own builds', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'gl-presentmon-'))
    const riva = join(folder, 'RivaTuner Statistics Server/Plugins/Client/PresentMonDataProvider')
    await mkdir(riva, { recursive: true })
    await mkdir(join(folder, 'own'))
    for (const name of ['PresentMon-2.3.1-x64-DLSS4.exe', 'PresentMon-2.3.0-x64.exe', 'PresentMon-2.10.0-x64.exe', 'PresentMon-1.10.0-x64.exe']) await writeFile(join(riva, name), '')
    await writeFile(join(folder, 'own/PresentMon-2.3.1-x64.exe'), '')
    expect(await findPresentMon(join(folder, 'own'), folder)).toEqual([join(folder, 'own/PresentMon-2.3.1-x64.exe'), join(riva, 'PresentMon-2.10.0-x64.exe')])
    expect(await findPresentMon(join(folder, 'missing'), join(folder, 'missing'))).toEqual([])
    await rm(folder, { recursive: true })
  })
})

describe('keepRunning', () => {
  afterEach(() => void vi.useRealTimers())
  const setUp = () => {
    vi.useFakeTimers()
    const ends: ((end: End) => void)[] = []
    const stop = vi.fn(async () => undefined)
    const onEnd = vi.fn()
    return { ends, stop, onEnd, source: keepRunning((end) => { ends.push(end); return { stop } }, onEnd) }
  }

  it('starts again a few times, ever later', () => {
    const { ends, onEnd } = setUp()
    const waits = Array.from({ length: 6 }, () => {
      const before = Date.now()
      const { length } = ends
      ends.at(-1)!('ended')
      while (ends.length === length && Date.now() - before < 60_000) vi.advanceTimersByTime(1000)
      return Date.now() - before
    })
    expect(waits).toEqual([1000, 2000, 5000, 10_000, 30_000, 60_000])
    expect(onEnd).toHaveBeenCalledWith('ended')
  })

  it('counts anew after a good while, and does not try again without the right to', () => {
    const { ends } = setUp()
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(90_000)
      ends.at(-1)!('ended')
      vi.advanceTimersByTime(1000)
    }
    expect(ends).toHaveLength(11)
    ends.at(-1)!('denied')
    vi.advanceTimersByTime(90_000)
    expect(ends).toHaveLength(11)
  })

  it('stays ended after a stop', async () => {
    const { ends, stop, source } = setUp()
    ends[0]!('ended')
    await source.stop()
    vi.advanceTimersByTime(90_000)
    expect(ends).toHaveLength(1)
    expect(stop).not.toHaveBeenCalled()
  })
})

describe('PcMeter', () => {
  it('compares two looks at the processor', () => {
    const times = (idle: number, user: number) => ({ model: '', speed: 0, times: { idle, user, nice: 0, sys: 0, irq: 0 } })
    const looks = [[times(0, 0), times(0, 0)], [times(50, 50), times(100, 0)]]
    const meter = new PcMeter(() => looks.shift()!)
    expect(meter.look().cpu).toBeUndefined()
    expect(meter.look()).toMatchObject({ cpu: 25, cpuCore: 50 })
  })
})

const helper = join(import.meta.dirname, '../../../out/native/overlay-helper.exe')
describe.skipIf(!existsSync(helper))('the helper, after npm run native', () => {
  it('speaks the protocol, and ends when its input closes', async () => {
    const heard: News['kind'][] = []
    const source = watchHelper(helper, 'GameLibraryTest', (news) => heard.push(news.kind), () => undefined)
    source.tell('cards 1')
    await vi.waitFor(() => expect(heard).toEqual(expect.arrayContaining(['front', 'heat'])), 5000)
    if (heard.includes('program')) expect(heard.indexOf('program')).toBeLessThan(heard.lastIndexOf('front'))
    const before = Date.now()
    await source.stop()
    // Sooner than the kill.
    expect(Date.now() - before).toBeLessThan(900)
  })
})

it('reads which program is in front, and since when it runs', () => {
  expect(parseNews('program 5 1798481542251|C:\\A game | x\\a.exe')).toEqual({ kind: 'program', pid: 5, startedAt: 1798481542251, path: 'C:\\A game | x\\a.exe' })
  expect(parseNews('program 5 -|')).toEqual({ kind: 'program', pid: 5, path: '' })
  expect(parseNews('program x 5|a')).toBeUndefined()
})

const compiler = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
describe.skipIf(!existsSync(compiler))('the helper\'s source', () => {
  it.each([
    ['reads the shared memory of each program', ['Shared.cs', 'tests/Layouts.cs']],
    ['changes RivaTuner\'s settings for a game and nothing else, and undoes it', ['Profile.cs', 'Shell.cs', 'Programs.cs', 'tests/Profiles.cs']]
  ])('%s', async (_what, files) => {
    const folder = await mkdtemp(join(tmpdir(), 'gl-helper-'))
    const source = join(import.meta.dirname, '../../../native/overlay-helper')
    const program = join(folder, 'test.exe')
    const work = join(folder, 'work')
    await mkdir(work)
    execFileSync(compiler, ['/nologo', '/codepage:65001', '/unsafe', '/r:System.Core.dll', `/out:${program}`, ...files.map((file) => join(source, file))], { windowsHide: true })
    // It prints what is wrong.
    expect(execFileSync(program, [work], { windowsHide: true, encoding: 'utf8' })).toBe('')
    await rm(folder, { recursive: true })
  }, 20_000)
})
