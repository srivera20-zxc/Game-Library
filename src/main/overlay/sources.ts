import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import { win32 } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { parseFocusApps, type FocusApp } from '../../shared/focus'
import type { ScreenWindow } from '../focus-holes'
import type { SourceName } from '../../shared/sources'

/** Each source is a separate program that runs only while the overlay needs it. None of them opens the game or loads anything into it. */
export interface Source {
  /** Ends the program. */
  stop(): Promise<void>
}

/** `denied`: Windows does not let this account do it, so another try is of no use. */
export type End = 'ended' | 'denied'
export type OnEnd = (end: End) => void

const SYSTEM = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')

function lines(child: ChildProcess, onLine: (line: string) => void, encoding: BufferEncoding = 'latin1'): void {
  if (!child.stdout) return
  child.stdout.setEncoding(encoding)
  createInterface({ input: child.stdout }).on('line', onLine)
}

const ended = (child: ChildProcess): Promise<void> =>
  child.exitCode !== null || child.signalCode !== null || child.pid === undefined ? Promise.resolve() : new Promise((resolve) => child.once('exit', () => resolve()))

/** Calls back once, and not after a stop. */
function onceEnded(child: ChildProcess, onEnd: () => void): () => void {
  let told = false
  const tell = (): void => {
    if (!told) onEnd()
    told = true
  }
  child.once('error', tell)
  // Not `exit`, because the last words can come after it.
  child.once('close', tell)
  return () => { told = true }
}

const RESTART_AFTER_MS = [1000, 2000, 5000, 10_000, 30_000]
/** After this long, an end is no longer part of the same trouble. */
const SETTLED_MS = 60_000

/** Starts a source again when it ends by itself, a few times and ever later. `start` gets the number of the try, from 0. */
export function keepRunning(start: (onEnd: OnEnd, attempt: number) => Source, onEnd: OnEnd): Source {
  let source: Source | undefined
  let timer: NodeJS.Timeout | undefined
  let attempt = 0
  const run = (): void => {
    const startedAt = Date.now()
    source = start((end) => {
      source = undefined
      onEnd(end)
      if (Date.now() - startedAt >= SETTLED_MS) attempt = 0
      const wait = RESTART_AFTER_MS[attempt++]
      if (end !== 'denied' && wait !== undefined) timer = setTimeout(run, wait)
    }, attempt)
  }
  run()
  return {
    async stop() {
      clearTimeout(timer)
      await source?.stop()
    }
  }
}

const RIVATUNER_COPY = 'RivaTuner Statistics Server\\Plugins\\Client\\PresentMonDataProvider'

/** PresentMon, by Intel: the copy that comes with this app, and then the newest one of RivaTuner Statistics Server. */
export async function findPresentMon(own: string, programFiles = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'): Promise<string[]> {
  const newest = async (folder: string): Promise<string[]> => {
    const names = await readdir(folder).catch(() => [])
    // Only Intel's own builds. Others there have a word after `x64`.
    const best = names.filter((name) => /^PresentMon-2\.\d+\.\d+-x64\.exe$/i.test(name)).sort(new Intl.Collator('en', { numeric: true }).compare).at(-1)
    return best ? [win32.join(folder, best)] : []
  }
  return [...(await newest(own)), ...(await newest(win32.join(programFiles, RIVATUNER_COPY)))]
}

/** PresentMon's messages are English in every language of Windows. Its exit code is 6 for every recording that did not start. */
export const readEnd = (message: string): End => (/access denied/i.test(message) ? 'denied' : 'ended')

/** 2.4.0 brought the option for the game's own latency. An older one would not start with it. */
export const knowsPcLatency = (program: string): boolean => {
  const [, major, minor] = /PresentMon-(\d+)\.(\d+)\./i.exec(win32.basename(program)) ?? []
  return Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 4)
}

/**
 * On its own, PresentMon also follows every key and move of the mouse, and all work of the graphics card. 2.3.0, the oldest one checked, can leave both out too.
 * `session`: Windows keeps one recording for each name. A copy that crashed leaves its own behind, and this name finds it again.
 */
export const presentMonArgs = (program: string, session: string, gpuTime: boolean): string[] => [
  '--output_stdout', '--no_console_stats', '--exclude_dropped', '--no_track_input', ...(gpuTime ? [] : ['--no_track_gpu']),
  '--track_frame_type', '--track_app_timing', ...(knowsPcLatency(program) ? ['--track_pc_latency'] : []), '--session_name', session, '--stop_existing_session'
]

export function watchFrames(program: string, session: string, gpuTime: boolean, onLine: (line: string) => void, onEnd: OnEnd): Source {
  const child = spawn(program, presentMonArgs(program, session, gpuTime), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  // It writes plain or wide text, depending on where the text goes.
  const plain = (text: string): string => text.replace(/[\0\xFE\xFF]/g, '')
  let message = ''
  child.stderr.setEncoding('latin1').on('data', (text: string) => { message = (message + plain(text)).slice(-4000) })
  const hush = onceEnded(child, () => onEnd(readEnd(message)))
  lines(child, (line) => onLine(plain(line)))
  return {
    async stop() {
      hush()
      // Killing it would leave the recording on in Windows, so ask for the recording to end. PresentMon then ends itself.
      await new Promise<void>((resolve) => execFile(program, ['--session_name', session, '--terminate_existing_session'], { windowsHide: true, timeout: 3000 }, () => resolve()))
      const timer = setTimeout(() => child.kill(), 2000)
      await ended(child)
      clearTimeout(timer)
    }
  }
}

export interface GpuReading {
  use?: number
  temperature?: number
  power?: number
  clock?: number
  memoryMb?: number
  fan?: number
}

/** The order of nvidia-smi's fields and of the helper's words. What a card cannot tell comes as `[N/A]` or `-`. */
const GPU_FIELDS = 'utilization.gpu,temperature.gpu,power.draw,clocks.gr,fan.speed,memory.used'

export function parseGpu(cells: string[]): GpuReading | undefined {
  const values = cells.map((cell) => Number.parseFloat(cell)).map((value) => (Number.isFinite(value) ? value : undefined))
  if (values.length !== 6 || values.every((value) => value === undefined)) return undefined
  const [use, temperature, power, clock, fan, memoryMb] = values
  return { use, temperature, power, clock, fan, memoryMb }
}

export interface Card {
  /** 4 hexadecimal digits. */
  vendor: string
  bus: number
  device: number
  function: number
}
export const NVIDIA = '10de'

/** nvidia-smi comes with the NVIDIA driver. */
export function watchNvidia({ bus, device, function: part }: Card, onReading: (reading: GpuReading) => void, onEnd: OnEnd): Source {
  const hex = (value: number): string => value.toString(16).padStart(2, '0')
  const child = spawn(win32.join(SYSTEM, 'nvidia-smi.exe'), [`--id=00000000:${hex(bus)}:${hex(device)}.${part}`, `--query-gpu=${GPU_FIELDS}`, '--format=csv,noheader,nounits', '--loop-ms=500'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const hush = onceEnded(child, () => onEnd('ended'))
  lines(child, (line) => {
    const reading = parseGpu(line.split(','))
    if (reading) onReading(reading)
  })
  return {
    async stop() {
      hush()
      child.kill()
    }
  }
}

export interface FrontWindow {
  pid: number
  /** It fills its display. */
  full: boolean
  /** In real pixels. */
  x: number
  y: number
  width: number
  height: number
}

export interface RivaFrames {
  pid: number
  program: string
  /** In milliseconds, the oldest first. */
  times: number[]
}

/** One of the game's own frames, by NVIDIA Reflex, in milliseconds. */
export interface ReflexFrame {
  pid: number
  /** The times below begin at the input. Otherwise the game did not say when that was, and they begin with the frame. */
  input?: true
  /** From the input, or else the start of the simulation, to handing in the frame. */
  toPresent?: number
  /** To the end of the graphics card's work. */
  toGpuEnd?: number
  /** Since the frame before it. */
  frameTime?: number
}

/** What the helper says. Its protocol is in native/overlay-helper/Program.cs. */
export type News =
  | { kind: 'front'; front?: FrontWindow }
  /** The program in front, before its first `front`. `path` can be empty. */
  | { kind: 'program'; pid: number; startedAt?: number; path: string }
  /** The programs that RivaTuner is in, and the last one that filled its display, without `flags` when RivaTuner is not in it. `open`: RivaTuner is. */
  | { kind: 'apps'; open: boolean; apps: { pid: number; path: string; flags?: number }[] }
  /** Whether RivaTuner has the line. */
  | { kind: 'drawn'; drawn: boolean }
  /** Where the apps to keep are. `playing`: the game is still on the screen. */
  | { kind: 'windows'; playing: boolean; windows: ScreenWindow[] }
  /** The game that Steam counts as open, 0 for none. */
  | { kind: 'steam'; app: number }
  /** The helper for the shortcuts is alive. */
  | { kind: 'watching' }
  /** The user pressed a shortcut. */
  | { kind: 'key'; id: number }
  | { kind: 'riva'; frames: RivaFrames }
  | { kind: 'reflex'; frame: ReflexFrame }
  | { kind: 'heat'; source?: SourceName; value?: number }
  | { kind: 'card'; card: Card }
  | { kind: 'gpu'; source: 'afterburner' | 'windows'; reading: GpuReading }

const HEAT_SOURCES = ['afterburner', 'hwinfo', 'coretemp'] as const
/** Nobody plays with a longer latency or frame time, so such a number is a mix of old and new times. */
const MOST_REFLEX_MS = 500

export function parseNews(line: string): News | undefined {
  const words = line.trimEnd().split(' ')
  const kind = words.shift()
  const numbers = words.map(Number)
  const whole = (count: number): boolean => numbers.length === count && numbers.every(Number.isInteger)
  switch (kind) {
    case 'front': {
      if (!whole(6)) return { kind }
      const [pid, full, x, y, width, height] = numbers as [number, number, number, number, number, number]
      return { kind, front: { pid, full: full === 1, x, y, width, height } }
    }
    case 'program': {
      const [, pid, startedAt, path] = /^program (\d+) (\d+|-)\|(.*)$/.exec(line.trimEnd()) ?? []
      return pid === undefined ? undefined : { kind, pid: Number(pid), ...(startedAt !== '-' && { startedAt: Number(startedAt) }), path: path! }
    }
    case 'apps': {
      const [open, ...rest] = line.trimEnd().slice('apps '.length).split('|')
      const apps = rest.flatMap((one) => {
        const [, pid, flags, path] = /^(\d+) ([\da-f]+|-) (.+)$/.exec(one) ?? []
        return pid ? [{ pid: Number(pid), path: path!, ...(flags !== '-' && { flags: parseInt(flags!, 16) }) }] : []
      })
      return { kind, open: open === '1', apps }
    }
    case 'windows': {
      const [playing, ...rest] = line.trimEnd().slice('windows '.length).split(';')
      const windows = rest.flatMap((one): ScreenWindow[] => {
        const [, keep, round, ...box] = /^([ko]) ([01]) (-?\d+) (-?\d+) (\d+) (\d+)$/.exec(one) ?? []
        const [x, y, width, height] = box.map(Number)
        return keep ? [{ keep: keep === 'k', round: round === '1', x: x!, y: y!, width: width!, height: height! }] : []
      })
      return { kind, playing: playing === '1', windows }
    }
    case 'steam':
      return whole(1) ? { kind, app: numbers[0]! } : undefined
    case 'watching':
      return { kind }
    case 'key':
      return whole(1) ? { kind, id: numbers[0]! } : undefined
    case 'drawn':
      return whole(1) ? { kind, drawn: numbers[0] === 1 } : undefined
    case 'rt': {
      const [, pid, times, program] = /^rt (\d+)((?: \d+)+)\|(.+)$/.exec(line.trimEnd()) ?? []
      if (!pid || !times || !program) return undefined
      return { kind: 'riva', frames: { pid: Number(pid), program, times: times.trim().split(' ').map((time) => Number(time) / 1000).filter((time) => time > 0) } }
    }
    case 'reflex':
      return whole(6) ? parseReflex(numbers as [number, number, number, number, number, number]) : undefined
    case 'heat': {
      const source = HEAT_SOURCES.find((known) => known === words[0])
      return source && Number.isFinite(numbers[1]) ? { kind, source, value: numbers[1] } : { kind }
    }
    case 'card': {
      const [bus, device, part] = numbers.slice(1)
      return /^[\da-f]{4}$/.test(words[0] ?? '') && [bus, device, part].every(Number.isInteger) ? { kind, card: { vendor: words[0]!, bus: bus!, device: device!, function: part! } } : undefined
    }
    case 'gpu': {
      const source = (['afterburner', 'windows'] as const).find((known) => known === words[0])
      const reading = parseGpu(words.slice(1))
      return source && reading && { kind, source, reading }
    }
  }
  return undefined
}

function parseReflex([pid, input, start, present, gpuEnd, frame]: [number, number, number, number, number, number]): News | undefined {
  const good = (ms: number): number | undefined => (ms > 0 && ms <= MOST_REFLEX_MS ? ms : undefined)
  // The input belongs to this frame only when it came before the frame was handed in.
  const fromInput = input > 0 && input <= present && present - input <= MOST_REFLEX_MS * 1000
  const from = fromInput ? input : start
  if (start <= 0) return undefined
  const toPresent = good((present - from) / 1000)
  const toGpuEnd = good((gpuEnd - from) / 1000)
  const frameTime = good(frame / 1000)
  if (toPresent === undefined && toGpuEnd === undefined && frameTime === undefined) return undefined
  return { kind: 'reflex', frame: { pid, ...(fromInput && { input: true as const }), toPresent, toGpuEnd, frameTime } }
}

export interface Helper extends Source {
  /** One command of its protocol. */
  tell(command: string): void
}

export function watchHelper(program: string, session: string, onNews: (news: News) => void, onEnd: OnEnd): Helper {
  // Detached, or Windows would end it together with an app that crashed, before it can end the recording.
  const child = spawn(program, [session], { detached: true, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  const hush = onceEnded(child, () => onEnd('ended'))
  // It can end while something is written to it.
  child.stdin.on('error', () => undefined)
  lines(child, (line) => {
    const news = parseNews(line)
    if (news) onNews(news)
  }, 'utf8')
  return {
    tell(command) { child.stdin.write(`${command}\n`) },
    async stop() {
      hush()
      // It ends by itself when its input closes.
      child.stdin.end()
      const timer = setTimeout(() => child.kill(), 1000)
      await ended(child)
      clearTimeout(timer)
    }
  }
}

const watchWith = (mode: string) => (folder: string) => (onNews: (news: News) => void, onEnd: OnEnd): Helper => {
  let helper: Helper | undefined
  const source = keepRunning((end) => (helper = watchHelper(win32.join(folder, 'overlay-helper.exe'), mode, onNews, end)), onEnd)
  return { tell: (command) => helper?.tell(command), stop: () => source.stop() }
}

/** Only which window is in front. Asks for no recording. */
export const watchFront = watchWith('--front')

/** Only the keys of our own shortcuts. */
export const watchKeys = watchWith('--keys')

const watchSteamNews = watchWith('--steam')

/** Which game Steam counts as open, 0 for none: once at the start, and then at every change. */
export const watchSteam = (folder: string) => (onApp: (app: number) => void): Source =>
  watchSteamNews(folder)((news) => news.kind === 'steam' && onApp(news.app), () => undefined)

const ask = async (folder: string, question: string): Promise<string> =>
  (await promisify(execFile)(win32.join(folder, 'overlay-helper.exe'), [question], { windowsHide: true, timeout: 5000, encoding: 'utf8' })).stdout

/** `was`: what `fix` gave when it was done. */
export type ProfileQuestion = { change: 'folder' } | { change: 'fix'; program: string } | { change: 'undo'; program: string; was: string }
/**
 * `same`: the fix was there already. `gone`: there was nothing left to undo. `refused`: Windows did not do it, most often because the user said no.
 * `odd`: the name or the file is nothing that this app should touch. `closed`: RivaTuner is.
 */
export type ProfileAnswer = { kind: 'done'; was: string } | { kind: 'folder'; path: string } | { kind: 'same' | 'gone' | 'refused' | 'failed' | 'odd' | 'closed' }

export function parseProfileAnswer(text: string): ProfileAnswer {
  const [, kind, more = ''] = /^profile (\w+)(?: (.+))?$/.exec(text.trim()) ?? []
  if (kind === 'done') return { kind, was: more }
  if (kind === 'folder' && more) return { kind, path: more }
  return { kind: (['same', 'gone', 'refused', 'odd', 'closed'] as const).find((known) => known === kind) ?? 'failed' }
}

/** Changes RivaTuner's settings for one game. Windows itself writes the file, and asks for permission in front of `window`. It waits for the answer as long as it takes. */
export const changeProfile = (folder: string, window: () => Buffer | undefined) => async (question: ProfileQuestion): Promise<ProfileAnswer> => {
  const handle = window()
  const more = question.change === 'folder' ? [] : [question.program, handle ? String(handle.readBigUInt64LE()) : '0', ...(question.change === 'undo' ? [question.was] : [])]
  const { stdout } = await promisify(execFile)(win32.join(folder, 'overlay-helper.exe'), ['--profile', question.change, ...more], { encoding: 'utf8' }).catch(() => ({ stdout: '' }))
  return parseProfileAnswer(stdout)
}

/** Whether a game controller is connected. */
export const anyPad = async (folder: string): Promise<boolean> => (await ask(folder, '--pads')).trim() !== 'pads 0'

/** The apps with an open window. */
export const listApps = async (folder: string): Promise<FocusApp[]> => {
  const stdout = await ask(folder, '--apps')
  return parseFocusApps(stdout.split('\n').map((line) => {
    const [file, name] = line.trimEnd().split('|')
    return { file, name }
  }), Infinity)
}

/** The programs that the overlay starts. Each `onEnd` can come more than once, because a program that ended is started again. */
export interface Sources {
  helper(onNews: (news: News) => void, onEnd: OnEnd, onStart: (helper: Pick<Helper, 'tell'>) => void): Source
  /** `gpuTime`: also how long the graphics card works on each frame. */
  presentmon(onLine: (line: string) => void, onEnd: OnEnd, gpuTime: boolean): Source
  nvidia(card: Card, onReading: (reading: GpuReading) => void): Source
}

/** `folder`: what scripts/build-native.mjs made. */
export function openSources({ folder, session }: { folder: string; session: string }): Sources {
  const helperFile = win32.join(folder, 'overlay-helper.exe')
  const inFolder = findPresentMon(win32.join(folder, 'presentmon'))
  return {
    helper: (onNews, onEnd, onStart) => keepRunning((end) => {
      const helper = watchHelper(helperFile, session, onNews, end)
      onStart(helper)
      return helper
    }, onEnd),
    presentmon: (onLine, onEnd, gpuTime) => {
      let stopped = false
      let source: Source | undefined
      const ready = inFolder.then((programs) => {
        if (stopped) return
        if (programs.length === 0) return onEnd('ended')
        source = keepRunning((end, attempt) => watchFrames(programs[attempt % programs.length]!, session, gpuTime, onLine, end), onEnd)
      })
      return {
        async stop() {
          stopped = true
          await ready
          await source?.stop()
        }
      }
    },
    nvidia: (card, onReading) => keepRunning((end) => watchNvidia(card, onReading, end), () => undefined)
  }
}

type Ticks = { idle: number; total: number }[]

/** Between two calls. The first one has nothing to compare with. */
export class PcMeter {
  private last?: Ticks

  constructor(private readonly read: typeof cpus = cpus) {}

  look(): { cpu?: number; cpuCore?: number; memory: number } {
    const now: Ticks = this.read().map(({ times }) => ({ idle: times.idle, total: times.user + times.nice + times.sys + times.idle + times.irq }))
    const before = this.last
    this.last = now
    const memory = { memory: (totalmem() - freemem()) / 2 ** 30 }
    if (!before || before.length !== now.length) return memory
    const busy = now.flatMap(({ idle, total }, i) => {
      const passed = total - before[i]!.total
      return passed > 0 ? [100 * (1 - (idle - before[i]!.idle) / passed)] : []
    })
    if (busy.length === 0) return memory
    return { ...memory, cpu: busy.reduce((sum, one) => sum + one, 0) / busy.length, cpuCore: Math.max(...busy) }
  }
}
