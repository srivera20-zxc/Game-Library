// Packs build/icon/<size>.png, drawn from the two SVG files there, into build/icon.ico. Run: node scripts/make-icon.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const read = (size) => readFileSync(new URL(`../build/icon/${size}.png`, import.meta.url))

/** RGBA rows, top to bottom, of a PNG with 8 bits a channel and transparency. */
function unpack(png, size) {
  if (png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size || png[24] !== 8 || png[25] !== 6 || png[28] !== 0) throw new Error(`${size}.png is not a ${size}x${size} RGBA picture.`)
  const parts = []
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)))
  }
  const data = inflateSync(Buffer.concat(parts))
  const stride = size * 4
  const pixels = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    const filter = data[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? pixels[y * stride + x - 4] : 0
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0
      const corner = x >= 4 && y > 0 ? pixels[(y - 1) * stride + x - 4] : 0
      const guess = left + up - corner
      const [a, b, c] = [left, up, corner].map((value) => Math.abs(guess - value))
      const paeth = a <= b && a <= c ? left : b <= c ? up : corner
      pixels[y * stride + x] = data[y * (stride + 1) + 1 + x] + [0, left, up, (left + up) >> 1, paeth][filter]
    }
  }
  return pixels
}

/** The older icon format, which every Windows tool reads: BGRA, bottom row first, then an empty mask. */
function bitmap(size, pixels) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  const body = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const from = i * 4
    const to = ((size - 1 - Math.floor(i / size)) * size + (i % size)) * 4
    body.set([pixels[from + 2], pixels[from + 1], pixels[from], pixels[from + 3]], to)
  }
  return Buffer.concat([header, body, Buffer.alloc(Math.ceil(size / 32) * 4 * size)])
}

const images = SIZES.map((size) => (size === 256 ? read(size) : bitmap(size, unpack(read(size), size))))
const directory = Buffer.alloc(6 + 16 * SIZES.length)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(SIZES.length, 4)
let offset = directory.length
SIZES.forEach((size, i) => {
  const entry = 6 + 16 * i
  directory.set([size % 256, size % 256], entry)
  directory.writeUInt16LE(1, entry + 4)
  directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(images[i].length, entry + 8)
  directory.writeUInt32LE(offset, entry + 12)
  offset += images[i].length
})
writeFileSync(fileURLToPath(new URL('../build/icon.ico', import.meta.url)), Buffer.concat([directory, ...images]))
