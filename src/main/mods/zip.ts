import { open, mkdir, type FileHandle } from 'node:fs/promises'
import { win32 } from 'node:path'
import { PassThrough } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { crc32, createInflateRaw } from 'node:zlib'
import { BadArchive, type Entry } from './limits'

/** Reads .zip files without another program. Trusts only the list at the end of the file, and holds the content to what that list says. */

export interface ZipEntry extends Entry {
  method: number
  crc: number
  packed: number
  at: number
}

const END = 0x06054b50
const END64 = 0x06064b50
const LOCATOR64 = 0x07064b50
const LISTED = 0x02014b50
const LOCAL = 0x04034b50
const END_SIZE = 22
const BIGGEST_LIST = 64 * 1024 * 1024
const IS_LINK = 0xa000
const TYPE = 0xf000
const REPARSE = 0x400

const cut = (): BadArchive => new BadArchive('The archive is damaged or not complete. Download it again.')

async function read(file: FileHandle, at: number, size: number): Promise<Buffer> {
  const buffer = Buffer.alloc(size)
  const { bytesRead } = at < 0 ? { bytesRead: 0 } : await file.read(buffer, 0, size, at)
  if (bytesRead !== size) throw cut()
  return buffer
}

/** Numbers above 2 to the power of 53 are not sizes of anything here. */
function large(buffer: Buffer, at: number): number {
  if (at + 8 > buffer.length) throw cut()
  const value = buffer.readBigUInt64LE(at)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw cut()
  return Number(value)
}

async function findList(file: FileHandle, size: number): Promise<{ at: number; size: number; count: number }> {
  const tail = await read(file, Math.max(0, size - END_SIZE - 0xffff), Math.min(size, END_SIZE + 0xffff))
  let end = tail.length - END_SIZE
  while (end >= 0 && !(tail.readUInt32LE(end) === END && end + END_SIZE + tail.readUInt16LE(end + 20) === tail.length)) end--
  if (end < 0) throw cut()
  const list = { count: tail.readUInt16LE(end + 10), size: tail.readUInt32LE(end + 12), at: tail.readUInt32LE(end + 16) }
  const more = end - 20
  if (more >= 0 && tail.readUInt32LE(more) === LOCATOR64) {
    const record = await read(file, large(tail, more + 8), 56)
    if (record.readUInt32LE(0) !== END64) throw cut()
    return { count: large(record, 32), size: large(record, 40), at: large(record, 48) }
  }
  return list
}

/** Old programs write names in the letters of their own PC. */
function nameOf(raw: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch {
    return new TextDecoder('windows-1252').decode(raw)
  }
}

export async function listZip(file: FileHandle, size: number): Promise<ZipEntry[]> {
  const place = await findList(file, size)
  if (place.size > BIGGEST_LIST || place.at + place.size > size) throw cut()
  const list = await read(file, place.at, place.size)
  const entries: ZipEntry[] = []
  let at = 0
  for (let i = 0; i < place.count; i++) {
    if (at + 46 > list.length || list.readUInt32LE(at) !== LISTED) throw cut()
    const [system, flags, method] = [list.readUInt8(at + 5), list.readUInt16LE(at + 8), list.readUInt16LE(at + 10)]
    const crc = list.readUInt32LE(at + 16)
    let [packed, bytes, local] = [list.readUInt32LE(at + 20), list.readUInt32LE(at + 24), list.readUInt32LE(at + 42)]
    const [nameSize, extraSize, noteSize] = [list.readUInt16LE(at + 28), list.readUInt16LE(at + 30), list.readUInt16LE(at + 32)]
    const attributes = list.readUInt32LE(at + 38)
    const next = at + 46 + nameSize + extraSize + noteSize
    if (next > list.length) throw cut()
    const name = nameOf(list.subarray(at + 46, at + 46 + nameSize))
    const extra = list.subarray(at + 46 + nameSize, at + 46 + nameSize + extraSize)
    for (let from = 0; from + 4 <= extra.length; from += 4 + extra.readUInt16LE(from + 2)) {
      if (extra.readUInt16LE(from) !== 1) continue
      let value = from + 4
      const take = (): number => large(extra, (value += 8) - 8)
      if (bytes === 0xffffffff) bytes = take()
      if (packed === 0xffffffff) packed = take()
      if (local === 0xffffffff) local = take()
    }
    const isFolder = /[\\/]$/.test(name)
    const type = system === 3 || system === 19 ? (attributes >>> 16) & TYPE : 0
    if (type === IS_LINK || attributes & REPARSE) throw new BadArchive('The archive holds a link to another place, which the app does not unpack.')
    if (type !== 0 && type !== 0x8000 && type !== 0x4000) throw new BadArchive('The archive holds something that is not a file.')
    if (flags & 1) throw new BadArchive('The archive has a password. Unpack it yourself, and pack it again as a .zip without one.')
    if (!isFolder && method !== 0 && method !== 8) throw new BadArchive('The archive is packed in a way that the app cannot read. Unpack it yourself, and pack it again as a .zip.')
    entries.push({ name, isFolder, bytes: isFolder ? 0 : bytes, method, crc, packed, at: local })
    at = next
  }
  // Files that share their packed content are how a small archive unpacks to far too much.
  if (entries.reduce((sum, { packed }) => sum + packed, 0) > size) throw cut()
  return entries
}

async function* chunksOf(file: FileHandle, at: number, size: number): AsyncGenerator<Buffer> {
  for (let done = 0; done < size; ) {
    const chunk = await read(file, at + done, Math.min(size - done, 1024 * 1024))
    done += chunk.length
    yield chunk
  }
}

async function startOf(file: FileHandle, size: number, entry: ZipEntry): Promise<number> {
  const head = await read(file, entry.at, 30)
  if (head.readUInt32LE(0) !== LOCAL) throw cut()
  const start = entry.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
  if (start + entry.packed > size) throw cut()
  return start
}

/** The content of one file as it is packed, which is not checked. */
export async function* packedOf(file: FileHandle, size: number, entry: ZipEntry): AsyncGenerator<Buffer> {
  yield* chunksOf(file, await startOf(file, size, entry), entry.packed)
}

/** Gives what one file holds, and ends when that is more, less or something else than the list says. */
export async function readEntry(file: FileHandle, size: number, entry: ZipEntry, take: (chunk: Buffer) => Promise<void> | void): Promise<void> {
  const start = await startOf(file, size, entry)
  let written = 0
  let crc = 0
  const packed = chunksOf(file, start, entry.packed)
  await pipeline(packed, entry.method === 8 ? createInflateRaw() : new PassThrough(), async (source: AsyncIterable<Buffer>) => {
    for await (const chunk of source) {
      written += chunk.length
      if (written > entry.bytes) throw cut()
      crc = crc32(chunk, crc)
      await take(chunk)
    }
  }).catch((error: unknown) => {
    throw (error as NodeJS.ErrnoException).code?.startsWith('Z_') ? cut() : error
  })
  if (written !== entry.bytes || crc !== entry.crc) throw cut()
}

async function unpackOne(file: FileHandle, size: number, entry: ZipEntry, to: string): Promise<void> {
  // Fails when the file is there already, as when two names are one to Windows.
  const target = await open(to, 'wx')
  try {
    await readEntry(file, size, entry, (chunk) => target.writeFile(chunk))
  } finally {
    await target.close()
  }
}

export async function unpackZip(file: FileHandle, size: number, entries: ZipEntry[], paths: Map<Entry, string>, to: string): Promise<void> {
  for (const entry of entries) {
    const path = paths.get(entry)
    if (!path) continue
    const target = win32.join(to, path)
    await mkdir(win32.dirname(target), { recursive: true })
    try {
      await unpackOne(file, size, entry, target)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new BadArchive(`The archive holds “${path}” twice.`)
      throw error
    }
  }
}
