// Draws build/icon.ico: two spines and a cover with a play sign. Run: node scripts/make-icon.mjs
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const SAMPLES = 8

// Drawn on a 256 grid, where 16 units are one pixel of the smallest icon.
const SHAPES = [
  { box: [0, 0, 256, 256], radius: 52, colour: [0x19, 0x1c, 0x1f] },
  { box: [32, 80, 48, 176], radius: 5, colour: [0x3f, 0x6b, 0x59] },
  { box: [64, 64, 80, 192], radius: 5, colour: [0x5a, 0x98, 0x7e] },
  { box: [96, 48, 224, 208], radius: 14, colour: [0x7f, 0xd1, 0xae] },
  { triangle: [144, 88, 192, 128, 168], colour: [0x0c, 0x1f, 0x17] }
]

function covers(shape, x, y) {
  if (shape.triangle) {
    const [left, top, tip, middle, bottom] = shape.triangle
    const reach = 1 - Math.abs(y - middle) / ((bottom - top) / 2)
    return x >= left && x <= left + (tip - left) * reach
  }
  const [left, top, right, bottom] = shape.box
  if (x < left || x > right || y < top || y > bottom) return false
  const dx = Math.max(left + shape.radius - x, x - right + shape.radius, 0)
  const dy = Math.max(top + shape.radius - y, y - bottom + shape.radius, 0)
  return dx * dx + dy * dy <= shape.radius ** 2
}

/** RGBA rows, top to bottom. */
function draw(size) {
  const pixels = Buffer.alloc(size * size * 4)
  const step = 256 / size / SAMPLES
  for (let i = 0; i < size * size; i++) {
    const sum = [0, 0, 0]
    let hits = 0
    for (let s = 0; s < SAMPLES * SAMPLES; s++) {
      const x = ((i % size) * SAMPLES + (s % SAMPLES) + 0.5) * step
      const y = (Math.floor(i / size) * SAMPLES + Math.floor(s / SAMPLES) + 0.5) * step
      const top = SHAPES.findLast((shape) => covers(shape, x, y))
      if (!top) continue
      hits++
      top.colour.forEach((value, channel) => (sum[channel] += value))
    }
    if (hits) sum.forEach((value, channel) => (pixels[i * 4 + channel] = Math.round(value / hits)))
    pixels[i * 4 + 3] = Math.round((hits / SAMPLES ** 2) * 255)
  }
  return pixels
}

function png(size, pixels) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6], 8)
  const rows = Array.from({ length: size }, (_, y) =>
    Buffer.concat([Buffer.alloc(1), pixels.subarray(y * size * 4, (y + 1) * size * 4)])
  )
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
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

const images = SIZES.map((size) => (size === 256 ? png : bitmap)(size, draw(size)))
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
