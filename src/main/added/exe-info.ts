import { open, type FileHandle } from 'node:fs/promises'

/** What a Windows program says about itself, in the words of whoever built it. */
export interface ExeInfo {
  product?: string
  description?: string
  version?: string
}

const VERSION_RESOURCE = 16
const MOST_SECTIONS = 96
const MOST_BYTES = 256 * 1024

/** Reads only the few parts of the file that matter, so the size of the program does not. Never throws. */
export async function readExeInfo(path: string): Promise<ExeInfo> {
  let file: FileHandle | undefined
  try {
    file = await open(path, 'r')
    const version = await readVersionResource(file)
    return version ? { product: readString(version, 'ProductName'), description: readString(version, 'FileDescription'), version: readString(version, 'ProductVersion') ?? readString(version, 'FileVersion') } : {}
  } catch {
    return {}
  } finally {
    await file?.close().catch(() => undefined)
  }
}

/** Follows the PE format: headers, the section that holds the resources, then type, name and language. */
async function readVersionResource(file: FileHandle): Promise<Buffer | undefined> {
  const read = async (at: number, length: number): Promise<Buffer> => {
    if (length <= 0 || length > MOST_BYTES) throw new Error('Unexpected size.')
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await file.read(buffer, 0, length, at)
    return buffer.subarray(0, bytesRead)
  }
  const start = (await read(0, 64)).readUInt32LE(0x3c)
  const header = await read(start, 24)
  if (header.toString('latin1', 0, 4) !== 'PE\0\0') return undefined
  const sectionCount = Math.min(header.readUInt16LE(6), MOST_SECTIONS)
  const optionalSize = header.readUInt16LE(20)
  const optional = await read(start + 24, optionalSize)
  const resources = optional.readUInt32LE((optional.readUInt16LE(0) === 0x20b ? 112 : 96) + 16)
  if (resources === 0) return undefined

  const sections = await read(start + 24 + optionalSize, sectionCount * 40)
  const offsetOf = (address: number): number => {
    for (let at = 0; at + 40 <= sections.length; at += 40) {
      const from = sections.readUInt32LE(at + 12)
      if (address >= from && address < from + sections.readUInt32LE(at + 16)) return address - from + sections.readUInt32LE(at + 20)
    }
    throw new Error('Not in any section.')
  }
  const root = offsetOf(resources)
  /** The entry with this number, or the first one. */
  const entry = async (folder: number, wanted?: number): Promise<number | undefined> => {
    const head = await read(root + folder, 16)
    const count = head.readUInt16LE(12) + head.readUInt16LE(14)
    if (count === 0) return undefined
    const list = await read(root + folder + 16, count * 8)
    for (let at = 0; at + 8 <= list.length; at += 8) {
      if (wanted === undefined || list.readUInt32LE(at) === wanted) return list.readUInt32LE(at + 4) & 0x7fffffff
    }
    return undefined
  }
  const type = await entry(0, VERSION_RESOURCE)
  const name = type === undefined ? undefined : await entry(type)
  const language = name === undefined ? undefined : await entry(name)
  if (language === undefined) return undefined
  const data = await read(root + language, 8)
  return read(offsetOf(data.readUInt32LE(0)), Math.min(data.readUInt32LE(4), MOST_BYTES))
}

/** Each string has its length in the word after the first, then its type, its name and its value. */
function readString(version: Buffer, key: string): string | undefined {
  const at = version.indexOf(Buffer.from(`${key}\0`, 'utf16le'))
  if (at < 6 || version.readUInt16LE(at - 4) === 0) return undefined
  let from = at + (key.length + 1) * 2
  if (from % 4 !== 0) from += 2
  const text = version.toString('utf16le', from).split('\0', 1)[0]!.trim()
  return text && text.length <= 200 ? text : undefined
}
