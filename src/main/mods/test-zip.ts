import { crc32, deflateRawSync } from 'node:zlib'

/** Makes archives for tests, also ones that no honest program would make. */
export interface ZipFile {
  name: string
  text?: string
  /** What the list says in place of the truth. */
  says?: Partial<{ bytes: number; crc: number; flags: number; method: number; attributes: number; system: number }>
  stored?: true
}

export function makeZip(files: ZipFile[]): Buffer {
  const parts: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const { name, text = '', says = {}, stored } of files) {
    const raw = Buffer.from(text)
    const packed = stored ? raw : deflateRawSync(raw)
    const label = Buffer.from(name)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(label.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt8(says.system ?? 0, 5)
    entry.writeUInt16LE(says.flags ?? 0x800, 8)
    entry.writeUInt16LE(says.method ?? (stored ? 0 : 8), 10)
    entry.writeUInt32LE(says.crc ?? crc32(raw), 16)
    entry.writeUInt32LE(packed.length, 20)
    entry.writeUInt32LE(says.bytes ?? raw.length, 24)
    entry.writeUInt16LE(label.length, 28)
    entry.writeUInt32LE(says.attributes ?? 0, 38)
    entry.writeUInt32LE(at, 42)
    parts.push(head, label, packed)
    list.push(entry, label)
    at += 30 + label.length + packed.length
  }
  const size = list.reduce((sum, { length }) => sum + length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, ...list, end])
}
