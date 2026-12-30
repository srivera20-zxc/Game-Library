import { createHash } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import type { Run } from '../providers/system'

/** Copies what a game keeps in the registry. Only reads: nothing here can write to it. */

/** Unity writes these itself: what the PC is like, which screen was used and who the player is for its statistics. */
const NOT_SAVES = /^(?:unity[ ._]|unityselectmonitor|screenmanager |.*(?:token|password|credential|secret|session|auth|cookie|e-?mail|user_?id|account|device_?id|telemetry|analytics).*)/i
const SIGN_IN = /eyJ[\w-]{10,}\.[\w-]{5,}/
const MOST_BYTES = 8 * 1024 * 1024
export const isUserKey = (key: string): boolean => /^HKCU\\Software\\[^\x00-\x1f\\"%]{1,120}\\[^\x00-\x1f\\"%]{1,120}$/.test(key)

/** The values that can be saves, in the form of a .reg file. undefined when there are none. */
export function cleanReg(text: string): string | undefined {
  // A long value goes on over several lines, each with a backslash at the end.
  const lines = text.replace(/^\uFEFF/, '').replace(/\\\r?\n\s*/g, '').split(/\r?\n/)
  const kept: string[] = []
  let count = 0
  for (const line of lines) {
    const [, name, value = ''] = /^"((?:[^"\\]|\\.)*)"=(.*)$/.exec(line) ?? []
    if (name === undefined) {
      if (line.startsWith('[')) kept.push('', line)
      continue
    }
    const hex = /^hex(?:\([0-9a-f]\))?:(.*)$/i.exec(value)?.[1]
    const words = hex === undefined ? value : Buffer.from(hex.replace(/[^0-9a-f]/gi, ''), 'hex').toString('latin1').replaceAll('\0', '')
    if (NOT_SAVES.test(name) || SIGN_IN.test(words)) continue
    kept.push(line)
    count++
  }
  return count === 0 ? undefined : `Windows Registry Editor Version 5.00\r\n${kept.join('\r\n')}\r\n`
}

export interface FromRegistry {
  text: string
  hash: string
}

/** `temp`: a file of the app's own. */
export async function readUserKey(run: Run, key: string, temp: string): Promise<FromRegistry | undefined> {
  if (!isUserKey(key)) return undefined
  try {
    await run('reg.exe', ['export', key, temp, '/y'])
    const raw = await readFile(temp)
    const text = raw.length > MOST_BYTES ? undefined : cleanReg(raw.toString('utf16le'))
    return text === undefined ? undefined : { text, hash: createHash('sha256').update(text).digest('hex') }
  } catch {
    // Most games have nothing there.
    return undefined
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}
