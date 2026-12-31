import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises'
import { win32 } from 'node:path'
import { crc32 } from 'node:zlib'
import { BadArchive, type Entry } from './limits'

/**
 * Windows' own tar.exe unpacks .rar files, but leaves out files whose names have letters it does not expect, without a clear error.
 * So the app reads the list itself, and gives tar.exe a copy in which each file has a plain name. No name from the archive ever reaches it.
 * The layout is public: https://www.rarlab.com/technote.htm for version 5, and the notes in libarchive for version 4.
 */

export interface RarEntry extends Entry {
  /** Where the packed content is in the archive. */
  at: number
  packed: number
  /** Of the unpacked content, if the archive says it. */
  crc?: number
  /** Builds the start of this file for the copy, with another name. */
  head(name: string): Buffer
}

interface Rar {
  start: Buffer
  entries: RarEntry[]
  end: Buffer
}

const V5 = '526172211a070100'
const V4 = '526172211a0700'
const MOST_BLOCKS = 100_000
const MOST_HEADER = 2 * 1024 * 1024

const damaged = (): BadArchive => new BadArchive('The archive is damaged or not complete. Download it again.')
const PASSWORD = 'This archive has a password, so the app cannot read it.'
const PARTS = 'This archive is one part of several. The app needs a mod in one file.'
const LINK = 'The archive holds a link to another place, which the app does not unpack.'

/** Reads numbers one after another, and never past the end. */
class Reader {
  at = 0
  constructor(readonly data: Buffer) {}
  bytes(count: number): Buffer {
    if (count < 0 || this.at + count > this.data.length) throw damaged()
    return this.data.subarray(this.at, (this.at += count))
  }
  u8 = (): number => this.bytes(1).readUInt8()
  u16 = (): number => this.bytes(2).readUInt16LE()
  u32 = (): number => this.bytes(4).readUInt32LE()
  /** Seven bits in each byte, the lowest first. */
  vint(): number {
    let value = 0
    for (let i = 0; i < 8; i++) {
      const byte = this.u8()
      value += (byte & 0x7f) * 2 ** (7 * i)
      if (byte < 0x80) {
        if (!Number.isSafeInteger(value)) break
        return value
      }
    }
    throw damaged()
  }
}

function vint(value: number): Buffer {
  const bytes: number[] = []
  let rest = value
  do {
    bytes.push((rest % 128) + (rest >= 128 ? 128 : 0))
    rest = Math.floor(rest / 128)
  } while (rest > 0)
  return Buffer.from(bytes)
}
const u32 = (value: number): Buffer => {
  const data = Buffer.alloc(4)
  data.writeUInt32LE(value >>> 0)
  return data
}

async function readAt(file: FileHandle, at: number, count: number): Promise<Buffer> {
  const data = Buffer.alloc(count)
  let got = 0
  while (got < count) {
    const { bytesRead } = await file.read(data, got, count - got, at + got)
    if (bytesRead === 0) break
    got += bytesRead
  }
  return data.subarray(0, got)
}

/** One header of version 5, with its size and checksum in front. */
export function block5(body: Buffer): Buffer {
  const sized = Buffer.concat([vint(body.length), body])
  return Buffer.concat([u32(crc32(sized)), sized])
}

async function read5(file: FileHandle, size: number): Promise<Rar> {
  const entries: RarEntry[] = []
  let main: Buffer | undefined
  for (let at = 8, count = 0; at < size; count++) {
    if (count > MOST_BLOCKS) throw new BadArchive('This archive holds too many parts.')
    const first = new Reader(await readAt(file, at, 7))
    const sum = first.u32()
    const length = first.vint()
    if (length === 0 || length > MOST_HEADER) throw damaged()
    const lead = first.at
    const whole = await readAt(file, at + 4, lead - 4 + length)
    if (whole.length !== lead - 4 + length || crc32(whole) !== sum) throw damaged()
    const body = new Reader(whole.subarray(lead - 4))
    const type = body.vint()
    const flags = body.vint()
    const extra = flags & 1 ? body.vint() : 0
    const packed = flags & 2 ? body.vint() : 0
    const content = at + lead + length
    if (extra > length || content + packed > size) throw damaged()
    if (type === 4) throw new BadArchive(PASSWORD)
    if (type === 1) {
      const kind = body.vint()
      if (kind & 1) throw new BadArchive(PARTS)
      // Without its pointer to a second list of names, which the copy does not have.
      main = Buffer.concat([vint(1), vint(0), vint(kind & 4)])
    } else if (type === 2) {
      if (flags & 0x18) throw new BadArchive(PARTS)
      entries.push(file5(body, extra, packed, content))
    } else if (type === 5) break
    at = content + packed
  }
  if (!main) throw damaged()
  return { start: Buffer.concat([Buffer.from(V5, 'hex'), block5(main)]), entries, end: block5(Buffer.concat([vint(5), vint(0), vint(0)])) }
}

function file5(body: Reader, extra: number, packed: number, at: number): RarEntry {
  const kind = body.vint()
  const bytes = body.vint()
  body.vint()
  if (kind & 2) body.u32()
  const crc = kind & 4 ? body.u32() : undefined
  const how = body.vint()
  const system = body.vint()
  const name = body.bytes(body.vint()).toString('utf8')
  if (kind & 8) throw new BadArchive('The archive does not say how large its files are, so the app does not unpack it.')
  const rest = new Reader(body.data.subarray(body.data.length - extra))
  while (rest.at < rest.data.length) {
    const length = rest.vint()
    const record = new Reader(rest.bytes(length))
    const type = record.vint()
    if (type === 1) throw new BadArchive(PASSWORD)
    if (type === 5) throw new BadArchive(LINK)
  }
  const isFolder = (kind & 1) !== 0
  return {
    name, bytes: isFolder ? 0 : bytes, isFolder, at, packed, ...(crc !== undefined && { crc }),
    head: (plain) => block5(Buffer.concat([vint(2), vint(2), vint(packed), vint(crc === undefined ? 0 : 4), vint(bytes), vint(0x20), ...(crc === undefined ? [] : [u32(crc)]), vint(how), vint(system), vint(plain.length), Buffer.from(plain, 'latin1')]))
  }
}

/** One header of version 4. Its checksum is half of the usual one. */
export function block4(type: number, flags: number, body: Buffer): Buffer {
  const data = Buffer.alloc(7 + body.length)
  data.writeUInt8(type, 2)
  data.writeUInt16LE(flags, 3)
  data.writeUInt16LE(data.length, 5)
  body.copy(data, 7)
  data.writeUInt16LE(crc32(data.subarray(2)) & 0xffff, 0)
  return data
}

async function read4(file: FileHandle, size: number): Promise<Rar> {
  const entries: RarEntry[] = []
  let main: Buffer | undefined
  for (let at = 7, count = 0; at < size; count++) {
    if (count > MOST_BLOCKS) throw new BadArchive('This archive holds too many parts.')
    const lead = await readAt(file, at, 7)
    // Some archives have a few empty bytes after the last part.
    if (lead.length < 7) break
    const type = lead.readUInt8(2)
    const flags = lead.readUInt16LE(3)
    const length = lead.readUInt16LE(5)
    if (length < 7) throw damaged()
    if (type === 0x7b) break
    const whole = await readAt(file, at, length)
    if (whole.length !== length || (type !== 0x75 && (crc32(whole.subarray(2)) & 0xffff) !== whole.readUInt16LE(0))) throw damaged()
    const body = new Reader(whole.subarray(7))
    if (type === 0x73) {
      if (flags & 0x80) throw new BadArchive(PASSWORD)
      if (flags & 1) throw new BadArchive(PARTS)
      main = block4(0x73, flags & 8, Buffer.alloc(6))
      at += length
      continue
    }
    let packed = flags & 0x8000 ? body.u32() : 0
    if (type === 0x74 || type === 0x7a) {
      const entry = file4(body, flags, packed, at + length)
      packed = entry.packed
      if (type === 0x74) entries.push(entry)
    }
    if (at + length + packed > size) throw damaged()
    at += length + packed
  }
  if (!main) throw damaged()
  return { start: Buffer.concat([Buffer.from(V4, 'hex'), main]), entries, end: block4(0x7b, 0x4000, Buffer.alloc(0)) }
}

function file4(body: Reader, flags: number, lowPacked: number, at: number): RarEntry {
  if (flags & 3) throw new BadArchive(PARTS)
  if (flags & 4) throw new BadArchive(PASSWORD)
  const lowBytes = body.u32()
  const system = body.u8()
  const crc = body.u32()
  const time = body.u32()
  const version = body.u8()
  const method = body.u8()
  const length = body.u16()
  const attributes = body.u32()
  const [highPacked, highBytes] = flags & 0x100 ? [body.u32(), body.u32()] : [0, 0]
  const raw = body.bytes(length)
  const isLink = system === 3 ? (attributes & 0xf000) === 0xa000 : (attributes & 0x400) !== 0
  if (isLink) throw new BadArchive(LINK)
  const packed = lowPacked + highPacked * 2 ** 32
  const bytes = lowBytes + highBytes * 2 ** 32
  const isFolder = (flags & 0xe0) === 0xe0
  return {
    name: name4(raw, (flags & 0x200) !== 0), bytes: isFolder ? 0 : bytes, isFolder, at, packed, crc,
    head: (plain) => {
      const large = highPacked > 0 || highBytes > 0
      const start = Buffer.alloc(25 + (large ? 8 : 0))
      start.writeUInt32LE(lowPacked, 0)
      start.writeUInt32LE(lowBytes, 4)
      // As a file from Windows, with no rights of another system.
      start.writeUInt8(2, 8)
      start.writeUInt32LE(crc, 9)
      start.writeUInt32LE(time, 13)
      start.writeUInt8(version, 17)
      start.writeUInt8(method, 18)
      start.writeUInt16LE(plain.length, 19)
      start.writeUInt32LE(0x20, 21)
      if (large) {
        start.writeUInt32LE(highPacked, 25)
        start.writeUInt32LE(highBytes, 29)
      }
      return block4(0x74, 0x8000 | (flags & 0xf0) | (large ? 0x100 : 0), Buffer.concat([start, Buffer.from(plain, 'latin1')]))
    }
  }
}

/** A plain name, then what to change in it for the real one. */
function name4(raw: Buffer, isUnicode: boolean): string {
  const zero = raw.indexOf(0)
  if (!isUnicode) return raw.toString('latin1')
  if (zero < 0) return raw.toString('utf8')
  const plain = raw.subarray(0, zero)
  const packed = new Reader(raw.subarray(zero + 1))
  const high = packed.u8()
  const letters: number[] = []
  let flags = 0
  let left = 0
  while (packed.at < packed.data.length) {
    if (left === 0) {
      flags = packed.u8()
      left = 8
      if (packed.at >= packed.data.length) break
    }
    left -= 2
    const how = (flags >> left) & 3
    if (how === 0) letters.push(packed.u8())
    else if (how === 1) letters.push(packed.u8() | (high << 8))
    else if (how === 2) letters.push(packed.u16())
    else {
      const run = packed.u8()
      const change = run & 0x80 ? packed.u8() : undefined
      for (let i = 0; i < (run & 0x7f) + 2; i++) {
        const base = plain[letters.length] ?? 0x3f
        letters.push(change === undefined ? base : ((base + change) & 0xff) | (high << 8))
      }
    }
    if (letters.length > 2048) throw damaged()
  }
  return String.fromCharCode(...letters)
}

export async function listRar(file: FileHandle, size: number): Promise<Rar> {
  const start = (await readAt(file, 0, 8)).toString('hex')
  if (start === V5) return read5(file, size)
  if (start.startsWith(V4)) return read4(file, size)
  throw new BadArchive('This is not a .rar file, whatever its name says.')
}

const plainName = (index: number): string => `f${String(index).padStart(6, '0')}`

/** Writes the copy for tar.exe. Files that are not wanted stay in, because others can be packed together with them. */
export async function writePlainCopy(file: FileHandle, { start, entries, end }: Rar, to: string): Promise<void> {
  const target = await open(to, 'wx')
  try {
    await target.write(start)
    for (const [index, entry] of entries.entries()) {
      if (entry.isFolder) continue
      await target.write(entry.head(plainName(index)))
      for (let done = 0; done < entry.packed; ) {
        const part = await readAt(file, entry.at + done, Math.min(4 * 1024 * 1024, entry.packed - done))
        if (part.length === 0) throw damaged()
        await target.write(part)
        done += part.length
      }
    }
    await target.write(end)
  } finally {
    await target.close()
  }
}

/** Gives each unpacked file the name that it has in the archive, once it is what the list says. */
export async function nameFiles(entries: RarEntry[], paths: Map<Entry, string>, from: string, to: string): Promise<void> {
  for (const [index, entry] of entries.entries()) {
    const path = paths.get(entry)
    if (path === undefined) continue
    const plain = win32.join(from, plainName(index))
    let sum = 0
    let bytes = 0
    try {
      for await (const part of createReadStream(plain, { highWaterMark: 1024 * 1024 })) {
        sum = crc32(part as Buffer, sum)
        bytes += (part as Buffer).length
      }
    } catch {
      throw damaged()
    }
    if (bytes !== entry.bytes || (entry.crc !== undefined && sum !== entry.crc)) throw damaged()
    const target = win32.join(to, path)
    await mkdir(win32.dirname(target), { recursive: true })
    await rename(plain, target)
  }
  await rm(from, { recursive: true, force: true })
}
