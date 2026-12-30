import { lstat, open, readdir, readFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import { MIXED, typesOf, readsArchives, type OwnSystem, type SystemId } from '../../shared/emulators'
import { listZip } from '../mods/zip'
import { measureFolder } from '../providers/folder-size'
import { isMissing } from '../providers/system'
import { ARCHIVE, groupBy, hintOf, isGameType, nameKey, readName, systemOfType, type NameParts } from './names'
import { readSfoTitle } from './sfo'

/** Finds the games in a folder of the user. Only reads, and follows no links. */

export interface ScannedGame {
  /** The same for the same game after another look, wherever its folder is. */
  key: string
  title: string
  system: SystemId
  /** What the emulator gets: a file, or the program in a folder that is a game. */
  path: string
  bytes: number
  region?: string
  languages?: string[]
  revision?: string
  /** Each disc, when there are several. */
  discs?: { disc: number; path: string }[]
  /** The game is this folder. */
  root?: string
  archive?: true
  empty?: true
}

export interface Source {
  path: string
  single?: true
  system: SystemId
}

export interface ScanOptions {
  systems: readonly OwnSystem[]
  /** Called often. It can wait, and it can throw to end the look. */
  rest(found: number): Promise<void>
  /** An archive that was looked into before and has not changed. */
  isKnown?(path: string, bytes: number): boolean
}

export interface ScanResult {
  games: ScannedGame[]
  /** Files of games of an unknown system. */
  unsure: number
  cut: boolean
  problem?: 'gone' | 'unreadable'
}

const MAX_DEPTH = 8
const MOST_FOLDERS = 20_000
const MOST_GAMES = 20_000
const REST_EVERY = 100
const MOST_LIST_BYTES = 256 * 1024

/** Folders of emulators and of Windows that hold no games. */
const SKIPPED = /^(?:[.$].*|system volume information|bios|firmware|system|saves?|savedata|savestates?|save ?states?|states|sstates|memcards?|memory ?cards|cheats?|cheats_\w+|textures?|shaders?|shadercache|cache|screenshots?|snaps?|covers?|boxart|media|images|manuals?|patches|updates?|dlc|logs?|config|settings|inputprofiles|gamesettings|resources|node_modules|__macosx)$/i
/** Files that name other files. */
const LISTS: Record<string, (text: string, stem: string) => string[]> = {
  m3u: (text) => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#')),
  cue: (text) => [...text.matchAll(/^\s*FILE\s+(?:"([^"]+)"|(\S+))/gim)].map(([, quoted, plain]) => (quoted ?? plain)!),
  toc: (text) => [...text.matchAll(/^\s*(?:DATAFILE|FILE|AUDIOFILE)\s+"([^"]+)"/gim)].map(([, name]) => name!),
  gdi: (text) => text.split(/\r?\n/).slice(1).flatMap((line) => /^\s*\d+\s+\d+\s+\d+\s+\d+\s+(?:"([^"]+)"|(\S+))/.exec(line)?.slice(1).find(Boolean) ?? []),
  ccd: (_, stem) => [`${stem}.img`, `${stem}.sub`],
  mds: (_, stem) => [`${stem}.mdf`]
}
const TRACK = /(?:\(|\b)track[ _.-]*0*(?:[2-9]|\d{2,})\)?$/i
/** Such a name says nothing, and the one of its folder does. */
const GENERIC = /^(?:eboot|default|game|disc|disk|rom|image|track ?0?1|boot|main)$/i
const WII_ID = /^[A-Z0-9]{6}$/
/** Sets that arcade games share. They are not games. */
const ARCADE_PARTS = /^(?:neogeo|neocdz|qsound(?:_hle)?|pgm|decocass|isgsm|skns|stvbios|naomi\w*|awbios|hod2bios|f355\w*|airlbios|coh\w+|cvs|konamigx|konamigv|megaplay|megatech|midssio|namco\w*|nmk004|playch10|hng64|cchip|ym\d+|bubsys|channelf|coleco|fdsbios|msx\w*|ngp|spec\w+|taitofx1|tps|triforce|hikaru|chihiro|segagt|galgbios|gp_110|gts1s?|macsbios|maxaflex|megatouch\w*|pyson|sfcbox|shtzone|sys573|sys246|sys256|atpsx|atarisy1|acpsx|alg_bios|allied|ar_bios|aristmk\w|cdibios|crysbios|cubo|cd32|iteagle|jojobaner|kpython|lindbios|mahjngbl|su2000|sammymdl|saa5050|chsuper|vspsx|konendev|ksys573)$/i

interface Found extends NameParts {
  path: string
  type: string
  bytes: number
  system: SystemId
  root?: string
}

/** What a file could be, before it is known whether a list names it. */
interface Seen {
  path: string
  name: string
  type: string
  system: SystemId | undefined
}

export async function scan(source: Source, options: ScanOptions): Promise<ScanResult> {
  const start = await lstat(source.path).catch((error: unknown) => (isMissing(error) ? 'gone' : 'unreadable') as 'gone' | 'unreadable')
  if (typeof start === 'string') return { games: [], unsure: 0, cut: false, problem: start }
  const seen: Seen[] = []
  const found: Found[] = []
  const lists = new Map<string, string[]>()
  let [unsure, cut, steps] = [0, false, 0]
  const step = async (): Promise<void> => {
    if (++steps % REST_EVERY === 0) await options.rest(found.length + seen.length)
  }

  const look = async (path: string, names: string[], system: SystemId | undefined): Promise<void> => {
    for (const name of names) {
      await step()
      const type = win32.extname(name).slice(1).toLowerCase()
      const full = win32.join(path, name)
      const stem = name.slice(0, name.length - type.length - 1)
      // A list that the system does not take must not hide the files that it names.
      if (Object.hasOwn(LISTS, type) && (system ? typesOf(system, options.systems).includes(type) : type !== 'm3u')) lists.set(full.toLowerCase(), LISTS[type]!(await readText(full), stem).filter(isInFolder).map((one) => win32.join(path, one)))
      if (isGameType(type, source.system, options.systems)) seen.push({ path: full, name: stem, type, system: system ?? systemOfType(type, options.systems) })
    }
  }

  if (source.single) {
    if (!start.isFile()) return { games: [], unsure: 0, cut: false, problem: 'gone' }
    await look(win32.dirname(source.path), [win32.basename(source.path)], source.system)
  } else {
    // A folder chosen by the user can itself be a link.
    const folders: { path: string; depth: number; system: SystemId | undefined }[] = [{ path: source.path, depth: 0, system: source.system === MIXED ? undefined : source.system }]
    for (const [at, { path, depth, system }] of folders.entries()) {
      await step()
      if (at >= MOST_FOLDERS || seen.length + found.length >= MOST_GAMES) {
        cut = true
        break
      }
      const entries = await readdir(path, { withFileTypes: true }).catch((error: unknown) => {
        if (depth === 0) throw error
        return []
      }).catch(() => undefined)
      if (!entries) return { games: [], unsure: 0, cut: false, problem: 'unreadable' }
      const files = entries.filter((one) => one.isFile()).map(({ name }) => name)
      const inside = entries.filter((one) => one.isDirectory()).map(({ name }) => name)
      const whole = await folderGame(path, files, inside, system, source.system === MIXED)
      if (whole === 'unsure') unsure++
      else if (whole) {
        const { bytes } = await measureFolder(path, () => options.rest(found.length + seen.length)).catch(() => ({ bytes: 0 }))
        found.push({ ...readName(whole.title), title: whole.title, path: whole.path, type: 'folder', bytes, system: whole.system, root: path })
      }
      if (whole) continue
      await look(path, files, system)
      const deeper = inside.filter((name) => !SKIPPED.test(name))
      if (depth + 1 >= MAX_DEPTH) cut ||= deeper.length > 0
      else folders.push(...deeper.map((name) => ({ path: win32.join(path, name), depth: depth + 1, system: source.system === MIXED ? (hintOf(name, options.systems) ?? system) : system })))
    }
  }

  const named = new Set([...lists.values()].flat().map((path) => path.toLowerCase()))
  for (const one of seen) {
    await step()
    if (named.has(one.path.toLowerCase())) continue
    if (!one.system) {
      unsure++
      continue
    }
    if (!isGameType(one.type, one.system, options.systems) || (one.type === 'bin' && TRACK.test(one.name))) continue
    const folder = win32.basename(win32.dirname(one.path))
    const name = !source.single && (GENERIC.test(one.name) || ((one.type === 'wbfs' || one.type === 'ciso') && WII_ID.test(one.name))) && folder ? folder : one.name
    const parts = readName(name)
    if (parts.extra || (ARCADE_PARTS.test(one.name) && (one.system === 'arcade' || one.system === 'neogeo'))) continue
    const size = await sizeOf(one.path, lists)
    if (size === undefined) continue
    if (one.type === 'zip' && !readsArchives(one.system) && !options.isKnown?.(one.path, size) && !(await holdsGame(one.path, one.system, options.systems))) continue
    found.push({ ...parts, path: one.path, type: one.type, bytes: size, system: one.system })
  }
  return { games: await group(source, found, lists, options.systems), unsure, cut }
}

const isInFolder = (name: string): boolean => name.length <= 400 && !/[\x00-\x1f<>"|?*]/.test(name) && !/^(?:[a-z]:|[\\/])/i.test(name) && !name.split(/[\\/]/).includes('..')

async function readText(path: string): Promise<string> {
  const file = await open(path, 'r').catch(() => undefined)
  if (!file) return ''
  try {
    const buffer = Buffer.alloc(MOST_LIST_BYTES)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    return buffer.toString('utf8', 0, bytesRead).replace(/^\uFEFF/, '')
  } catch {
    return ''
  } finally {
    await file.close().catch(() => undefined)
  }
}

/** With the files that it names, and the files that those name. undefined when it went away. */
async function sizeOf(path: string, lists: Map<string, string[]>): Promise<number | undefined> {
  const parts = new Set([path.toLowerCase()])
  for (const one of parts) for (const next of lists.get(one) ?? []) parts.add(next.toLowerCase())
  const own = await lstat(path).catch(() => undefined)
  if (!own?.isFile()) return undefined
  const others = await Promise.all([...parts].slice(1).map((one) => lstat(one).then((info) => (info.isFile() ? info.size : 0), () => 0)))
  return others.reduce((sum, size) => sum + size, own.size)
}

/** Whether a .zip holds a file that the system plays. One that cannot be read counts, so that the user sees it and finds out. */
async function holdsGame(path: string, system: SystemId, systems: readonly OwnSystem[]): Promise<boolean> {
  const file = await open(path, 'r').catch(() => undefined)
  if (!file) return true
  try {
    const entries = await listZip(file, (await file.stat()).size)
    return entries.some(({ name }) => typesOf(system, systems).includes(win32.extname(name).slice(1).toLowerCase()))
  } catch {
    return true
  } finally {
    await file.close().catch(() => undefined)
  }
}

/** Some games are a folder with a program in a known place. */
async function folderGame(path: string, files: string[], inside: string[], system: SystemId | undefined, mixed: boolean): Promise<{ system: SystemId; path: string; title: string } | 'unsure' | undefined> {
  const has = (list: string[], name: string): string | undefined => list.find((one) => one.toLowerCase() === name)
  const title = win32.basename(path)
  const may = (wanted: SystemId): boolean => system === wanted || (mixed && system === undefined)
  if (may('ps3')) {
    const disc = has(inside, 'ps3_game')
    const root = disc ? win32.join(path, disc) : has(inside, 'usrdir') ? path : undefined
    const program = root && win32.join(root, 'USRDIR', 'EBOOT.BIN')
    if (program && (await isFile(program))) return { system: 'ps3', path: program, title: (await readSfoTitle(win32.join(root, 'PARAM.SFO'))) ?? title }
  }
  const eboot = has(files, 'eboot.bin')
  if (eboot && has(inside, 'sce_sys') && (may('ps4') || may('vita'))) {
    const which = system ?? (/^PCS/i.test(title) ? 'vita' : /^CUSA/i.test(title) ? 'ps4' : undefined)
    return which ? { system: which, path: win32.join(path, eboot), title: (await readSfoTitle(win32.join(path, 'sce_sys', 'param.sfo'))) ?? title } : 'unsure'
  }
  const code = has(inside, 'code')
  if (may('wiiu') && code && has(inside, 'meta')) {
    const program = (await readdir(win32.join(path, code)).catch(() => [])).find((name) => /\.rpx$/i.test(name))
    const meta = program ? await readFile(win32.join(path, 'meta', 'meta.xml'), 'utf8').catch(() => '') : ''
    const long = /<longname_en[^>]*>([^<]+)</.exec(meta)?.[1]?.replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/\s+/g, ' ').trim()
    if (program) return { system: 'wiiu', path: win32.join(path, code, program), title: long || title }
  }
  const xex = has(files, 'default.xex')
  if (xex && may('xbox360')) return { system: 'xbox360', path: win32.join(path, xex), title }
  const xbe = has(files, 'default.xbe')
  return xbe && may('xbox') ? { system: 'xbox', path: win32.join(path, xbe), title } : undefined
}

const isFile = (path: string): Promise<boolean> => lstat(path).then((info) => info.isFile(), () => false)

/** Puts the discs of one game together. Two files with the same name are two games. */
async function group(source: Source, found: Found[], lists: Map<string, string[]>, systems: readonly OwnSystem[]): Promise<ScannedGame[]> {
  const order = ({ system, type }: Found): number => (typesOf(system, systems).indexOf(type) + 1 || 100)
  const sorted = [...found].sort((a, b) => order(a) - order(b) || a.path.localeCompare(b.path))
  const games = new Map<string, ScannedGame>()
  for (const one of sorted) {
    const { title, system, path, bytes, region, languages, revision, disc, root, type } = one
    const base = root ? win32.basename(root) : win32.basename(path, win32.extname(path))
    const folder = win32.basename(win32.dirname(path))
    const usual = `${system}|${nameKey(!root && !source.single && (GENERIC.test(base) || WII_ID.test(base)) && folder ? folder : base)}`
    const same = games.get(usual)
    if (same?.discs && disc !== undefined && win32.extname(same.path).toLowerCase() === `.${type}` && !same.discs.some((other) => other.disc === disc)) {
      same.discs = [...same.discs, { disc, path }].sort((a, b) => a.disc - b.disc)
      same.path = same.discs[0]!.path
      same.bytes += bytes
      continue
    }
    const key = same ? `${usual}|${win32.relative(source.path, path).toLowerCase()}` : usual
    // The discs of a list are in the order in which it names them.
    const listed = type === 'm3u' ? (lists.get(path.toLowerCase()) ?? []).map((disc, i) => ({ disc: i + 1, path: disc })) : []
    const own = listed.length > 1 ? listed : disc === undefined ? undefined : [{ disc, path }]
    games.set(key, {
      key, title, system, path, bytes,
      ...(region && { region }), ...(languages && { languages }), ...(revision && { revision }), ...(own && { discs: own }), ...(root && { root }),
      ...(ARCHIVE.has(type) && !readsArchives(system) && { archive: true as const }),
      ...(bytes === 0 && { empty: true as const })
    })
  }
  return [...games.values()].map(({ discs, ...game }) => ({ ...game, ...(discs && (discs.length > 1) && { discs }) }))
}

/** Tells games of one system with the same title apart: by region, by revision, by type of file, and at last by their number. */
export function distinctTitles<T extends Pick<ScannedGame, 'title' | 'system' | 'region' | 'revision' | 'path'>>(games: T[]): T[] {
  const keyOf = ({ system, title }: T): string => `${system}|${title.toLowerCase()}`
  let list = games
  for (const word of [({ region }: T) => region, ({ revision }: T) => revision, ({ path }: T) => win32.extname(path).slice(1).toUpperCase()]) {
    const groups = groupBy(list, keyOf)
    list = list.map((game) => {
      const group = groups.get(keyOf(game))!
      const text = word(game)
      return group.length > 1 && text && new Set(group.map(word)).size > 1 ? { ...game, title: `${game.title} (${text})` } : game
    })
  }
  const counts = new Map<string, number>()
  return list.map((game) => {
    const count = (counts.get(keyOf(game)) ?? 0) + 1
    counts.set(keyOf(game), count)
    return count === 1 ? game : { ...game, title: `${game.title} (${count})` }
  })
}
