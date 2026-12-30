import { spawn } from 'node:child_process'
import { lstat, realpath } from 'node:fs/promises'
import { win32 } from 'node:path'
import { argumentsProblem, fillArguments, knownOf, splitArguments, usualArguments, type EmulatorKind } from '../../shared/emulators'
import { isInside } from '../storage/steam-leftovers'

/** Starts emulators. Every argument is handed to Windows on its own, never through a shell. */

export interface Command {
  exe: string
  args: string[]
}

export interface Start {
  kind?: EmulatorKind
  exe: string
  /** The user's own arguments, for the game or for the emulator. */
  args?: string
  fullscreen: boolean
  /** The file that the emulator gets. */
  path: string
  /** The game is this folder. */
  root?: string
  /** The path of a core of RetroArch. */
  core?: string
}

/** The reason why it cannot be started, or the command. */
export function buildCommand({ kind, exe, args, fullscreen, path, root, core }: Start): Command | string {
  const known = knownOf(kind)
  const usual = root && known?.folderArgs ? [fullscreen && known.fullscreen, known.folderArgs].filter(Boolean).join(' ') : usualArguments(kind, fullscreen)
  const text = args ?? usual
  const problem = argumentsProblem(text, false)
  if (problem) return `Its arguments cannot be used. ${problem}`
  const name = root && known?.folderArgs ? win32.basename(root) : win32.basename(path, win32.extname(path))
  const parts = splitArguments(text)!
  if (!core && parts.some((part) => part.includes('%CORE%'))) return 'RetroArch has no core for this system. Get one in RetroArch, under Main Menu, Load Core.'
  // Everything else begins with a drive. A bare name could be taken for an option, or for a file with more options.
  if (/^[-/@+]/.test(name) && parts.some((part) => part.startsWith('%NAME%'))) return 'The name of its file begins with a sign that the emulator would take for an option. Give the file another name.'
  return { exe, args: fillArguments(parts, { '%GAME%': path, '%FOLDER%': win32.dirname(path), '%NAME%': name, ...(core && { '%CORE%': core }) }) }
}

/** Whether a file is really in this folder, and not somewhere else through a link. */
export async function isReally(path: string, folder: string): Promise<boolean> {
  if (!isInside(path, folder)) return false
  try {
    if (!(await lstat(path)).isFile()) return false
    const [file, root] = await Promise.all([realpath(path), realpath(folder)])
    return isInside(file, root)
  } catch {
    return false
  }
}

export interface Started {
  pid: number
  /** Resolves when the program has ended. */
  ended: Promise<void>
}

/** Windows' own words are "spawn UNKNOWN" or "spawn EACCES" for a program that wants to run as administrator. */
const START_ERRORS: Record<string, string> = {
  EACCES: 'Windows did not let the app start it. If it is set to run as administrator, turn that off in its properties.',
  ENOENT: 'The program is not there any more.'
}

export const startProgram = ({ exe, args }: Command): Promise<Started> =>
  new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd: win32.dirname(exe), detached: true, stdio: 'ignore', shell: false, windowsHide: false })
    const ended = new Promise<void>((done) => child.once('exit', () => done()))
    child.once('error', (error: NodeJS.ErrnoException) => reject(new Error(START_ERRORS[error.code === 'UNKNOWN' ? 'EACCES' : (error.code ?? '')] ?? error.message)))
    child.once('spawn', () => {
      child.unref()
      resolve({ pid: child.pid!, ended })
    })
  })
