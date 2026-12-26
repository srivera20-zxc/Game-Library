import { realSystem, steamGameOpen, type Run } from '../providers/system'
import type { Process } from './helper'

/**
 * Watches programs without PowerShell, which Steam asks players to close while a VAC game runs:
 * https://help.steampowered.com/en/faqs/view/22C0-03D0-AE4B-04E8
 */
export interface ProcessSource {
  /** Every program with its full file name. Takes about 0.6 seconds. */
  list(): Promise<Process[]>
  /** Which of these still run. Takes about 0.05 seconds. */
  alive(processes: Process[]): Promise<Process[]>
  /** See steamGameOpen in providers/system.ts. */
  steamGameOpen(): Promise<boolean>
}

/** qprocess shortens long names, and tasklist writes other alphabets in an older encoding. */
const SHORT_NAME = 12
export const plain = (name: string): string => name.toLowerCase().replace(/[^\x20-\x7e]/g, '?')

export const sameFileName = (a: string, b: string): boolean => plain(a) === plain(b)

/** The part of a name that every source gives. */
export const shortName = (name: string): string => plain(name).slice(0, SHORT_NAME)

/** Works when one of the names, or both, came from qprocess. */
export const sameShortName = (a: string, b: string): boolean => shortName(a) === shortName(b)

export function parseTasklist(output: string): Process[] {
  return [...output.matchAll(/^"([^"]+)","(\d+)"/gm)].map(([, name, pid]) => ({ name: name!, pid: Number(pid) }))
}

/** Gives the start of each name. The columns are user, session, session number, process number and name. */
export function parseQprocess(output: string): Process[] {
  return [...output.matchAll(/^.*?\s\d+\s+(\d+)\s{2}(\S.*?)(?:\.\.\.)?\s*$/gm)].map(([, pid, name]) => ({ name: name!, pid: Number(pid) }))
}

/** `heard` gets every answer too, so that nobody else has to ask. `full`: with whole names. It must not throw. */
export function createProcessSource(run: Run = realSystem.run, heard?: (list: Process[], full: boolean) => void): ProcessSource & { names(): Promise<Process[]> } {
  let quick = true

  const list = async (): Promise<Process[]> => {
    const found = parseTasklist(await run('tasklist.exe', ['/FO', 'CSV', '/NH']))
    if (found.length === 0) throw new Error('Windows did not return its list of programs.')
    heard?.(found, true)
    return found
  }

  const names = async (): Promise<Process[]> => {
    if (quick) {
      const found = parseQprocess(await run('qprocess.exe', ['*']).catch(() => ''))
      if (found.length > 0) {
        heard?.(found, false)
        return found
      }
      // Some editions of Windows do not have it.
      quick = false
    }
    return list()
  }

  return {
    list,
    names,
    alive: async (processes) => {
      const running = new Map((await names()).map(({ pid, name }) => [pid, shortName(name)]))
      return processes.filter(({ pid, name }) => running.get(pid) === shortName(name))
    },
    steamGameOpen: () => steamGameOpen(run)
  }
}
