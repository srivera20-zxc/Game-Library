import { open } from 'node:fs/promises'

const MOST_BYTES = 256 * 1024

/** The title in a PARAM.SFO, the small file in which a PlayStation game says its name. Never throws. */
export async function readSfoTitle(path: string): Promise<string | undefined> {
  const file = await open(path, 'r').catch(() => undefined)
  if (!file) return undefined
  try {
    const { size } = await file.stat()
    const data = Buffer.alloc(Math.min(size, MOST_BYTES))
    await file.read(data, 0, data.length, 0)
    return titleOf(data)
  } catch {
    return undefined
  } finally {
    await file.close().catch(() => undefined)
  }
}

/** A header, a list with 16 bytes for each value, then the names and the values. */
function titleOf(data: Buffer): string | undefined {
  if (data.readUInt32BE(0) !== 0x00505346) return undefined
  const [names, values, count] = [data.readUInt32LE(8), data.readUInt32LE(12), data.readUInt32LE(16)]
  const text = (at: number, most: number): string => data.toString('utf8', at, Math.min(at + most, data.length)).split('\0', 1)[0]!
  for (let i = 0; i < Math.min(count, 200); i++) {
    const at = 20 + i * 16
    if (text(names + data.readUInt16LE(at), 32) !== 'TITLE') continue
    return text(values + data.readUInt32LE(at + 12), data.readUInt32LE(at + 4)).replace(/[\s™®©]+/g, ' ').trim().slice(0, 120) || undefined
  }
  return undefined
}
