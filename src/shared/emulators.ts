/**
 * Emulators, the systems they play and the folders with the user's own games.
 * The main process finds everything. The interface answers with ids and choices, never with a path.
 * The names of systems and the types of files come from GameIndex: see THIRD_PARTY_NOTICES.md.
 */

export const SYSTEMS = {
  nes: ['NES', ['nes', 'fds', 'unf']],
  snes: ['Super Nintendo', ['sfc', 'smc', 'swc', 'fig']],
  n64: ['Nintendo 64', ['z64', 'n64', 'v64']],
  gamecube: ['GameCube', ['rvz', 'iso', 'gcm', 'gcz', 'wia', 'ciso', 'm3u']],
  wii: ['Wii', ['rvz', 'wbfs', 'iso', 'gcz', 'wia', 'wad', 'm3u']],
  wiiu: ['Wii U', ['wua', 'wux', 'wud', 'rpx']],
  gb: ['Game Boy', ['gb']],
  gbc: ['Game Boy Color', ['gbc']],
  gba: ['Game Boy Advance', ['gba']],
  ds: ['Nintendo DS', ['nds']],
  '3ds': ['Nintendo 3DS', ['cci', '3ds', 'cxi', '3dsx', 'cia', 'app']],
  switch: ['Nintendo Switch', ['nsp', 'xci', 'nca']],
  ps1: ['PlayStation', ['m3u', 'cue', 'chd', 'pbp', 'iso', 'img', 'ccd', 'mds', 'bin']],
  ps2: ['PlayStation 2', ['chd', 'iso', 'cso', 'zso', 'gz', 'cue', 'mdf', 'img', 'bin']],
  ps3: ['PlayStation 3', ['iso', 'pkg']],
  ps4: ['PlayStation 4', ['pkg', 'elf']],
  psp: ['PSP', ['iso', 'cso', 'chd', 'pbp']],
  vita: ['PlayStation Vita', ['vpk', 'zip']],
  genesis: ['Sega Genesis', ['md', 'gen', 'smd', 'bin']],
  saturn: ['Sega Saturn', ['m3u', 'cue', 'chd', 'ccd', 'toc', 'mds', 'iso', 'bin']],
  dreamcast: ['Sega Dreamcast', ['m3u', 'gdi', 'cdi', 'chd', 'cue']],
  xbox: ['Xbox', ['iso', 'xbe']],
  xbox360: ['Xbox 360', ['iso', 'xex', 'zar']],
  atari2600: ['Atari 2600', ['a26', 'bin']],
  pcengine: ['PC Engine', ['pce', 'sgx', 'cue', 'chd', 'iso']],
  neogeo: ['Neo Geo', ['zip', '7z', 'neo']],
  arcade: ['Arcade', ['zip', '7z', 'chd']]
} as const satisfies Record<string, readonly [name: string, types: readonly string[]]>

/** One of the above, or `own-...` for a system that the user added. */
export type SystemId = string
export type KnownSystem = keyof typeof SYSTEMS
export const SYSTEM_IDS = Object.keys(SYSTEMS) as KnownSystem[]
/** A folder with games of several systems. The names of the folders inside and the types of the files say which. */
export const MIXED = 'mixed'

export interface OwnSystem {
  id: SystemId
  name: string
  /** Types of files, without the dot. */
  types: string[]
}

const isKnown = (id: SystemId): id is KnownSystem => Object.hasOwn(SYSTEMS, id)
export const systemName = (id: SystemId, own: readonly OwnSystem[] = []): string =>
  id === MIXED ? 'Several systems' : isKnown(id) ? SYSTEMS[id][0] : (own.find((one) => one.id === id)?.name ?? 'Another system')
/** The first ones are preferred when a game is there twice. */
export const typesOf = (id: SystemId, own: readonly OwnSystem[] = []): readonly string[] => (isKnown(id) ? SYSTEMS[id][1] : (own.find((one) => one.id === id)?.types ?? []))
/** Emulators open these as they are. For other systems the app unpacks an archive first. */
export const readsArchives = (id: SystemId): boolean => id === 'arcade' || id === 'neogeo' || id === 'vita'

/** What an emulator is started with. Each is replaced inside one argument, so nothing in a name can become another one. */
export const PLACEHOLDERS = {
  '%GAME%': 'the file of the game',
  '%FOLDER%': 'the folder it is in',
  '%NAME%': 'its file name without the ending',
  '%CORE%': 'the RetroArch core'
} as const
export type Placeholder = keyof typeof PLACEHOLDERS

export interface Known {
  name: string
  systems: readonly KnownSystem[]
  args: string
  /** For a game that is a folder. Without it, `args` with the program inside. */
  folderArgs?: string
  /** Goes in front to start in full screen. */
  fullscreen?: string
  /** Takes a list of discs. */
  playlist?: true
  /** The project's own page. Only where it is active and offers the emulator itself. */
  site?: string
}

const ALL_CONSOLES = ['nes', 'snes', 'n64', 'gb', 'gbc', 'gba', 'ds', 'ps1', 'genesis', 'saturn', 'pcengine', 'atari2600'] as const

/** In the order in which they are preferred for a system: those for one system come before those for many. */
export const EMULATORS = {
  dolphin: { name: 'Dolphin', systems: ['gamecube', 'wii'], args: '-b -e %GAME%', fullscreen: '-C Dolphin.Display.Fullscreen=True', playlist: true, site: 'https://dolphin-emu.org' },
  pcsx2: { name: 'PCSX2', systems: ['ps2'], args: '-batch -- %GAME%', fullscreen: '-fullscreen', site: 'https://pcsx2.net' },
  duckstation: { name: 'DuckStation', systems: ['ps1'], args: '-batch -- %GAME%', fullscreen: '-fullscreen', playlist: true, site: 'https://github.com/stenzek/duckstation' },
  ppsspp: { name: 'PPSSPP', systems: ['psp'], args: '%GAME%', site: 'https://www.ppsspp.org' },
  rpcs3: { name: 'RPCS3', systems: ['ps3'], args: '--no-gui %GAME%', site: 'https://rpcs3.net' },
  shadps4: { name: 'shadPS4', systems: ['ps4'], args: '-g %GAME%', fullscreen: '-f true', site: 'https://shadps4.net' },
  vita3k: { name: 'Vita3K', systems: ['vita'], args: '%GAME%', folderArgs: '-r %NAME%', fullscreen: '-F', site: 'https://vita3k.org' },
  cemu: { name: 'Cemu', systems: ['wiiu'], args: '-g %GAME%', fullscreen: '-f', site: 'https://cemu.info' },
  azahar: { name: 'Azahar', systems: ['3ds'], args: '%GAME%', fullscreen: '-f', site: 'https://azahar-emu.org' },
  lime3ds: { name: 'Lime3DS', systems: ['3ds'], args: '%GAME%', fullscreen: '-f' },
  melonds: { name: 'melonDS', systems: ['ds'], args: '%GAME%', fullscreen: '-f', site: 'https://melonds.kuribo64.net' },
  desmume: { name: 'DeSmuME', systems: ['ds'], args: '%GAME%', site: 'https://desmume.org' },
  mgba: { name: 'mGBA', systems: ['gba', 'gbc', 'gb'], args: '%GAME%', fullscreen: '-f', site: 'https://mgba.io' },
  sameboy: { name: 'SameBoy', systems: ['gb', 'gbc'], args: '%GAME%', fullscreen: '--fullscreen', site: 'https://sameboy.github.io' },
  snes9x: { name: 'Snes9x', systems: ['snes'], args: '%GAME%', fullscreen: '-fullscreen', site: 'https://www.snes9x.com' },
  bsnes: { name: 'bsnes', systems: ['snes'], args: '%GAME%', fullscreen: '--fullscreen', site: 'https://github.com/bsnes-emu/bsnes' },
  fceux: { name: 'FCEUX', systems: ['nes'], args: '%GAME%', site: 'https://fceux.com' },
  rmg: { name: 'RMG', systems: ['n64'], args: '-n %GAME%', fullscreen: '-f', site: 'https://github.com/Rosalie241/RMG' },
  project64: { name: 'Project64', systems: ['n64'], args: '%GAME%', site: 'https://www.pj64-emu.com' },
  mupen64plus: { name: 'Mupen64Plus', systems: ['n64'], args: '%GAME%', fullscreen: '--fullscreen', site: 'https://mupen64plus.org' },
  flycast: { name: 'Flycast', systems: ['dreamcast'], args: '%GAME%', site: 'https://github.com/flyinghead/flycast' },
  redream: { name: 'redream', systems: ['dreamcast'], args: '%GAME%' },
  demul: { name: 'Demul', systems: ['dreamcast'], args: '%GAME%' },
  kronos: { name: 'Kronos', systems: ['saturn'], args: '-a -i %GAME%', fullscreen: '-f', site: 'https://github.com/FCare/Kronos' },
  blastem: { name: 'BlastEm', systems: ['genesis'], args: '%GAME%', fullscreen: '-f', site: 'https://www.retrodev.com/blastem' },
  kegafusion: { name: 'Kega Fusion', systems: ['genesis'], args: '%GAME%' },
  xemu: { name: 'xemu', systems: ['xbox'], args: '-dvd_path %GAME%', fullscreen: '-full-screen', site: 'https://xemu.app' },
  xenia: { name: 'Xenia', systems: ['xbox360'], args: '%GAME%', site: 'https://xenia.jp' },
  stella: { name: 'Stella', systems: ['atari2600'], args: '%GAME%', site: 'https://stella-emu.github.io' },
  mame: { name: 'MAME', systems: ['arcade', 'neogeo'], args: '-rompath %FOLDER% %NAME%', site: 'https://www.mamedev.org' },
  fbneo: { name: 'FinalBurn Neo', systems: ['neogeo', 'arcade'], args: '%NAME%', site: 'https://github.com/finalburnneo/FBNeo' },
  mesen: { name: 'Mesen', systems: ['nes', 'snes', 'gb', 'gbc', 'gba', 'pcengine'], args: '%GAME%', fullscreen: '--fullscreen' },
  ares: { name: 'ares', systems: [...ALL_CONSOLES.filter((one) => one !== 'ds' && one !== 'saturn'), 'neogeo'], args: '--no-file-prompt %GAME%', fullscreen: '--fullscreen', site: 'https://ares-emu.net' },
  mednafen: { name: 'Mednafen', systems: ['ps1', 'saturn', 'pcengine', 'nes', 'snes', 'gb', 'gbc', 'gba', 'genesis'], args: '%GAME%', site: 'https://mednafen.github.io' },
  bizhawk: { name: 'BizHawk', systems: ALL_CONSOLES, args: '%GAME%', fullscreen: '--fullscreen', site: 'https://tasvideos.org/BizHawk' },
  // Only the systems that it has a core for.
  retroarch: { name: 'RetroArch', systems: [...ALL_CONSOLES, 'psp', 'dreamcast', 'gamecube', 'wii', '3ds', 'ps2', 'neogeo', 'arcade'], args: '-L %CORE% %GAME%', fullscreen: '-f', playlist: true, site: 'https://www.retroarch.com' }
} as const satisfies Record<string, Known>

export type EmulatorKind = keyof typeof EMULATORS
export const EMULATOR_KINDS = Object.keys(EMULATORS) as EmulatorKind[]
export const isKind = (value: unknown): value is EmulatorKind => typeof value === 'string' && Object.hasOwn(EMULATORS, value)
export const knownOf = (kind: EmulatorKind | undefined): Known | undefined => (kind ? EMULATORS[kind] : undefined)

/** One file, or one of several of which any will do, that an emulator cannot do without. The app says what is there and nothing more. */
export interface SystemFiles {
  system: SystemId
  /**
   * `ready`: there. `wrong`: there, but not what its name says. `missing`: needed and not there. `optional`: it works without.
   * `own`: chosen in the emulator's own settings, so the app cannot see it. `unset`: the app does not know the folder.
   */
  state: 'ready' | 'wrong' | 'missing' | 'optional' | 'own' | 'unset'
  files: { name: string; state: 'known' | 'there' | 'wrong' | 'missing' }[]
}

export interface Emulator {
  id: string
  /** Missing for a program that the app does not know. */
  kind?: EmulatorKind
  name: string
  file: string
  folder: string
  version?: string
  systems: SystemId[]
  /** The user's own. Missing means the usual ones. */
  args?: string
  fullscreen?: true
  notes?: string
  /** The app found it by itself. */
  found?: true
  /** `cores`: RetroArch without any. */
  problem?: 'gone' | 'cores'
  /** For RetroArch: the core for each system. */
  cores?: Record<SystemId, string>
  needs: SystemFiles[]
  /** Where it looks for system files, and where its saves are. `own`: the user chose the folder. */
  files?: { path: string; own?: true }
  saves?: { path: string; own?: true }
  /** Of its whole folder. Missing until the user asks. */
  bytes?: number
}

export interface GameFolder {
  id: string
  /** The app shows the path, and names the folder by its id. */
  path: string
  /** One file instead of a folder. */
  single?: true
  system: SystemId
  /** Look again by itself when something in it changes. */
  watch: boolean
  lookedAt?: number
  /** `gone`: not there now, for example on a drive that is not connected. `unreadable`: Windows does not let the app look. */
  problem?: 'gone' | 'unreadable'
  /** Something changed since the last look. */
  changed?: true
  /** Files of games for which no system could be found. */
  unsure?: number
  /** There was more in it than the app looks at. */
  cut?: true
}

/** What the page shows about a game besides its entry in the library. */
export interface EmulatedGame {
  id: string
  title: string
  system: SystemId
  folder: string
  file: string
  /** Its path as Explorer shows it. */
  path: string
  bytes: number
  region?: string
  languages?: string[]
  /** The numbers of its discs, when there are several. */
  discs?: number[]
  archive?: true
  /** The file is empty. */
  empty?: true
  addedAt: number
  /** The user's choices. Missing means the same as for the system. */
  emulator?: string
  args?: string
  fullscreen?: boolean
  leftOut?: true
  notes?: string
  /** What the user typed or took from another game. */
  details?: GameDetails
}

export interface GameDetails {
  title?: string
  region?: string
  languages?: string
  coverUrl?: string
  description?: string
  developer?: string
  publisher?: string
  released?: string
  genres?: string[]
}

export interface EmulatorsState {
  emulators: Emulator[]
  folders: GameFolder[]
  games: EmulatedGame[]
  systems: OwnSystem[]
  /** The emulator that the user chose for a system. */
  plays: Record<SystemId, string>
  looking?: { for: 'emulators' | 'games' | 'copies'; done?: number; total?: number; /** A game is open. */ waiting?: true }
  /** A game is being unpacked before it starts. */
  unpacking?: string
  /** What unpacked games take in the app's own folder. */
  unpacked?: number
  /** Games with the same content. Missing until the user looks for them. */
  copies?: { bytes: number; games: string[] }[]
  /** Folders that are there and could hold games, by their names. */
  suggested: { token: string; path: string }[]
  /** The last look at everything. */
  lookedAt?: number
}

/** The user's choice for the game, then for the system, then the first that plays it. One that is not there now counts only when there is no other. */
export function emulatorFor(emulators: readonly Emulator[], plays: Record<SystemId, string>, system: SystemId, own?: string): Emulator | undefined {
  const able = emulators.filter((one) => one.systems.includes(system))
  const rank = ({ kind }: Emulator): number => (kind ? EMULATOR_KINDS.indexOf(kind) : -1)
  return (
    able.find(({ id }) => id === own) ??
    able.find(({ id }) => id === plays[system]) ??
    [...able].sort((a, b) => Number(!!a.problem) - Number(!!b.problem) || rank(a) - rank(b))[0]
  )
}

/** Splits what the user typed as Windows does: at spaces, but not between quotes. undefined when a quote is not closed. */
export function splitArguments(text: string): string[] | undefined {
  const parts: string[] = []
  let part: string | undefined
  let quoted = false
  for (const letter of text) {
    if (letter === '"') {
      quoted = !quoted
      part ??= ''
    } else if (/\s/.test(letter) && !quoted) {
      if (part !== undefined) parts.push(part)
      part = undefined
    } else part = (part ?? '') + letter
  }
  if (quoted) return undefined
  return part === undefined ? parts : [...parts, part]
}

/** Puts the values into the arguments. Each argument stays one, whatever a value holds. */
export const fillArguments = (parts: readonly string[], values: Partial<Record<Placeholder, string>>): string[] =>
  parts.map((part) => part.replace(/%(?:GAME|FOLDER|NAME|CORE)%/g, (name) => values[name as Placeholder] ?? name))

/** `needGame`: it has to say where the game goes. */
export function argumentsProblem(text: string, needGame: boolean): string | undefined {
  const parts = splitArguments(text)
  if (!parts) return 'A quotation mark is not closed.'
  if (needGame && !parts.some((part) => /%(?:GAME|NAME)%/.test(part))) return 'Add %GAME% where the file of the game goes.'
  return undefined
}

/** How a command looks to people. Only for showing. */
export const showCommand = (file: string, args: readonly string[]): string => [file, ...args].map((part) => (/\s/.test(part) || part === '' ? `"${part}"` : part)).join(' ')

export const usualArguments = (kind: EmulatorKind | undefined, fullscreen: boolean): string => {
  const known = knownOf(kind)
  return known ? [fullscreen && known.fullscreen, known.args].filter(Boolean).join(' ') : '%GAME%'
}

export type EmulatorChange =
  | { kind: 'emulator'; id: string; name: string; systems: SystemId[]; args?: string; fullscreen: boolean; notes?: string }
  | { kind: 'removeEmulator'; id: string }
  /** Asks for the program again. */
  | { kind: 'locateEmulator'; id: string }
  /** Asks for the folder where the user keeps system files or saves. `usual`: forgets the choice. */
  | { kind: 'place'; id: string; what: 'files' | 'saves'; usual?: true }
  | { kind: 'measure'; id: string }
  | { kind: 'play'; system: SystemId; emulator?: string }
  | { kind: 'folder'; id: string; system: SystemId; watch: boolean }
  | { kind: 'removeFolder'; id: string }
  | { kind: 'locateFolder'; id: string }
  | { kind: 'look'; id: string }
  | { kind: 'games'; ids: string[]; leftOut?: boolean; /** null: the same as for the system. */ emulator?: string | null }
  | { kind: 'game'; id: string; emulator?: string; args?: string; fullscreen?: boolean; notes?: string }
  | { kind: 'details'; id: string; details: GameDetails }
  /** Takes cover and details from games in the library with exactly the same title. */
  | { kind: 'fill'; ids: string[] }
  | { kind: 'addSystem'; name: string; types: string[] }
  | { kind: 'removeSystem'; id: SystemId }
  | { kind: 'findCopies' }
  | { kind: 'stop' }
  | { kind: 'clearUnpacked' }
  | { kind: 'export' }
  | { kind: 'import' }

/** What the user chose in a window of Windows, before it is added. `token` stands for it. */
export type Picked =
  | { what: 'emulator'; token: string; file: string; folder: string; name: string; kind?: EmulatorKind }
  | { what: 'folder' | 'file'; token: string; name: string; path: string; /** The best guess. */ system?: SystemId; /** How many files of each system are in it, by the types that only one system has. */ found: Record<SystemId, number>; files: number }
export type PickedResult = { ok: true; picked?: Picked } | { ok: false; error: string }
export type PickedChoice = { what: 'emulator'; name: string; systems: SystemId[]; args?: string } | { what: 'folder' | 'file'; system: SystemId; watch: boolean }

export type EmulatorLink =
  | { to: 'site'; kind: EmulatorKind }
  | { to: 'start' | 'emulator' | 'files' | 'saves' | 'folder'; id: string }
  /** `save`: one of `findSaves`. */
  | { to: 'game'; id: string }
  | { to: 'save'; id: string; save: number }

export interface SaveFile {
  name: string
  bytes: number
  changedAt: number
}
export type SavesResult = { ok: true; saves: SaveFile[]; /** The app does not know where this emulator keeps them. */ unknown?: true; /** All games of this emulator share these. */ shared?: true } | { ok: false; error: string }
