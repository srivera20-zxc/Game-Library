import { createHash } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { crc32, createDeflateRaw } from 'node:zlib'

/** Writes .zip files that Windows can open too. For up to 65,000 files and less than 4 GB, which backups never reach. */

const LOCAL = 0x04034b50
const LISTED = 0x02014b50
const END = 0x06054b50
/** Names are in UTF-8. */
const UTF8 = 0x800
const VERSION = 20

/** The time as .zip files have it: in steps of two seconds, and never before 1980. */
function dosTime(at: number): number {
  const when = new Date(Math.max(at, Date.UTC(1980, 0, 2)))
  const day = (Math.min(when.getFullYear() - 1980, 127) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()
  return ((day << 16) | (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)) >>> 0
}

export class ZipWriter {
  private readonly list: Buffer[] = []
  private at = 0

  constructor(private readonly file: FileHandle) {}

  /** Writes one file and gives what was in it. Nothing of it counts when this fails. */
  async add(name: string, source: AsyncIterable<Buffer> | Iterable<Buffer>, mtime: number, packs = true): Promise<{ bytes: number; hash: string }> {
    const label = Buffer.from(name)
    const start = this.at
    let to = start + 30 + label.length
    let [bytes, crc] = [0, 0]
    const hash = createHash('sha256')
    async function* measured(): AsyncGenerator<Buffer> {
      for await (const chunk of source) {
        bytes += chunk.length
        crc = crc32(chunk, crc)
        hash.update(chunk)
        yield chunk
      }
    }
    const read = Readable.from(measured(), { objectMode: false })
    const deflate = packs ? createDeflateRaw() : undefined
    // An error in the source has to reach the loop below.
    if (deflate) read.on('error', (error) => deflate.destroy(error))
    try {
      for await (const chunk of (deflate ? read.pipe(deflate) : read) as AsyncIterable<Buffer>) {
        await this.write(chunk, to)
        to += chunk.length
      }
    } finally {
      read.destroy()
    }
    await this.close(label, start, to, { method: packs ? 8 : 0, crc, bytes }, mtime)
    return { bytes, hash: hash.digest('hex') }
  }

  /** Takes over content that is packed already, as it is in another .zip file. */
  async copy(name: string, source: AsyncIterable<Buffer>, facts: { method: number; crc: number; bytes: number }, mtime: number): Promise<void> {
    const label = Buffer.from(name)
    const start = this.at
    let to = start + 30 + label.length
    for await (const chunk of source) {
      await this.write(chunk, to)
      to += chunk.length
    }
    await this.close(label, start, to, facts, mtime)
  }

  /** Writes what goes before the content of a file, once that is known, and keeps it for the list. */
  private async close(label: Buffer, start: number, to: number, { method, crc, bytes }: { method: number; crc: number; bytes: number }, mtime: number): Promise<void> {
    const packed = to - start - 30 - label.length
    if (to > 0xfffffff0) throw new Error('too large for a backup')
    // Both lists have these fields one after the other.
    const facts = Buffer.alloc(26)
    facts.writeUInt16LE(VERSION, 0)
    facts.writeUInt16LE(UTF8, 2)
    facts.writeUInt16LE(method, 4)
    facts.writeUInt32LE(dosTime(mtime), 6)
    facts.writeUInt32LE(crc, 10)
    facts.writeUInt32LE(packed, 14)
    facts.writeUInt32LE(bytes, 18)
    facts.writeUInt16LE(label.length, 22)
    const [head, entry] = [Buffer.alloc(4), Buffer.alloc(6)]
    head.writeUInt32LE(LOCAL, 0)
    await this.write(Buffer.concat([head, facts, label]), start)
    entry.writeUInt32LE(LISTED, 0)
    entry.writeUInt16LE(VERSION, 4)
    const rest = Buffer.alloc(14)
    rest.writeUInt32LE(start, 10)
    this.list.push(entry, facts, rest, label)
    this.at = to
  }

  async finish(): Promise<void> {
    const list = Buffer.concat(this.list)
    const count = this.list.length / 4
    if (count > 0xfffe) throw new Error('too many files for a backup')
    const end = Buffer.alloc(22)
    end.writeUInt32LE(END, 0)
    end.writeUInt16LE(count, 8)
    end.writeUInt16LE(count, 10)
    end.writeUInt32LE(list.length, 12)
    end.writeUInt32LE(this.at, 16)
    await this.write(Buffer.concat([list, end]), this.at)
    // A file that was given up can have left something behind this.
    await this.file.truncate(this.at + list.length + end.length)
    await this.file.sync()
  }

  private async write(data: Buffer, at: number): Promise<void> {
    for (let done = 0; done < data.length; ) done += (await this.file.write(data, done, data.length - done, at + done)).bytesWritten
  }
}
