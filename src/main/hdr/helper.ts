import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { createInterface } from 'node:readline'
import { HELPER_SCRIPT } from './script'

/** `waiting`: switched on, but Windows is not showing it, for example to save battery. */
export type HdrMode = 'unsupported' | 'off' | 'waiting' | 'on'

export interface Display {
  /** Windows' device path for the monitor. Unlike its number, it survives a restart. */
  id: string
  name: string
  main: boolean
  hdr: HdrMode
  /** For example `3840x2160`. */
  size: string
}

export interface Process {
  pid: number
  name: string
  /** Missing when the source gives names only. */
  path?: string
}

export interface Helper {
  displays(): Promise<Display[]>
  /** Resolves when Windows accepts the change, which is before the screen has switched. */
  setHdr(displayId: string, on: boolean): Promise<void>
  processes(): Promise<Process[]>
  /** Ends it now. Unanswered calls reject. Safe to call again. */
  close(): void
}

/** Windows received the request and refused it, so nothing changed. */
export class Refused extends Error {}

export class HelperGone extends Error {
  constructor() {
    super('The display helper is not running.')
  }
}

const HDR_MODES: readonly string[] = ['unsupported', 'off', 'waiting', 'on'] satisfies HdrMode[]

/** Never throws. If PowerShell cannot start, calls reject. */
export function openHelper(): Helper {
  const powershell = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const child = execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', HELPER_SCRIPT], { windowsHide: true, maxBuffer: Infinity })
  const waiting: { lines: string[]; resolve(lines: string[]): void; reject(error: Error): void }[] = []
  let gone = false

  const end = (): void => {
    gone = true
    for (const call of waiting.splice(0)) call.reject(new HelperGone())
  }
  child.once('error', end)
  child.once('exit', end)
  // Writing to a helper that has just ended.
  child.stdin?.on('error', end)

  if (child.stdout) {
    createInterface({ input: child.stdout }).on('line', (line) => {
      const call = waiting[0]
      if (!call) return
      if (line !== '.' && !line.startsWith('!')) return void call.lines.push(line)
      waiting.shift()
      if (line === '.') call.resolve(call.lines)
      else call.reject(new Refused(line.slice(1)))
    })
  }

  const ask = (command: string): Promise<string[]> =>
    new Promise((resolve, reject) => {
      if (gone) return reject(new HelperGone())
      waiting.push({ lines: [], resolve, reject })
      child.stdin?.write(`${command}\n`)
    })

  return {
    displays: async () => (await ask('displays')).flatMap(parseDisplay),
    processes: async () => (await ask('processes')).flatMap(parseProcess),
    setHdr: async (id, on) => {
      if (/[\r\n]/.test(id)) throw new Refused('display')
      await ask(`hdr ${on ? 'on' : 'off'} ${id}`)
    },
    close: () => {
      end()
      child.kill()
    }
  }
}

function parseDisplay(line: string): Display[] {
  const [place, hdr, size, id, name] = line.split('\t')
  if (!hdr || !HDR_MODES.includes(hdr) || !size || !id) return []
  return [{ id, name: name || 'Monitor', main: place === 'main', hdr: hdr as HdrMode, size }]
}

function parseProcess(line: string): Process[] {
  const [pid, path] = line.split('\t')
  return pid && path ? [{ pid: Number(pid), path, name: win32.basename(path) }] : []
}
