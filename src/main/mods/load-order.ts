import { createHash } from 'node:crypto'
import { lstat, mkdir, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import { settle, type GamePlugin, type PluginList } from '../../shared/plugins'
import { isMissing } from '../providers/system'
import { CannotChange } from './files'
import { keyOf } from './names'

/**
 * The list of plugins of a game from Bethesda, `plugins.txt` in the user's local app data.
 * Skyrim Special Edition and Fallout 4 list every plugin in the order that it loads, with a star in front of those that are on. The ones that the game loads always are not in it.
 * Older games list only those that are on. Their order comes from elsewhere: from the times of the files up to Fallout: New Vegas, and with Skyrim of 2011 also from what other tools write. Those lists are only shown.
 */

interface Edition {
  game: string
  /** What only this game has in its folder. */
  program: string
  main: string
  /** The folder in the local app data. A store can have its own. */
  folder(has: (file: string) => boolean): string
  /** Always loaded, in this order. */
  fixed: string[]
  /** The file with more of those. */
  more?: string
  format: 'stars' | 'names'
  /** Why the app does not write it. */
  why?: string
}

const isXbox = (has: (file: string) => boolean): boolean => has('appxmanifest.xml')
const DLC = ['Dawnguard.esm', 'HearthFires.esm', 'Dragonborn.esm']
const BY_TIME = 'This game takes the order from the times of the files, and the app does not change those. It shows what is on. Use the launcher of the game to change it.'
const NOT_SURE = 'The app does not know the rules of this game well enough to change its list, so it only shows it.'
const EDITIONS: Edition[] = [
  { game: 'Skyrim Special Edition', program: 'SkyrimSE.exe', main: 'Skyrim.esm', format: 'stars', fixed: ['Skyrim.esm', 'Update.esm', ...DLC], more: 'Skyrim.ccc', folder: (has) => (isXbox(has) ? 'Skyrim Special Edition MS' : has('Galaxy64.dll') ? 'Skyrim Special Edition GOG' : has('EOSSDK-Win64-Shipping.dll') ? 'Skyrim Special Edition EPIC' : 'Skyrim Special Edition') },
  { game: 'Fallout 4', program: 'Fallout4.exe', main: 'Fallout4.esm', format: 'stars', fixed: ['Fallout4.esm', 'DLCRobot.esm', 'DLCworkshop01.esm', 'DLCCoast.esm', 'DLCworkshop02.esm', 'DLCworkshop03.esm', 'DLCNukaWorld.esm', 'DLCUltraHighResolution.esm'], more: 'Fallout4.ccc', folder: (has) => (isXbox(has) ? 'Fallout4 MS' : has('EOSSDK-Win64-Shipping.dll') ? 'Fallout4 EPIC' : 'Fallout4') },
  { game: 'Skyrim VR', program: 'SkyrimVR.exe', main: 'Skyrim.esm', format: 'stars', fixed: ['Skyrim.esm', 'Update.esm', ...DLC, 'SkyrimVR.esm'], folder: () => 'Skyrim VR', why: NOT_SURE },
  { game: 'Fallout 4 VR', program: 'Fallout4VR.exe', main: 'Fallout4.esm', format: 'stars', fixed: ['Fallout4.esm', 'Fallout4_VR.esm'], folder: () => 'Fallout4VR', why: NOT_SURE },
  { game: 'Starfield', program: 'Starfield.exe', main: 'Starfield.esm', format: 'stars', fixed: ['Starfield.esm', 'Constellation.esm', 'OldMars.esm', 'BlueprintShips-Starfield.esm', 'SFBGS003.esm', 'SFBGS006.esm', 'SFBGS007.esm', 'SFBGS008.esm'], more: 'Starfield.ccc', folder: () => 'Starfield', why: NOT_SURE },
  { game: 'Skyrim', program: 'TESV.exe', main: 'Skyrim.esm', format: 'names', fixed: ['Skyrim.esm', 'Update.esm'], folder: () => 'Skyrim', why: 'Skyrim of 2011 lists only what is on, and other tools keep the order in a file of their own. The app only shows the list, so that they do not disagree.' },
  { game: 'Fallout: New Vegas', program: 'FalloutNV.exe', main: 'FalloutNV.esm', format: 'names', fixed: [], folder: () => 'FalloutNV', why: BY_TIME },
  { game: 'Fallout 3', program: 'Fallout3.exe', main: 'Fallout3.esm', format: 'names', fixed: [], folder: () => 'Fallout3', why: BY_TIME },
  { game: 'Oblivion', program: 'Oblivion.exe', main: 'Oblivion.esm', format: 'names', fixed: [], folder: () => 'Oblivion', why: BY_TIME }
]

const PLUGIN = /\.(?:esp|esm|esl)$/i
const MOST_LIST = 4 * 1024 * 1024
const MOST_HEADER = 4 * 1024 * 1024
const MOST_KEPT = 20

const text = new TextDecoder('windows-1252')
/** The games read and write this file in the character set of Windows for Western Europe. */
export const decode = (data: Uint8Array): string => text.decode(data)
const CODES = new Map(Array.from({ length: 256 }, (_, code) => [decode(Uint8Array.of(code)), code]))
/** Missing where a name has a letter that the file cannot hold. */
export function encode(words: string): Buffer | undefined {
  const codes = [...words].map((letter) => CODES.get(letter))
  return codes.every((code) => code !== undefined) ? Buffer.from(codes) : undefined
}

export interface ListFile {
  /** Lines at the top that start with #. */
  head: string[]
  plugins: { name: string; on: boolean }[]
}
export function parseList(data: Uint8Array, format: Edition['format']): ListFile {
  const lines = decode(data).split(/\r?\n/).map((line) => line.trim())
  const first = lines.findIndex((line) => line !== '' && !line.startsWith('#'))
  const head = lines.slice(0, first < 0 ? undefined : first).filter(Boolean)
  const seen = new Set<string>()
  const plugins = lines.flatMap((line) => {
    if (line === '' || line.startsWith('#')) return []
    const on = format === 'names' || line.startsWith('*')
    const name = format === 'stars' ? line.replace(/^\*\s*/, '') : line
    if (seen.has(keyOf(name))) return []
    seen.add(keyOf(name))
    return [{ name, on }]
  })
  return { head, plugins }
}
const HEAD = ['# This file is used by the game to keep track of your downloaded content.', '# Please do not modify this file.']
export function writeList({ head, plugins }: ListFile): Buffer {
  const data = encode([...(head.length > 0 ? head : HEAD), ...plugins.map(({ name, on }) => `${on ? '*' : ''}${name}`), ''].join('\r\n'))
  if (!data) throw new CannotChange('A plugin has a letter in its name that the game cannot read in its list. Rename that file first.')
  return data
}

export interface PluginHeader {
  master: boolean
  light: boolean
  masters: string[]
}
/** The first record of a plugin. `short`: the older form, whose header has four bytes less. */
export function readHeader(data: Buffer, short = false): PluginHeader | undefined {
  const start = short ? 20 : 24
  if (data.length < start || data.toString('latin1', 0, 4) !== 'TES4') return undefined
  const end = start + data.readUInt32LE(4)
  if (data.length < end) return undefined
  const flags = data.readUInt32LE(8)
  const masters: string[] = []
  let size = 0
  for (let at = start; at + 6 <= end;) {
    const kind = data.toString('latin1', at, at + 4)
    const length = size || data.readUInt16LE(at + 4)
    at += 6
    // A part that is too long for its own number says its length just before.
    size = kind === 'XXXX' && length === 4 && at + 4 <= end ? data.readUInt32LE(at) : 0
    if (at + length > end) return undefined
    if (kind === 'MAST') masters.push(decode(data.subarray(at, at + length)).replace(/\0.*$/s, ''))
    at += length
  }
  return { master: (flags & 0x1) !== 0, light: (flags & 0x200) !== 0, masters }
}

async function headerOf(path: string, short: boolean): Promise<PluginHeader | undefined> {
  const file = await open(path, 'r')
  try {
    const start = Buffer.alloc(24)
    const { bytesRead } = await file.read(start, 0, 24, 0)
    if (bytesRead < 24) return undefined
    const length = start.readUInt32LE(4) + (short ? 20 : 24)
    if (start.toString('latin1', 0, 4) !== 'TES4' || length > MOST_HEADER) return undefined
    const data = Buffer.alloc(length)
    await file.read(data, 0, length, 0)
    return readHeader(data, short)
  } finally {
    await file.close()
  }
}

interface Place {
  edition: Edition
  /** The list. */
  file: string
  folder: string
  data: string
}

/** Which of these games a folder holds. */
async function find(root: string, localAppData: string): Promise<Place | undefined> {
  const names = new Set((await readdir(root).catch(() => [])).map(keyOf))
  const has = (file: string): boolean => names.has(keyOf(file))
  const edition = EDITIONS.find(({ program }) => has(program))
  if (!edition || !(await isFile(win32.join(root, 'Data', edition.main)))) return undefined
  const folder = win32.join(localAppData, edition.folder(has))
  return { edition, folder, file: win32.join(folder, 'plugins.txt'), data: win32.join(root, 'Data') }
}
const isFile = (path: string): Promise<boolean> => lstat(path).then((info) => info.isFile(), () => false)

export const hasPlugins = async (root: string, localAppData: string | undefined): Promise<boolean> => localAppData !== undefined && (await find(root, localAppData)) !== undefined

const read = (path: string): Promise<Buffer | undefined> => readFile(path).catch((error: unknown) => {
  if (isMissing(error)) return undefined
  throw error
})
const signOf = (data: Buffer | undefined): string => (data ? createHash('sha256').update(data).digest('hex') : 'none')

/** `modOf`: which mod of the app a file in the game comes from. `kept`: the folder with the lists from before. */
export async function readPlugins(root: string, localAppData: string | undefined, kept: string, modOf: (path: string) => string | undefined): Promise<PluginList | undefined> {
  const place = localAppData === undefined ? undefined : await find(root, localAppData)
  if (!place) return undefined
  const { edition, folder, file, data } = place
  const raw = await read(file)
  if (raw && raw.length > MOST_LIST) throw new CannotChange('The list of plugins is too large to be one.')
  const listed = parseList(raw ?? Buffer.alloc(0), edition.format).plugins
  const always = [...edition.fixed, ...(edition.more ? decode((await read(win32.join(root, edition.more))) ?? new Uint8Array()).split(/\r?\n/).map((line) => line.trim()).filter((line) => PLUGIN.test(line)) : [])]
  const files = (await readdir(data, { withFileTypes: true })).filter((entry) => entry.isFile() && PLUGIN.test(entry.name)).map(({ name }) => name)
  const there = new Map(files.map((name) => [keyOf(name), name]))
  const fixed = [...new Set(always.map(keyOf))].flatMap((key) => there.get(key) ?? [])
  const isFixed = new Set(fixed.map(keyOf))
  const times = new Map(await Promise.all(files.map(async (name) => [name, await lstat(win32.join(data, name)).then(({ mtimeMs }) => mtimeMs, () => 0)] as const)))
  const isListed = new Set(listed.map(({ name }) => keyOf(name)))
  const rest = files.filter((name) => !isFixed.has(keyOf(name)) && !isListed.has(keyOf(name))).sort((a, b) => times.get(a)! - times.get(b)! || a.localeCompare(b))
  const inOrder = [...fixed.map((name) => ({ name, on: true })), ...listed.filter(({ name }) => !isFixed.has(keyOf(name))), ...rest.map((name) => ({ name, on: false }))]
  const plugins: GamePlugin[] = []
  for (const { name, on } of inOrder) {
    const real = there.get(keyOf(name))
    if (!real) {
      plugins.push({ name, on, masters: [], gone: true })
      continue
    }
    const header = await headerOf(win32.join(data, real), edition.game === 'Oblivion').catch(() => undefined)
    const mod = modOf(`Data\\${real}`)
    plugins.push({
      name: real, on, masters: header?.masters ?? [], ...(isFixed.has(keyOf(real)) && { fixed: true as const }), ...((header?.master || /\.es[ml]$/i.test(real)) && { master: true as const }),
      ...((header?.light || /\.esl$/i.test(real)) && { light: true as const }), ...(!header && { unreadable: true as const }), ...(mod && { mod })
    })
  }
  const byTime = edition.why === BY_TIME
  const isThere = await lstat(folder).then((info) => info.isDirectory(), () => false)
  const why = edition.why ?? (isThere ? undefined : 'Start the game once, so that it makes the folder for its list. Then you can change the order here.')
  return {
    game: edition.game, at: signOf(raw), ...(why && { why }), ...(!why && (await lastList(kept, raw)) && { undo: true as const }),
    plugins: byTime ? plugins.toSorted((a, b) => Number(b.master ?? false) - Number(a.master ?? false) || (times.get(a.name) ?? 0) - (times.get(b.name) ?? 0)) : plugins
  }
}

/** Lists from before. The second part of the name stands for what the app wrote in place of it. */
const lists = async (kept: string): Promise<string[]> => (await readdir(kept).catch(() => [])).filter((name) => /^\d+-[0-9a-f]{12}\.txt$/.test(name)).sort((a, b) => parseInt(a) - parseInt(b))
/** The one from before the last change, unless something else has changed the list since. */
const lastList = async (kept: string, raw: Buffer | undefined): Promise<string | undefined> => {
  const last = (await lists(kept)).at(-1)
  return last?.endsWith(`-${signOf(raw).slice(0, 12)}.txt`) ? last : undefined
}

/** Puts a whole file in place at once, so that the game never finds half of one. */
async function replace(file: string, data: Buffer): Promise<void> {
  const part = `${file}.game-library-part`
  try {
    await writeFile(part, data, { flush: true })
    await rename(part, file)
  } catch (error) {
    await rm(part, { force: true }).catch(() => undefined)
    const { code } = error as NodeJS.ErrnoException
    if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') throw new CannotChange('Windows did not let the app change the list of plugins. It may be marked as read-only, or another program is using it.')
    throw error
  }
}

/** Writes a new order. Before that, it keeps the file as it is now. */
export async function savePlugins(root: string, localAppData: string | undefined, kept: string, change: { at: string; plugins: { name: string; on: boolean }[] }, now: number): Promise<void> {
  const list = await readPlugins(root, localAppData, kept, () => undefined)
  if (!list) throw new CannotChange('This game has no list of plugins that the app knows.')
  if (list.why) throw new CannotChange(list.why)
  if (list.at !== change.at) throw new CannotChange('The game or another program has changed the list in the meantime. Look at it again first.')
  const known = new Map(list.plugins.map((one) => [keyOf(one.name), one]))
  const wanted = change.plugins.map(({ name, on }) => { const one = known.get(keyOf(name)); return one && { ...one, on: one.fixed ? true : on } })
  if (wanted.length !== known.size || new Set(change.plugins.map(({ name }) => keyOf(name))).size !== known.size || !wanted.every((one) => one !== undefined)) throw new CannotChange('This list is not up to date. Try again.')
  if (settle(wanted).some((one, i) => one !== wanted[i])) throw new CannotChange('Masters have to come first, and each plugin after those that it needs.')
  const { file } = (await find(root, localAppData!))!
  const raw = await read(file)
  const { head } = parseList(raw ?? Buffer.alloc(0), 'stars')
  const data = writeList({ head, plugins: wanted.filter(({ fixed }) => !fixed).map(({ name, on }) => ({ name, on })) })
  await mkdir(kept, { recursive: true })
  await writeFile(win32.join(kept, `${now}-${signOf(data).slice(0, 12)}.txt`), raw ?? '', { flush: true })
  await replace(file, data)
  for (const old of (await lists(kept)).slice(0, -MOST_KEPT)) await rm(win32.join(kept, old), { force: true }).catch(() => undefined)
}

/** Puts the list from before the last change back. */
export async function undoPlugins(root: string, localAppData: string | undefined, kept: string): Promise<void> {
  const place = localAppData === undefined ? undefined : await find(root, localAppData)
  const last = place && (await lastList(kept, await read(place.file)))
  if (!place || place.edition.why || !last) throw new CannotChange('The game or another program has changed the list since, so there is nothing to take back.')
  await replace(place.file, await readFile(win32.join(kept, last)))
  await rm(win32.join(kept, last), { force: true })
}
