import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { makeFiles } from '../providers/testing'
import { unpackArchive } from './archive'
import { block4, block5 } from './rar'

const TAR = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/tar.exe')

const number = (value: number): Buffer => {
  const bytes: number[] = []
  for (let rest = value; ; rest = Math.floor(rest / 128)) {
    bytes.push((rest % 128) + (rest >= 128 ? 128 : 0))
    if (rest < 128) return Buffer.from(bytes)
  }
}
const u32 = (value: number): Buffer => { const data = Buffer.alloc(4); data.writeUInt32LE(value >>> 0); return data }

interface One { name: string; text?: string; bytes?: number; crc?: number; flags?: number; kind?: number; extra?: Buffer }

/** Files that are stored without packing, which needs no program of others. */
function rar5(files: One[], main = 0): Buffer {
  const parts = files.map(({ name, text = '', bytes, crc, flags = 0, kind = 4, extra = Buffer.alloc(0) }) => {
    const data = Buffer.from(text)
    const path = Buffer.from(name)
    const head = [number(2), number(2 | flags | (extra.length > 0 ? 1 : 0)), ...(extra.length > 0 ? [number(extra.length)] : []), number(data.length), number(kind), number(bytes ?? data.length), number(0x20), ...(kind & 4 ? [u32(crc ?? crc32(data))] : []), number(0), number(0), number(path.length), path, extra]
    return Buffer.concat([block5(Buffer.concat(head)), data])
  })
  return Buffer.concat([Buffer.from('526172211a070100', 'hex'), block5(Buffer.concat([number(1), number(0), number(main)])), ...parts, block5(Buffer.concat([number(5), number(0), number(0)]))])
}
function rar4(files: One[], main = 0): Buffer {
  const parts = files.map(({ name, text = '', bytes, crc, flags = 0 }) => {
    const data = Buffer.from(text)
    const path = Buffer.from(name, 'latin1')
    const body = Buffer.alloc(25)
    body.writeUInt32LE(data.length, 0)
    body.writeUInt32LE(bytes ?? data.length, 4)
    body.writeUInt8(2, 8)
    body.writeUInt32LE((crc ?? crc32(data)) >>> 0, 9)
    body.writeUInt8(20, 17)
    body.writeUInt8(0x30, 18)
    body.writeUInt16LE(path.length, 19)
    body.writeUInt32LE(0x20, 21)
    return Buffer.concat([block4(0x74, 0x8000 | flags, Buffer.concat([body, path])), data])
  })
  return Buffer.concat([Buffer.from('526172211a0700', 'hex'), block4(0x73, main, Buffer.alloc(6)), ...parts, block4(0x7b, 0x4000, Buffer.alloc(0))])
}

async function unpack(data: Buffer) {
  const root = await makeFiles({ 'x': '' })
  await writeFile(join(root, 'mod.rar'), data)
  await mkdir(join(root, 'work'))
  const result = await unpackArchive(join(root, 'mod.rar'), join(root, 'work')).then(({ files, folder }) => ({ files: files.map(({ path }) => path), folder }), (error: Error) => ({ error: error.message }))
  return { root, ...result }
}

describe.runIf(existsSync(TAR))('unpacks .rar files with what Windows has', () => {
  it('of version 5, with names in any script', async () => {
    const result = await unpack(rar5([{ name: 'Mod/größe.txt', text: 'one' }, { name: 'Mod/привет 日本.txt', text: 'two' }]))
    expect(result).toMatchObject({ files: ['Mod\\größe.txt', 'Mod\\привет 日本.txt'] })
    expect(await readFile(join((result as { folder: string }).folder, 'Mod/привет 日本.txt'), 'utf8')).toBe('two')
  })
  it('of version 4', async () => {
    const result = await unpack(rar4([{ name: 'Mod\\a.txt', text: 'one' }, { name: 'b.dll', text: 'three' }]))
    expect(result).toMatchObject({ files: ['b.dll', 'Mod\\a.txt'] })
    expect(await readFile(join((result as { folder: string }).folder, 'b.dll'), 'utf8')).toBe('three')
  })
  it('and refuses content that is not what the list says', async () => {
    expect(await unpack(rar5([{ name: 'a.txt', text: 'one', crc: 5 }]))).toHaveProperty('error')
    expect(await unpack(rar4([{ name: 'a.txt', text: 'one', crc: 5 }]))).toHaveProperty('error')
  })
})

it.each(['../evil.txt', 'a/../../evil.txt', '/evil.txt', 'C:/evil.txt', '\\\\server\\share\\x', 'a/file.txt:stream', 'CON', 'a/nul.txt'])('refuses the path %s in both versions, and unpacks nothing', async (name) => {
  for (const make of [rar5, rar4]) {
    const { error, root } = (await unpack(make([{ name: 'good.txt', text: 'x' }, { name, text: 'evil' }]))) as { error?: string; root: string }
    expect(error).toBeTruthy()
    expect((await readdir(root, { recursive: true })).filter((path) => /evil|good|share|stream/.test(path))).toEqual([])
  }
})

it('refuses passwords, parts, links, unknown sizes and what grows too large', async () => {
  const link = Buffer.concat([number(5), number(5), number(1), number(0), number(1), Buffer.from('x')])
  const locked = Buffer.concat([number(2), number(1), number(0)])
  const bad: [Buffer, RegExp][] = [
    [rar5([{ name: 'a', text: 'x', extra: link }]), /link/],
    [rar5([{ name: 'a', text: 'x', extra: locked }]), /password/],
    [rar5([{ name: 'a', text: 'x' }], 1), /one part of several/],
    [rar5([{ name: 'a', text: 'x', flags: 8 }]), /one part of several/],
    [rar5([{ name: 'a', text: 'x', kind: 12 }]), /how large/],
    [rar5([{ name: 'a', text: 'x', bytes: 90 * 1024 ** 3 }]), /far more/],
    [rar4([{ name: 'a', text: 'x' }], 0x80), /password/],
    [rar4([{ name: 'a', text: 'x' }], 1), /one part of several/],
    [rar4([{ name: 'a', text: 'x', flags: 4 }]), /password/],
    [rar5([{ name: 'a', text: 'long enough' }]).subarray(0, 30), /damaged/],
    [Buffer.from('526172211a070100ffffffffffffffffffffffff', 'hex'), /damaged/]
  ]
  for (const [data, why] of bad) expect((await unpack(data) as { error?: string }).error, why.source).toMatch(why)
})
