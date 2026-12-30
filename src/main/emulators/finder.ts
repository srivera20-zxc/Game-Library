import { readdir, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { EmulatorKind, SystemId } from '../../shared/emulators'
import { isLocalProgram } from '../added/folder'
import { readKeys } from '../providers/programs'
import type { Run } from '../providers/system'
import { groupBy } from './names'

/** Finds known emulators by their usual places and Windows' list of installed programs. The names of the programs come partly from GameIndex: see THIRD_PARTY_NOTICES.md. */

const PROGRAMS: Record<EmulatorKind, RegExp> = {
  dolphin: /^dolphin\.exe$/i,
  pcsx2: /^pcsx2(?:[-_]?qt)?[\w.-]*\.exe$/i,
  duckstation: /^duckstation-(?:qt|nogui)[\w.-]*\.exe$/i,
  ppsspp: /^ppsspp(?:windows|qt|sdl)?(?:64|arm64)?\.exe$/i,
  rpcs3: /^rpcs3\.exe$/i,
  shadps4: /^shadps4(?:-sdl|-qt)?\.exe$/i,
  vita3k: /^vita3k\.exe$/i,
  cemu: /^cemu\.exe$/i,
  azahar: /^azahar\.exe$/i,
  lime3ds: /^lime3ds(?:-gui)?\.exe$/i,
  melonds: /^melonds\.exe$/i,
  desmume: /^desmume[\w.-]*\.exe$/i,
  mgba: /^mgba(?:-sdl)?\.exe$/i,
  sameboy: /^sameboy\.exe$/i,
  snes9x: /^snes9x[\w.-]*\.exe$/i,
  bsnes: /^bsnes\.exe$/i,
  fceux: /^(?:qt)?fceux(?:64)?\.exe$/i,
  rmg: /^rmg\.exe$/i,
  project64: /^project64\.exe$/i,
  mupen64plus: /^mupen64plus(?:-ui-console)?\.exe$/i,
  flycast: /^flycast\.exe$/i,
  redream: /^redream\.exe$/i,
  demul: /^demul\.exe$/i,
  kronos: /^kronos\.exe$/i,
  blastem: /^blastem\.exe$/i,
  kegafusion: /^(?:kega[ _-]?)?fusion\.exe$/i,
  xemu: /^xemu\.exe$/i,
  xenia: /^xenia(?:[-_]canary)?\.exe$/i,
  stella: /^stella\.exe$/i,
  mame: /^mame(?:64)?\.exe$/i,
  fbneo: /^fbneo(?:64)?[\w.-]*\.exe$/i,
  mesen: /^mesen\.exe$/i,
  ares: /^ares\.exe$/i,
  mednafen: /^mednafen\.exe$/i,
  bizhawk: /^emuhawk\.exe$/i,
  retroarch: /^retroarch\.exe$/i
}

/** Other software has a program with this name too, so its folder has to say it as well. */
const VAGUE: Partial<Record<EmulatorKind, RegExp>> = { kegafusion: /kega/i, ares: /ares|emu/i, rmg: /rmg|emu/i, kronos: /kronos|emu/i, stella: /stella|emu/i }

export function kindOf(exe: string): EmulatorKind | undefined {
  const name = win32.basename(exe)
  const kind = (Object.keys(PROGRAMS) as EmulatorKind[]).find((one) => PROGRAMS[one].test(name))
  return kind && (!VAGUE[kind] || VAGUE[kind].test(kind === 'kegafusion' ? exe : win32.dirname(exe))) ? kind : undefined
}

export interface Place {
  path: string
  /** How many folders deep to look below it. */
  depth: number
}

const NAMED = ['Emulators', 'Emulation', 'Emulator', 'EmuDeck', 'RetroArch', 'RetroArch-Win64', 'LaunchBox\\Emulators']

/** `drives`: such as `D:\`. Only folders with these names are looked at there. */
export function usualPlaces(env: NodeJS.ProcessEnv, drives: string[]): Place[] {
  const places: Place[] = []
  const add = (path: string | undefined, depth: number): void => {
    if (path && /^[a-z]:\\/i.test(path)) places.push({ path, depth })
  }
  for (const path of [env.ProgramFiles, env['ProgramFiles(x86)']]) add(path, 2)
  for (const path of [env.LOCALAPPDATA, env.APPDATA]) add(path && win32.join(path, 'Programs'), 2)
  // Installers that need no administrator use these.
  for (const path of [env.LOCALAPPDATA, env.APPDATA]) for (const name of ['RetroArch', 'Azahar', 'Cemu', 'Dolphin', 'PCSX2', 'DuckStation', 'PPSSPP', 'Lime3DS', 'melonDS', 'mGBA']) add(path && win32.join(path, name), 1)
  const home = env.USERPROFILE
  for (const folder of [home, home && win32.join(home, 'Documents'), ...drives]) for (const name of NAMED) add(folder && win32.join(folder, name), 3)
  add(home && win32.join(home, 'scoop', 'apps'), 3)
  add(env.ProgramData && win32.join(env.ProgramData, 'scoop', 'apps'), 3)
  for (const path of (env.PATH ?? '').split(';')) add(path.trim().replace(/^"|"$/g, ''), 0)
  return places
}

const SKIPPED = /^(?:[.$].*|windows|windowsapps|common files|node_modules|winsxs|system32|syswow64|cores|roms?|games|saves|states|textures|cache|shaders|assets)$/i
const MOST_IN_FOLDER = 400
const UNINSTALL = ['HKCU\\SOFTWARE', 'HKLM\\SOFTWARE', 'HKLM\\SOFTWARE\\WOW6432Node'].map((root) => `${root}\\Microsoft\\Windows\\CurrentVersion\\Uninstall`)

export interface FinderOptions {
  run: Run
  places(): Place[]
  /** Folders of installed games. Steam has some emulators too. */
  gameFolders(): string[]
  rest(): Promise<void>
}

/** The programs of known emulators. One for each folder and kind. */
export async function findEmulators({ run, places, gameFolders, rest }: FinderOptions): Promise<{ kind: EmulatorKind; exe: string }[]> {
  const listed = await Promise.all(UNINSTALL.map((key) => readKeys(run, key).catch(() => [])))
  const installed = listed.flat().flatMap(({ values }) => {
    const location = values.get('InstallLocation')?.replace(/^"|"$/g, '')
    const icon = /^"?([a-z]:\\[^"]+?\.exe)"?(?:,-?\d+)?$/i.exec(values.get('DisplayIcon') ?? '')?.[1]
    return [location, icon && win32.dirname(icon)].filter((path): path is string => !!path && /^[a-z]:\\[^\\]/i.test(path))
  })
  const all = [...places(), ...[...installed, ...gameFolders()].map((path) => ({ path, depth: 0 }))]
  const seen = new Map<string, number>()
  const found: string[] = []
  let level = all
  while (level.length > 0) {
    const next: Place[] = []
    for (const { path, depth } of level) {
      const key = win32.normalize(path).toLowerCase().replace(/\\+$/, '')
      if ((seen.get(key) ?? -1) >= depth) continue
      const again = seen.has(key)
      seen.set(key, depth)
      await rest()
      const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
      if (!again) found.push(...entries.filter((one) => one.isFile() && isLocalProgram(win32.join(path, one.name)) && kindOf(win32.join(path, one.name))).map(({ name }) => win32.join(path, name)))
      if (depth > 0) next.push(...entries.filter((one) => one.isDirectory() && !SKIPPED.test(one.name)).slice(0, MOST_IN_FOLDER).map(({ name }) => ({ path: win32.join(path, name), depth: depth - 1 })))
    }
    level = next
  }
  return best(found)
}

/** Of several programs of one emulator in a folder, the one with a window, for 64 bits, and with the shortest name. */
function best(found: string[]): { kind: EmulatorKind; exe: string }[] {
  const groups = groupBy([...new Map(found.map((exe) => [exe.toLowerCase(), exe])).values()], (exe) => `${win32.dirname(exe).toLowerCase()}|${kindOf(exe)}`)
  const rank = (exe: string): number => (/nogui|sdl|debug|dbg/i.test(win32.basename(exe)) ? 100 : 0) + (/64/.test(win32.basename(exe)) ? 0 : 10)
  return [...groups.values()].map((group) => {
    const exe = [...group].sort((a, b) => rank(a) - rank(b) || a.length - b.length || a.localeCompare(b))[0]!
    return { kind: kindOf(exe)!, exe }
  })
}

/** The cores that are preferred for each system, the best first. Names as in RetroArch's `cores` folder, without `_libretro.dll`. */
const CORES: Record<SystemId, string[]> = {
  nes: ['mesen', 'fceumm', 'nestopia', 'quicknes'],
  snes: ['snes9x', 'bsnes', 'bsnes_hd_beta', 'mesen-s', 'snes9x2010', 'bsnes_mercury_accuracy'],
  n64: ['mupen64plus_next', 'parallel_n64'],
  gb: ['sameboy', 'gambatte', 'mgba', 'tgbdual'],
  gbc: ['sameboy', 'gambatte', 'mgba', 'tgbdual'],
  gba: ['mgba', 'vbam', 'gpsp', 'vba_next'],
  ds: ['melondsds', 'melonds', 'desmume', 'desmume2015'],
  ps1: ['swanstation', 'mednafen_psx_hw', 'mednafen_psx', 'pcsx_rearmed', 'duckstation'],
  psp: ['ppsspp'],
  ps2: ['pcsx2', 'play'],
  genesis: ['genesis_plus_gx', 'genesis_plus_gx_wide', 'picodrive', 'blastem'],
  saturn: ['mednafen_saturn', 'kronos', 'yabasanshiro', 'yabause'],
  dreamcast: ['flycast'],
  gamecube: ['dolphin'],
  wii: ['dolphin'],
  '3ds': ['azahar', 'panda3ds'],
  pcengine: ['mednafen_pce', 'mednafen_pce_fast', 'mednafen_supergrafx'],
  atari2600: ['stella', 'stella2014'],
  neogeo: ['fbneo', 'geolith', 'fbalpha2012_neogeo'],
  arcade: ['fbneo', 'mame', 'mame2003_plus', 'mame2010', 'mame2003', 'fbalpha2012']
}

/** The file of the core for each system that this RetroArch can play. */
export async function findCores(exe: string): Promise<Record<SystemId, string>> {
  const folder = win32.join(win32.dirname(exe), 'cores')
  const files = new Map((await readdir(folder).catch(() => [])).flatMap((name) => (/^[\w.+-]+_libretro\.dll$/i.test(name) ? [[name.toLowerCase().replace(/_libretro\.dll$/, ''), name] as const] : [])))
  return Object.fromEntries(Object.entries(CORES).flatMap(([system, cores]) => {
    const core = cores.find((one) => files.has(one))
    return core ? [[system, files.get(core)!]] : []
  }))
}

const DRIVE_MS = 1_500

/** The drives that answer at once, such as `D:\`. One in the network can sleep. */
export async function findDrives(): Promise<string[]> {
  const letters = [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `${letter}:\\`)
  const there = await Promise.all(letters.map((drive) => Promise.race([isFolder(drive), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), DRIVE_MS).unref())])))
  return letters.filter((_, i) => there[i])
}

export const isFile = (path: string): Promise<boolean> => stat(path).then((info) => info.isFile(), () => false)
export const isFolder = (path: string): Promise<boolean> => stat(path).then((info) => info.isDirectory(), () => false)
