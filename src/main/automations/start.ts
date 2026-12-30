import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { StepWindow } from '../../shared/automations'
import type { Run } from '../providers/system'

/** Starts what a step names. Nothing here goes through a shell. */

export interface Command {
  exe: string
  /** The command line after the program, with everything quoted. See command.ts. */
  line: string
  folder: string
  /** Windows asks for administrator rights first. `file`: what the user chose, which has to have this hash until it runs. */
  asAdmin?: { file: string; hash: string }
}

export interface Running {
  /** 0 when Windows does not say. */
  pid: number
  /** Resolves when the program itself has ended, whatever it left open. The code is missing when Windows does not say. */
  ended: Promise<number | undefined>
  /** The last lines that it wrote. */
  output(): string | undefined
  /** Ends it and what it has started. */
  end(): Promise<void>
  /** Stops listening. The program stays open. */
  letGo(): void
}

export interface Starter {
  /** Rejects with a message for the user when it does not start. */
  start(command: Command, window: StepWindow, wait: boolean): Promise<Running>
}

const MOST_BYTES = 8 * 1024
const MOST_LINES = 20
const MOST_OUTPUT = 2000
/** What it wrote last can arrive a moment after its end. */
const LAST_WORDS_MS = 150

const OWN_VARIABLES = /^(ELECTRON|NODE|NPM|VITE|VITEST|CHROME|GAME_LIBRARY)(_|$)/i
/** What the user's own programs get from Explorer, without what is meant for this app. */
export const cleanEnvironment = (from: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(from).filter(([name]) => !OWN_VARIABLES.test(name)))

/** Keeps only the end of what a program writes, however much that is. */
export class Tail {
  private bytes = Buffer.alloc(0)
  private cut = false

  add(chunk: Buffer): void {
    const all = Buffer.concat([this.bytes, chunk.length > MOST_BYTES ? chunk.subarray(-MOST_BYTES) : chunk])
    this.cut ||= all.length > MOST_BYTES || chunk.length > MOST_BYTES
    this.bytes = all.length > MOST_BYTES ? Buffer.from(all.subarray(-MOST_BYTES)) : all
  }

  get text(): string | undefined {
    // The first line is not whole when something before it is gone.
    const from = this.cut ? this.bytes.indexOf(10) + 1 : 0
    const lines = decode(this.bytes.subarray(from)).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\t]/gu, '').split('\n').map((line) => line.trimEnd()).filter(Boolean)
    const last = lines.slice(-MOST_LINES).join('\n')
    return (last.length > MOST_OUTPUT ? last.slice(-MOST_OUTPUT) : last) || undefined
  }
}

/** Newer programs write UTF-8, and older ones the alphabet of the PC. */
function decode(bytes: Buffer): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString('utf16le', 2)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

const NEEDS_RIGHTS = new Set(['EACCES', 'UNKNOWN'])
/** Numbers of Windows, as native/overlay-helper/Start.cs gives them. */
const START_ERRORS: Record<string, string> = {
  2: 'The file is not there any more.',
  3: 'The folder is not there any more.',
  5: 'Windows did not let the app start it.',
  32: 'Another program has the file open and could change it.',
  193: 'This file is not a program that Windows can start.',
  225: 'Windows Security stopped it.',
  1223: 'You said no when Windows asked for permission.'
}

/** The line is quoted already, and Node then leaves the name of the program to us too. */
const asWritten = (exe: string): SpawnOptions => ({ argv0: `"${exe}"`, windowsVerbatimArguments: true })

/** `helper`: the path of the app's own helper. Without it, a window can take the focus, and Windows does not ask for rights. */
export function createStarter(run: Run, helper: string, open: (file: string, args: string[], options: SpawnOptions) => ChildProcess = spawn): Starter {
  /** Only for programs that were started here, and while their handle is still open, so that the number cannot belong to another one. */
  const endTree = async (pid: number): Promise<void> => {
    if (pid > 0) await run('taskkill.exe', ['/PID', String(pid), '/T', '/F']).catch(() => undefined)
  }

  const opened = (file: string, args: string[], options: SpawnOptions): Promise<ChildProcess> =>
    new Promise((resolve, reject) => {
      const child = open(file, args, { env: cleanEnvironment(process.env), shell: false, ...options })
      child.once('error', reject)
      child.once('spawn', () => resolve(child))
    })

  /** Its window stays hidden, and what it writes is kept. It ends with the app. */
  const watched = async ({ exe, line, folder }: Command): Promise<Running> => {
    const child = await opened(exe, line ? [line] : [], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...asWritten(exe) })
    const tail = new Tail()
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on('data', (chunk: Buffer) => tail.add(chunk))
      stream?.on('error', () => undefined)
    }
    const letGo = (): void => {
      child.stdout?.destroy()
      child.stderr?.destroy()
      child.unref()
    }
    let over = false
    // Not `close`: a program that it left open keeps the output open too.
    const ended = new Promise<number | undefined>((resolve) => child.once('exit', (code) => {
      over = true
      setTimeout(() => {
        letGo()
        resolve(code ?? undefined)
      }, LAST_WORDS_MS)
    }))
    return { pid: child.pid ?? 0, ended, output: () => tail.text, end: async () => (over ? undefined : endTree(child.pid ?? 0)), letGo }
  }

  /** Through the helper, which opens it without the focus and lets Windows ask for rights. It stays open when the app closes. */
  const helped = async ({ exe, line, folder, asAdmin }: Command, window: StepWindow): Promise<Running> => {
    const show = { hidden: 0, minimised: 7, normal: 4 }[window]
    const base64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')
    const child = await opened(helper, ['--start', String(show), ...[folder, exe, line].map(base64), ...(asAdmin ? ['runas', base64(asAdmin.file), asAdmin.hash] : [])], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    return new Promise((resolve, reject) => {
      let finish: (code: number | undefined) => void = () => undefined
      const ended = new Promise<number | undefined>((done) => (finish = done))
      let text = ''
      let pid: number | undefined
      let code: number | undefined
      let over = false
      child.stdin?.on('error', () => undefined)
      child.stdout?.on('data', (chunk: Buffer) => {
        text += chunk.toString('latin1')
        const started = /^started (\d+)\r?$/m.exec(text)
        if (pid === undefined && started) {
          pid = Number(started[1])
          resolve({
            pid, ended, output: () => undefined,
            end: async () => (over ? undefined : endTree(pid!)),
            letGo: () => {
              child.stdin?.end()
              child.unref()
            }
          })
        }
        const last = /^ended (-?\d+)\r?$/m.exec(text)
        if (last) code = Number(last[1])
      })
      child.once('close', () => {
        over = true
        finish(code)
        if (/^changed\r?$/m.test(text)) return reject(new Error('The file is not the one that you chose. Look at it, and then choose it again.'))
        const failed = /^failed (\d+)/m.exec(text)?.[1]
        reject(new Error(START_ERRORS[failed ?? ''] ?? `Windows could not start it${failed ? ` (error ${failed})` : ''}.`))
      })
    })
  }

  const plain = async ({ exe, line, folder }: Command, window: StepWindow): Promise<Running> => {
    const child = await opened(exe, line ? [line] : [], { cwd: folder, detached: true, stdio: 'ignore', windowsHide: window === 'hidden', ...asWritten(exe) })
    let over = false
    const ended = new Promise<number | undefined>((resolve) => child.once('exit', (code) => {
      over = true
      resolve(code ?? undefined)
    }))
    return { pid: child.pid ?? 0, ended, output: () => undefined, end: async () => (over ? undefined : endTree(child.pid ?? 0)), letGo: () => child.unref() }
  }

  return {
    async start(command, window, wait) {
      const canHelp = existsSync(helper)
      if (command.asAdmin && !canHelp) throw new Error('The part of the app that asks Windows for administrator rights is missing. Install the app again.')
      try {
        if (window === 'hidden' && wait && !command.asAdmin) return await watched(command)
        return await (canHelp ? helped : plain)(command, window)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        // It wants to run as administrator. Only Windows can ask for that.
        if (code && NEEDS_RIGHTS.has(code) && canHelp) return helped(command, window)
        if (!code) throw error
        throw new Error(code === 'ENOENT' ? START_ERRORS[2]! : NEEDS_RIGHTS.has(code) ? START_ERRORS[5]! : 'Windows could not start it.')
      }
    }
  }
}

export interface Opened {
  pid: number
  /** Milliseconds since 1970. */
  at: number
}

/** What is still open of these programs and of all that they started, with its files. */
export type FindOpen = (programs: Opened[]) => Promise<{ pid: number; path: string }[]>

/** See `--tree` in native/overlay-helper/Start.cs. */
export const createFinder = (helper: string): FindOpen => (programs) =>
  new Promise((resolve, reject) => {
    const child = spawn(helper, ['--tree', ...programs.flatMap(({ pid, at }) => [String(pid), String(Math.round(at))])], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, shell: false })
    const parts: Buffer[] = []
    child.stdout.on('data', (part: Buffer) => parts.push(part))
    child.once('error', reject)
    child.once('close', () => resolve([...Buffer.concat(parts).toString('utf8').matchAll(/^one (\d+)\|(.*?)\r?$/gm)].map(([, pid, path]) => ({ pid: Number(pid), path: path! }))))
  })
