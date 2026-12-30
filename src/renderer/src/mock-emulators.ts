import { EMULATORS, systemName, type EmulatedGame, type Emulator, type EmulatorKind, type EmulatorsState, type GameFolder, type PickedResult } from '../../shared/emulators'
import type { Game, LibraryApi, LibrarySnapshot, Result } from '../../shared/types'

/** Sample emulators, folders and games. All games are invented. `?emulators=`: empty for the usual sample, or `none`, `looking`, `waiting`, `gone`, `off`, `failed`, `unknown`, `refused`. Without it, nothing is set up. */

const MB = 1024 ** 2
const DAY = 86_400_000
const id = (n: number): string => String(n).padStart(12, '0')

const emulator = (n: number, kind: EmulatorKind, version: string, more: Partial<Emulator> = {}): Emulator => ({
  id: id(n), kind, name: EMULATORS[kind].name, version, file: `${kind}.exe`, folder: `D:\\Emulators\\${EMULATORS[kind].name}`, systems: [...EMULATORS[kind].systems], needs: [], found: true,
  saves: { path: `D:\\Emulators\\${EMULATORS[kind].name}\\saves` }, ...more
})
const EMULATORS_HERE = (): Emulator[] => [
  emulator(1, 'dolphin', '2606'),
  emulator(2, 'duckstation', '0.1.9', { files: { path: 'D:\\Emulators\\DuckStation\\bios' }, needs: [{ system: 'ps1', state: 'ready', files: [{ name: 'scph5501.bin', state: 'known' }] }], fullscreen: true }),
  emulator(3, 'pcsx2', '2.6.3', { files: { path: 'D:\\Emulators\\PCSX2\\bios' }, needs: [{ system: 'ps2', state: 'missing', files: [] }], bytes: 184 * MB }),
  emulator(4, 'mgba', '0.10.5'),
  emulator(5, 'retroarch', '1.22.2', { systems: ['nes', 'snes', 'gba', 'gb', 'gbc', 'genesis'], cores: { nes: 'mesen_libretro.dll', snes: 'snes9x_libretro.dll' } }),
  { id: id(6), name: 'My little emulator', file: 'little.exe', folder: 'D:\\Tools\\Little', systems: ['own-000000000001'], args: '--play "%GAME%"', needs: [] }
]
const folder = (n: number, name: string, system: string, more: Partial<GameFolder> = {}): GameFolder => ({ id: id(20 + n), path: `D:\\Games\\${name}`, system, watch: true, lookedAt: Date.now() - 4 * 60_000, ...more })
const FOLDERS = (): GameFolder[] => [folder(1, 'PlayStation', 'ps1'), folder(2, 'PlayStation 2', 'ps2'), folder(3, 'GameCube', 'gamecube', { watch: false, changed: true }), folder(4, 'Handhelds', 'mixed', { unsure: 3 })]

const NAMES = ['Lantern Bay', 'Copper Rally', 'The Quiet Orbit', 'Paper Knights', 'Tidewater Tactics', 'Moss and Metal', 'Harbour Kart', 'Glass Dunes', 'Echo Valley', 'Little Lighthouse', 'Sky Courier', 'Rune Garden', 'Night Ferry', 'Pebble Quest', 'Iron Meadow', 'Comet Club', 'Velvet Circuit', 'Snowfall Station', 'Amber Drift', 'Clockwork Reef', 'Marble Alley', 'Wind-up Heroes', 'Foxglove', 'Saltwind Saga']
const KINDS: [system: string, folder: number, type: string, size: number][] = [['ps1', 1, 'chd', 420], ['ps2', 2, 'iso', 2900], ['gamecube', 3, 'rvz', 980], ['gba', 4, 'gba', 16], ['snes', 4, 'sfc', 2]]
const REGIONS = ['Europe', 'USA', 'Japan', 'Europe', 'USA, Europe']
const GAMES = (): EmulatedGame[] => NAMES.map((title, i): EmulatedGame => {
  const [system, at, type, size] = KINDS[i % KINDS.length]!
  const region = REGIONS[(i * 7) % REGIONS.length]!
  const file = `${title} (${region}).${type}`
  return {
    id: `other:emu-${String(i).padStart(16, '0')}`, title, system, folder: id(20 + at), file, path: `D:\\Games\\${FOLDERS()[at - 1]!.path.split('\\').at(-1)}\\${file}`, bytes: Math.round(size * MB * (0.7 + (i % 5) / 6)), region, addedAt: Date.now() - (i + 1) * DAY,
    languages: region === 'Japan' ? ['Ja'] : ['En', 'De'], ...(i === 10 && { discs: [1, 2, 3] }), ...(i === 5 && { notes: 'Runs best with the fast disc setting off.' }), ...(i === 8 && { emulator: id(5) }), ...(i === 13 && { leftOut: true as const })
  }
})

type Api = Pick<LibraryApi, 'checkEmulators' | 'pickForEmulators' | 'addForEmulators' | 'changeEmulators' | 'openEmulatorLink' | 'findSaves' | 'playDisc'>

export function mockEmulators(mode: string | null, get: () => LibrarySnapshot, update: (patch: Partial<LibrarySnapshot>) => void): { api: Api; first: (snapshot: LibrarySnapshot) => LibrarySnapshot } {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const OK: Result = { ok: true }
  const some = mode !== null && mode !== 'none' && mode !== 'failed' && mode !== 'unknown'
  let state: EmulatorsState = {
    emulators: some ? EMULATORS_HERE() : [], folders: some ? FOLDERS() : [], games: some ? GAMES() : [], plays: {}, suggested: some || mode === null ? [] : [{ token: id(90), path: 'D:\\Emulation\\roms' }],
    systems: some ? [{ id: 'own-000000000001', name: 'Amiga', types: ['adf', 'ipf'] }] : [], ...(some && { unpacked: 640 * MB })
  }
  if (mode === 'looking' || mode === 'waiting') state = { ...state, looking: { for: 'games', done: 1, total: 4, ...(mode === 'waiting' && { waiting: true as const }) } }
  if (mode === 'gone') state = { ...state, emulators: state.emulators.map((one, i) => (i === 0 ? { ...one, problem: 'gone' as const } : i === 4 ? { ...one, problem: 'cores' as const, systems: [] } : one)), folders: state.folders.map((one, i) => (i === 1 ? { ...one, problem: 'gone' as const } : one)), games: state.games.map((game, i) => (i === 3 ? { ...game, empty: true as const, bytes: 0 } : game)) }

  const toGame = (game: EmulatedGame, i: number): Game => ({
    id: game.id, store: 'emulator', storeGameId: game.id.slice(6), title: game.title, system: systemName(game.system, state.systems), access: 'local', kind: 'game', installed: state.folders.find((one) => one.id === game.folder)?.problem !== 'gone', installPath: game.path.slice(0, game.path.lastIndexOf('\\')), sizeBytes: game.bytes,
    addedAt: new Date(game.addedAt).toISOString(), launch: { file: game.path }, ...(i % 3 === 0 && { playtimeMinutes: 95 * (i + 1), lastPlayedAt: new Date(Date.now() - (i + 1) * DAY).toISOString(), countedSince: '2026-12-01T10:00:00Z' }), ...(game.details?.description && { description: game.details.description })
  })
  const withGames = (snapshot: LibrarySnapshot): LibrarySnapshot => ({ ...snapshot, emulators: state, games: [...snapshot.games.filter(({ store }) => store !== 'emulator'), ...(snapshot.settings.emulators === false ? [] : state.games.filter(({ leftOut }) => !leftOut).map(toGame))] })
  const set = (patch: Partial<EmulatorsState>): Result => {
    state = { ...state, ...patch }
    update(withGames(get()))
    return OK
  }
  const patchGames = (ids: string[], patch: Partial<EmulatedGame>): Result => set({ games: state.games.map((game) => (ids.includes(game.id) ? { ...game, ...patch } : game)) })

  return {
    first: (snapshot) => (some ? withGames(mode === 'off' ? { ...snapshot, settings: { ...snapshot.settings, emulators: false } } : snapshot) : snapshot),
    api: {
      async checkEmulators(again) {
        await wait(150)
        if (mode === 'failed') return { ok: false, error: 'This is not available on this PC.' }
        if (again && !state.looking) {
          set({ looking: { for: 'games', done: 0, total: 4 } })
          await wait(600)
          return set({ looking: undefined })
        }
        return set({})
      },
      async pickForEmulators(what, token): Promise<PickedResult> {
        await wait(200)
        if (mode === 'refused') return { ok: false, error: 'This folder is inside D:\\Games\\PlayStation, which is already in the list.' }
        if (what === 'emulator') return { ok: true, picked: mode === 'unknown' ? { what, token: id(91), file: 'oldgames.exe', folder: 'D:\\Tools\\Old Games', name: 'Old Games' } : { what, token: id(91), file: 'ppsspp.exe', folder: 'D:\\Emulators\\PPSSPP', name: 'PPSSPP', kind: 'ppsspp' } }
        return { ok: true, picked: what === 'file' ? { what, token: id(92), name: 'Foxglove (Europe).sfc', path: 'D:\\Downloads\\Foxglove (Europe).sfc', system: 'snes', found: { snes: 1 }, files: 1 } : token ? { what, token: id(92), name: 'roms', path: 'D:\\Emulation\\roms', system: 'mixed', found: { gba: 41, snes: 12, nes: 9 }, files: 66 } : { what, token: id(92), name: 'PSP', path: 'D:\\Games\\PSP', system: 'psp', found: { psp: 14 }, files: 14 } }
      },
      async addForEmulators(_token, choice) {
        await wait(200)
        if (choice.what === 'emulator') return set({ emulators: [...state.emulators, { id: id(40 + state.emulators.length), name: choice.name, file: 'new.exe', folder: 'D:\\Emulators\\New', systems: choice.systems, needs: [], ...(choice.args && { args: choice.args }) }] })
        return set({ folders: [...state.folders, folder(20 + state.folders.length, 'PSP', choice.system, { watch: choice.watch })] })
      },
      async changeEmulators(change) {
        await wait(100)
        const setEmulator = (one: string, patch: Partial<Emulator>): Result => set({ emulators: state.emulators.map((other) => (other.id === one ? { ...other, ...patch } : other)) })
        switch (change.kind) {
          case 'emulator': return setEmulator(change.id, { name: change.name, systems: change.systems, args: change.args, fullscreen: change.fullscreen || undefined, notes: change.notes })
          case 'removeEmulator': return set({ emulators: state.emulators.filter((one) => one.id !== change.id) })
          case 'locateEmulator': return setEmulator(change.id, { problem: undefined })
          case 'place': return setEmulator(change.id, { [change.what]: change.usual ? { path: 'D:\\Emulators\\Usual' } : { path: 'D:\\My files', own: true } })
          case 'measure': return setEmulator(change.id, { bytes: 212 * MB })
          case 'play': return set({ plays: change.emulator ? { ...state.plays, [change.system]: change.emulator } : state.plays })
          case 'folder': return set({ folders: state.folders.map((one) => (one.id === change.id ? { ...one, system: change.system, watch: change.watch } : one)) })
          case 'removeFolder': return set({ folders: state.folders.filter((one) => one.id !== change.id), games: state.games.filter((game) => game.folder !== change.id) })
          case 'locateFolder':
          case 'look': return set({ folders: state.folders.map((one) => (one.id === change.id ? { ...one, problem: undefined, changed: undefined, lookedAt: Date.now() } : one)) })
          case 'games': return patchGames(change.ids, { ...(change.leftOut !== undefined && { leftOut: change.leftOut || undefined }), ...(change.emulator !== undefined && { emulator: change.emulator ?? undefined }) })
          case 'game': return patchGames([change.id], { emulator: change.emulator, args: change.args, fullscreen: change.fullscreen, notes: change.notes })
          case 'details': return patchGames([change.id], { details: change.details, ...(change.details.title && { title: change.details.title }) })
          case 'fill': return { ok: true, note: change.ids.length === 1 ? 'No other game in your library has exactly this title.' : 'No other games in your library have exactly these titles.' }
          case 'addSystem': return set({ systems: [...state.systems, { id: `own-${id(state.systems.length + 1)}`, name: change.name, types: change.types }] })
          case 'removeSystem': return { ok: false, error: 'Amiga is still in use. Remove it from its folders and emulators first.' }
          case 'findCopies':
            set({ looking: { for: 'copies', done: 2, total: 6 } })
            await wait(500)
            return set({ looking: undefined, copies: [{ bytes: state.games[1]!.bytes, games: [state.games[1]!.id, state.games[6]!.id] }] })
          case 'stop': return set({ looking: undefined })
          case 'clearUnpacked': return set({ unpacked: undefined })
          case 'export': return { ok: true, note: 'Exported. The file says where your emulators and games are, and holds no games.' }
          case 'import': return { ok: true, note: 'Everything in this file is here already.' }
        }
      },
      openEmulatorLink: async () => OK,
      async findSaves(gameId) {
        await wait(200)
        const game = state.games.find((one) => one.id === gameId)!
        return game.system === 'snes' ? { ok: true, saves: [], unknown: true } : { ok: true, saves: [{ name: `${game.title}_1.mcd`, bytes: 0.13 * MB, changedAt: Date.now() - 2 * DAY }, { name: `${game.title} (${game.region}).sav`, bytes: 1.2 * MB, changedAt: Date.now() - 9 * DAY }], ...(game.system === 'ps2' && { shared: true as const }) }
      },
      playDisc: async () => OK
    }
  }
}
