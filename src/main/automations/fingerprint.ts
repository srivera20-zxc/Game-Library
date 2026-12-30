import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { win32 } from 'node:path'

/** What a file was like when the user chose it. */
export interface Fingerprint {
  bytes: number
  changedAt: number
  hash: string
}

/** Reading it all takes a moment, so for larger ones the size and time are enough while they are the same. */
const SMALL = 16 * 1024 * 1024

const hashOf = (path: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(path).on('data', (part) => hash.update(part)).once('error', reject).once('end', () => resolve(hash.digest('hex')))
  })

export async function fingerprint(path: string): Promise<Fingerprint> {
  const info = await stat(path)
  if (!info.isFile()) throw new Error('This is not a file.')
  return { bytes: info.size, changedAt: Math.round(info.mtimeMs), hash: await hashOf(path) }
}

/** Whether a program without administrator rights can change this file. It only asks Windows, and changes nothing. */
export async function isChangeable(path: string): Promise<boolean> {
  const folder = win32.normalize(path).toLowerCase()
  const isGuarded = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.SystemRoot].some((root) => root && folder.startsWith(`${root.toLowerCase()}\\`))
  if (!isGuarded) return true
  // Some programs, such as Steam, open their own folder there to everyone.
  try {
    await (await open(path, 'r+')).close()
    return true
  } catch (error) {
    return !['EPERM', 'EACCES', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')
  }
}

/** `quick`: does not read large files that look the same. */
export async function compare(path: string, known: Fingerprint, quick = true): Promise<'same' | 'changed' | 'gone'> {
  const info = await stat(path).catch(() => undefined)
  if (!info?.isFile()) return 'gone'
  if (info.size !== known.bytes) return 'changed'
  if (quick && info.size > SMALL && Math.round(info.mtimeMs) === known.changedAt) return 'same'
  // A copy of the same file has another time, and is no other file.
  return (await hashOf(path).catch(() => undefined)) === known.hash ? 'same' : 'changed'
}
