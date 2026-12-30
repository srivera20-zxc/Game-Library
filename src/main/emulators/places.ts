import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { EmulatorKind, SaveFile, SystemFiles, SystemId } from '../../shared/emulators'
import { isFile, isFolder } from './finder'
import { titleKey } from './names'

/** Where emulators keep system files and saves. Only looks. The names and the SHA-1 of system files come from GameIndex, the SHA-256 from Mednafen's documentation. */

export interface PlaceOf {
  kind?: EmulatorKind
  exe: string
  systems: SystemId[]
  /** Chosen by the user. */
  files?: string
  saves?: string
}

/** The user's own folders, as Windows has them. */
export interface Homes {
  home: string
  documents: string
  local: string
  roaming: string
}

interface Wanted {
  names: string[]
  /** Any one of them is enough. */
  any?: true
  /** What each has to be, if it has that name. */
  hashes?: string[]
  /** Other names count when the file is this large and ends like this. */
  other?: { type: RegExp; least: number; most: number }
}

const MB = 1024 * 1024
const WANTED: Record<SystemId, Wanted> = {
  ps1: {
    names: ['scph5500.bin', 'scph5501.bin', 'scph5502.bin'],
    any: true,
    hashes: [
      '8dd7d5296a650fac7319bce665a6a53c09a8cc19', '490f666e1afb15b7362b406ed1cea246abae502b', '32736f17079d0b2b7024407c39bd3050e2b9e7b8',
      '9c0421858e217805f4abe18698afea8d5aa36ff0727eb8484944e00eb5e7eadb', '11052b6499e466bbf0a709b1f9cb6834a9418e66680387912451e971cf8a1fef', '1faaa18fa820a0225e488d9f086296b8e6c46df739666093987ff7d8fd352c09'
    ],
    other: { type: /\.(?:bin|rom)$/i, least: 512 * 1024, most: 512 * 1024 }
  },
  ps2: { names: ['scph39001.bin', 'scph70012.bin', 'scph77001.bin', 'scph90000.bin'], any: true, other: { type: /\.(?:bin|rom0)$/i, least: 2 * MB, most: 8 * MB } },
  saturn: {
    names: ['sega_101.bin', 'mpr-17933.bin', 'sega_100a.bin', 'sega_1003.bin'],
    any: true,
    hashes: ['dcfef4b99605f872b6c3b6d05c045385cdea3d1b702906a0ed930df7bcb7deac', '96e106f740ab448cf89f0dd49dfbac7fe5391cb6bd6e14ad5e3061c13330266f'],
    other: { type: /\.bin$/i, least: 512 * 1024, most: 512 * 1024 }
  },
  dreamcast: { names: ['dc_boot.bin', 'dc_flash.bin'] },
  xbox: { names: ['mcpx_1.0.bin', 'xbox-1.0.bin'] },
  ps3: { names: ['PS3UPDAT.PUP'] },
  neogeo: { names: ['neogeo.zip'] },
  gb: { names: ['gb_bios.bin'] },
  gbc: { names: ['gbc_bios.bin'] },
  gba: { names: ['gba_bios.bin'] },
  ds: { names: ['bios7.bin', 'bios9.bin', 'firmware.bin'] }
}
/** Emulators have their own for these. */
const OPTIONAL: ReadonlySet<SystemId> = new Set(['gb', 'gbc', 'gba', 'ds'])

type Need = 'needed' | 'optional' | 'own'
/** What a known emulator does with system files. One that is not here has its own, or needs none. */
const NEEDS: Partial<Record<EmulatorKind, Record<SystemId, Need>>> = {
  duckstation: { ps1: 'needed' },
  pcsx2: { ps2: 'needed' },
  rpcs3: { ps3: 'needed' },
  mednafen: { ps1: 'needed', saturn: 'needed' },
  bizhawk: { ps1: 'needed', saturn: 'needed' },
  retroarch: { ps1: 'needed', ps2: 'needed', saturn: 'needed', dreamcast: 'optional', neogeo: 'needed' },
  mame: { neogeo: 'needed' },
  fbneo: { neogeo: 'needed' },
  flycast: { dreamcast: 'optional' },
  ares: { ps1: 'own' },
  xemu: { xbox: 'own' },
  kronos: { saturn: 'own' },
  vita3k: { vita: 'own' },
  demul: { dreamcast: 'own' }
}

const first = async (folders: string[]): Promise<string | undefined> => {
  for (const folder of folders) if (await isFolder(folder)) return folder
  return undefined
}

/** A file next to the program says that everything is in its own folder. */
async function dataFolder({ kind, exe }: PlaceOf, homes: Homes): Promise<string> {
  const own = win32.dirname(exe)
  const isPortable = (await Promise.all(['portable.txt', 'portable.ini'].map((name) => isFile(win32.join(own, name))))).some(Boolean)
  if (isPortable) return own
  if (kind === 'pcsx2') return win32.join(homes.documents, 'PCSX2')
  if (kind === 'duckstation') return (await first([win32.join(homes.documents, 'DuckStation')])) ?? win32.join(homes.local, 'DuckStation')
  return own
}

async function usualFiles(place: PlaceOf, homes: Homes): Promise<string | undefined> {
  const own = win32.dirname(place.exe)
  switch (place.kind) {
    case 'duckstation':
    case 'pcsx2':
      return win32.join(await dataFolder(place, homes), 'bios')
    case 'rpcs3':
      return win32.join(own, 'dev_flash')
    case 'mednafen':
      return win32.join(own, 'firmware')
    case 'bizhawk':
      return win32.join(own, 'Firmware')
    case 'retroarch':
      return win32.join(own, 'system')
    case 'flycast':
      return win32.join(own, 'data')
    default:
      return undefined
  }
}

const MOST_LOOKED_AT = 2_000

/** Files in a folder and up to `depth` folders below it. */
export async function filesIn(folder: string, depth: number): Promise<string[]> {
  const files: string[] = []
  let level = [folder]
  for (let at = 0; at <= depth && level.length > 0 && files.length < MOST_LOOKED_AT; at++) {
    const next: string[] = []
    for (const path of level.slice(0, 200)) {
      for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
        if (entry.isFile()) files.push(win32.join(path, entry.name))
        else if (entry.isDirectory()) next.push(win32.join(path, entry.name))
      }
    }
    level = next
  }
  return files.slice(0, MOST_LOOKED_AT)
}

const hashOf = (path: string, kind: 'sha1' | 'sha256'): Promise<string | undefined> =>
  new Promise((resolve) => {
    const hash = createHash(kind)
    createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('error', () => resolve(undefined)).on('end', () => resolve(hash.digest('hex')))
  })

/** `gameFolders`: where MAME and FinalBurn Neo look for the set that all Neo Geo games share. */
export async function checkSystemFiles(place: PlaceOf, homes: Homes, gameFolders: string[]): Promise<{ needs: SystemFiles[]; files?: string }> {
  const folder = place.files ?? (await usualFiles(place, homes))
  const needs: SystemFiles[] = []
  for (const system of place.systems) {
    const wanted = WANTED[system]
    const usual = place.kind ? NEEDS[place.kind]?.[system] : wanted && (OPTIONAL.has(system) ? 'optional' : 'needed')
    // A folder that the user chose is looked at, even where the emulator works without.
    const need = usual ?? (place.files && wanted ? 'optional' : undefined)
    if (!need) continue
    if ((need === 'own' && !place.files) || !wanted) {
      needs.push({ system, state: 'own', files: [] })
      continue
    }
    if (place.kind === 'rpcs3' && !place.files) {
      needs.push({ system, state: (await isFolder(win32.join(folder!, 'sys', 'external'))) ? 'ready' : 'missing', files: [] })
      continue
    }
    const folders = [...(folder ? [folder] : []), ...(system === 'neogeo' ? gameFolders : [])]
    if (folders.length === 0) {
      needs.push({ system, state: need === 'needed' ? 'unset' : 'optional', files: [] })
      continue
    }
    const paths = (await Promise.all(folders.map((one) => filesIn(one, 3)))).flat()
    const { state, files } = await look(wanted, paths)
    needs.push({ system, state: state === 'missing' && need !== 'needed' ? 'optional' : state, files })
  }
  return { needs, ...(folder && { files: folder }) }
}

async function look({ names, any, hashes = [], other }: Wanted, paths: string[]): Promise<Pick<SystemFiles, 'files'> & { state: 'ready' | 'wrong' | 'missing' }> {
  const files: SystemFiles['files'] = []
  for (const name of names) {
    const path = paths.find((one) => win32.basename(one).toLowerCase() === name.toLowerCase())
    const size = path && (await stat(path).then((info) => info.size, () => 0))
    if (!path || !size) files.push({ name, state: 'missing' })
    else if (hashes.length === 0 || size > 16 * MB) files.push({ name, state: 'there' })
    else files.push({ name, state: (await isListed(path, hashes)) ? 'known' : 'wrong' })
  }
  if (other) {
    for (const path of paths.filter((one) => other.type.test(one) && !names.includes(win32.basename(one).toLowerCase())).slice(0, 50)) {
      const { size } = await stat(path).catch(() => ({ size: 0 }))
      if (size >= other.least && size <= other.most) files.push({ name: win32.basename(path), state: hashes.length > 0 && (await isListed(path, hashes)) ? 'known' : 'there' })
    }
  }
  const good = files.filter(({ state }) => state === 'known' || state === 'there')
  const isReady = any ? good.length > 0 : good.length >= names.length
  // Where one is enough, the names of the others say nothing.
  const shown = any && files.some(({ state }) => state !== 'missing') ? files.filter(({ state }) => state !== 'missing') : files
  return { state: isReady ? 'ready' : files.some(({ state }) => state === 'wrong') ? 'wrong' : 'missing', files: shown }
}

async function isListed(path: string, hashes: string[]): Promise<boolean> {
  const own = await Promise.all((['sha1', 'sha256'] as const).map((kind) => hashOf(path, kind)))
  return own.some((hash) => hash !== undefined && hashes.includes(hash))
}

/** `shared`: the names of the files there do not say which game they belong to. */
export async function usualSaves(place: PlaceOf, homes: Homes): Promise<{ path: string; shared?: true } | undefined> {
  const own = win32.dirname(place.exe)
  const [here, documents, local, roaming] = [own, homes.documents, homes.local, homes.roaming].map((from) => (...parts: string[]) => win32.join(from, ...parts)) as [Join, Join, Join, Join]
  const one = async (paths: string[], shared?: true): Promise<{ path: string; shared?: true } | undefined> => {
    const path = await first(paths)
    return path ? { path, ...(shared && { shared }) } : undefined
  }
  switch (place.kind) {
    case 'retroarch':
      return one([here('saves')])
    case 'duckstation':
      return one([win32.join(await dataFolder(place, homes), 'memcards')])
    case 'pcsx2':
      return one([win32.join(await dataFolder(place, homes), 'memcards')], true)
    case 'snes9x':
    case 'mesen':
      return one([here('Saves'), documents('Mesen2', 'Saves')])
    case 'fceux':
    case 'mednafen':
      return one([here('sav')])
    case 'project64':
      return one([here('Save')])
    case 'desmume':
      return one([here('Battery')])
    case 'dolphin':
      return one([here('User', 'GC'), documents('Dolphin Emulator', 'GC'), roaming('Dolphin Emulator', 'GC')], true)
    case 'ppsspp':
      return one([here('memstick', 'PSP', 'SAVEDATA'), documents('PPSSPP', 'PSP', 'SAVEDATA')], true)
    case 'rpcs3':
      return one([here('dev_hdd0', 'home', '00000001', 'savedata')], true)
    case 'cemu':
      return one([here('mlc01', 'usr', 'save'), roaming('Cemu', 'mlc01', 'usr', 'save')], true)
    case 'azahar':
    case 'lime3ds':
      return one([here('user', 'sdmc'), roaming(place.kind === 'azahar' ? 'Azahar' : 'Lime3DS', 'sdmc')], true)
    case 'xenia':
      return one([here('content'), documents('Xenia', 'content')], true)
    case 'flycast':
      return one([here('data')], true)
    case 'shadps4':
      return one([here('user', 'savedata'), roaming('shadPS4', 'savedata'), local('shadPS4', 'savedata')], true)
    default:
      return undefined
  }
}
type Join = (...parts: string[]) => string

export const SAVE_TYPES = /^\.(?:sav|srm|sra|eep|fla|mpk|dsv|dss?|rtc|mcd|mcr|ps2|bkr|state\w*|ss\d|st\d|sst|savestate|auto)$/i
const MOST_SAVES = 200

export const plainName = (path: string): string => titleKey(win32.basename(path, win32.extname(path)))

/** Whether a file is named after a game. */
export function isNamedAfter(names: string[], plain = plainName): (path: string) => boolean {
  const keys = names.map(titleKey).filter(Boolean)
  return (path) => {
    const name = plain(path)
    // What follows has to be a number of a slot or a tag, and not the rest of another title.
    return keys.some((key) => name === key || (name.startsWith(`${key} `) && /^(?:\d{1,2}|slot \w+|auto|resume|quick\w*|state\w*|save\w*|card \w+|mc\w+)(?: \w{1,4})?$/.test(name.slice(key.length + 1))))
  }
}

/** The saves of one game: files that are named after it, in the folder of the emulator and next to the game. */
export async function findSaves(names: string[], game: { path: string }, saves: { path: string; shared?: true } | undefined): Promise<(SaveFile & { path: string })[]> {
  const isOwn = isNamedAfter(names)
  const inFolder = saves ? await filesIn(saves.path, 2) : []
  const beside = (await readdir(win32.dirname(game.path), { withFileTypes: true }).catch(() => [])).filter((one) => one.isFile() && SAVE_TYPES.test(win32.extname(one.name))).map(({ name }) => win32.join(win32.dirname(game.path), name))
  const paths = [...new Set([...(saves?.shared ? inFolder : inFolder.filter(isOwn)), ...beside.filter(isOwn)])]
  const all = await Promise.all(paths.map(async (path) => {
    const info = await stat(path).catch(() => undefined)
    return info ? [{ path, name: saves && path.startsWith(saves.path) ? win32.relative(saves.path, path) : win32.basename(path), bytes: info.size, changedAt: Math.round(info.mtimeMs) }] : []
  }))
  return all.flat().sort((a, b) => b.changedAt - a.changedAt).slice(0, MOST_SAVES)
}
