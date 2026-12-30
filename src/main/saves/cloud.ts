import { open } from 'node:fs/promises'
import { CannotChange } from '../mods/files'

const CHUNK = 1024 * 1024
/** A cloud app that gives nothing for this long is closed, signed out or offline. */
const PATIENCE_MS = 90_000

const NOT_COMING = 'This backup is only in the cloud, and its app did not bring it to this PC. Open that app and check that it is signed in and online. Or right-click the file in Explorer, choose “Always keep on this device”, and try again.'

/** Reads a file to its end, which makes Windows ask the app of the cloud for it. */
export async function fetchFile(path: string, size: number, guard: () => Promise<void>, onDone: (bytes: number) => void, patience = PATIENCE_MS): Promise<void> {
  const inTime = async <T>(run: Promise<T>): Promise<T> => {
    let timer: NodeJS.Timeout | undefined
    // The answer can still come after the time is up, and nobody waits for it then.
    run.catch(() => undefined)
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new CannotChange(NOT_COMING)), patience) })
    return Promise.race([run, late]).finally(() => clearTimeout(timer))
  }
  try {
    const file = await inTime(open(path, 'r'))
    try {
      const buffer = Buffer.alloc(CHUNK)
      for (let at = 0; at < size; ) {
        await guard()
        const { bytesRead } = await inTime(file.read(buffer, 0, CHUNK, at))
        if (bytesRead === 0) break
        onDone((at += bytesRead))
      }
    } finally {
      void file.close().catch(() => undefined)
    }
  } catch (error) {
    // Windows has many codes for this, and Node knows none of them by name.
    throw (error as NodeJS.ErrnoException).code ? new CannotChange(NOT_COMING) : error
  }
}
