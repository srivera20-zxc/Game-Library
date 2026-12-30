import { open } from 'node:fs/promises'
import { win32 } from 'node:path'
import { FILE_KINDS, type FileKind, type StepWindow } from '../../shared/automations'
import { exists, readRegistry, type Run } from '../providers/system'
import type { Command } from './start'

/** Turns the file of a step and its arguments into one command line. Windows has nothing else: a list of arguments is quoted into a line either way. */

const system = (...path: string[]): string => win32.join(process.env.SystemRoot ?? 'C:\\Windows', ...path)

/** On a drive of this PC, and one that Windows takes as it is. */
export const isStepFile = (path: unknown): path is string => typeof path === 'string' && path.length <= 1000 && /^[a-z]:\\[^\x00-\x1f"<>|?*:]+$/i.test(path) && !path.split('\\').includes('..') && kindOf(path) !== undefined
export const kindOf = (path: string): FileKind | undefined => {
  const type = win32.extname(path).slice(1).toLowerCase()
  return Object.hasOwn(FILE_KINDS, type) ? FILE_KINDS[type] : undefined
}

/** As programs written in C and most others take a line apart: https://learn.microsoft.com/cpp/c-language/parsing-c-command-line-arguments */
export function quote(arg: string): string {
  if (arg !== '' && !/[\s"]/.test(arg)) return arg
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`
}

/**
 * cmd.exe reads a line in its own way, so what is harmless elsewhere can become a command there ("BatBadBut", CVE-2024-24576).
 * This is what Rust's standard library does: everything between quotation marks, two of them for one inside, and a percent sign that cannot begin a variable.
 */
export function batchLine(file: string, args: readonly string[]): string {
  if ([file, ...args].some((part) => /[\x00-\x1f]/.test(part))) throw new Error('An argument of a .bat file cannot have more than one line.')
  const percent = (text: string): string => text.replaceAll('%', '%%cd:~,%')
  const one = (arg: string): string => `"${percent(arg.replace(/(\\*)"/g, '$1$1""').replace(/(\\+)$/, '$1$1'))}"`
  const line = `/e:ON /v:OFF /d /c "${[`"${percent(file)}"`, ...args.map(one)].join(' ')}"`
  if (line.length > 8000) throw new Error('The arguments are too long for a .bat file.')
  return line
}

/** The program that runs a kind of file, when that is not Windows itself. undefined when it is not on this PC. */
export type FindHost = (kind: FileKind, path: string) => Promise<string | undefined>

const first = async (paths: (string | undefined)[]): Promise<string | undefined> => {
  for (const path of paths) if (path && (await exists(path))) return path
  return undefined
}

export function createHosts(run: Run, local: string): FindHost {
  const value = (key: string, name?: string): Promise<string | undefined> => readRegistry(run, key, name).catch(() => undefined)

  const autoHotkey = async (path: string): Promise<string | undefined> => {
    const folders = (await Promise.all(['HKLM\\SOFTWARE\\AutoHotkey', 'HKCU\\SOFTWARE\\AutoHotkey', 'HKLM\\SOFTWARE\\WOW6432Node\\AutoHotkey'].map((key) => value(key, 'InstallDir')))).filter((folder) => folder !== undefined)
    const roots = [...new Set([...folders, win32.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'AutoHotkey'), win32.join(local, 'Programs', 'AutoHotkey')])]
    const newer = roots.flatMap((root) => [win32.join(root, 'v2', 'AutoHotkey64.exe'), win32.join(root, 'v2', 'AutoHotkey32.exe')])
    const older = roots.flatMap((root) => [win32.join(root, 'v1.1.37.02', 'AutoHotkeyU64.exe'), win32.join(root, 'AutoHotkeyU64.exe'), win32.join(root, 'AutoHotkey.exe')])
    // A script can say which version it is for. Without that, the newer one is the better guess.
    const wantsOld = /^\s*#Requires\s+AutoHotkey\s+(?:>=?|=)?\s*v?1/im.test(await beginningOf(path))
    return first(wantsOld ? older : [...newer, ...older])
  }

  const python = async (): Promise<string | undefined> => {
    const launcher = await first([system('py.exe'), win32.join(local, 'Programs', 'Python', 'Launcher', 'py.exe')])
    return launcher ?? first([await value('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\python.exe'), await value('HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\python.exe')])
  }

  return async (kind, path) => {
    if (kind === 'program') return path
    if (kind === 'batch') return system('System32', 'cmd.exe')
    if (kind === 'powershell') return first([system('System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')])
    if (kind === 'script') return first([system('System32', 'cscript.exe')])
    return kind === 'python' ? python() : autoHotkey(path)
  }
}

async function beginningOf(path: string): Promise<string> {
  const file = await open(path, 'r').catch(() => undefined)
  if (!file) return ''
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(16 * 1024), 0, 16 * 1024, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } catch {
    return ''
  } finally {
    await file.close()
  }
}

/** `host`: what FindHost gave for this file. */
export function buildCommand(kind: FileKind, path: string, host: string, args: readonly string[], folder: string, window: StepWindow): Command {
  const line = (...parts: string[]): string => parts.map(quote).join(' ')
  switch (kind) {
    case 'program':
      return { exe: path, line: line(...args), folder }
    case 'batch':
      return { exe: host, line: batchLine(path, args), folder }
    case 'powershell':
      // Windows runs no scripts at first. This allows it for this one process and changes no setting. `-File` takes the rest as text, not as commands.
      return { exe: host, line: line('-NoLogo', '-NoProfile', ...(window === 'hidden' ? ['-NonInteractive'] : []), '-ExecutionPolicy', 'Bypass', '-File', path, ...args), folder }
    case 'script':
      return { exe: host, line: line('//Nologo', path, ...args), folder }
    case 'autohotkey':
      // Without it, a mistake in the script opens a message that nobody sees.
      return { exe: host, line: line('/ErrorStdOut', path, ...args), folder }
    case 'python':
      return { exe: host, line: line(path, ...args), folder }
  }
}

/** 2: a program with windows of its own, 3: one for the console. From the head of the file. undefined when it is no program. */
export async function subsystemOf(path: string): Promise<number | undefined> {
  const file = await open(path, 'r').catch(() => undefined)
  if (!file) return undefined
  try {
    const read = async (at: number, length: number): Promise<Buffer> => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at)
      return buffer.subarray(0, bytesRead)
    }
    const at = (await read(0, 64)).readUInt32LE(0x3c)
    const head = await read(at, 96)
    return head.toString('latin1', 0, 4) === 'PE\0\0' ? head.readUInt16LE(24 + 68) : undefined
  } catch {
    return undefined
  } finally {
    await file.close()
  }
}
