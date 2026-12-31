import { isRefusal, OTHER_PLACE, type Block, type FoundMod, type GameMods, type ModPlan, type ModsState, type OwnMod } from '../../shared/mods'
import type { Game, LibraryApi, LibrarySnapshot } from '../../shared/types'

/** Sample mods for the Mods page. `?mods=`: `looking`, `waiting`, `none`, `failed`, `changed`, `stuck`, `badfile`, `locked` or `manager`. The first installed games by name have the most to show. */

const MB = 1024 ** 2
const id = (n: number): string => String(n).padStart(12, '0')
const mod = (n: number, name: string, files: number, bytes: number, into: string, on = true): OwnMod => ({ id: id(n), name, file: `${name}.zip`, addedAt: '2026-12-20T10:00:00Z', on, files, bytes, into, shares: [] })
const OWN = (): OwnMod[] => [
  mod(1, 'Sharper Textures', 214, 1480 * MB, 'Data\\Textures'),
  mod(2, 'Calmer Weather', 12, 3.4 * MB, 'Data\\Textures\\Sky'),
  { ...mod(3, 'Better Map', 4, 0.8 * MB, 'BepInEx\\plugins\\Better Map'), version: '1.0', nexus: { domain: 'samplegame', modId: 103, fileId: 5 }, before: { version: '0.9' } },
  mod(4, 'Longer Days', 2, 0.1 * MB, 'BepInEx\\plugins', false)
]
/** The first two have the same files. */
const share = (all: OwnMod[]): OwnMod[] => {
  const pair = all.filter(({ id: one }) => one === id(1) || one === id(2))
  return all.map((one) => ({ ...one, shares: pair.includes(one) ? pair.filter((other) => other !== one).map((other) => ({ name: other.name, files: 9, on: other.on, wins: all.indexOf(one) > all.indexOf(other) })) : [] }))
}
const WORKSHOP = ['Harbour Overhaul', 'More Lanterns', 'Fishing at Night', 'Old Railway Signs', 'Quiet Footsteps', 'Weather Forecast', 'Larger Backpack', 'Snow in Winter', 'Hand-drawn Map', 'Cats of the Harbour', 'Second Orchard']
const FOUND: FoundMod[] = [
  ...WORKSHOP.map((name, i): FoundMod => ({ id: id(100 + i), name, from: 'Steam Workshop', item: String(2900000000 + i), bytes: (i * 37 + 4) * MB })),
  { id: id(200), name: 'Camera Tools', from: 'BepInEx\\plugins', bytes: 0.3 * MB },
  { id: id(201), name: 'Photo Mode', from: 'BepInEx\\plugins', bytes: 1.2 * MB, off: true }
]
const BLOCKS: (Block | undefined)[] = [undefined, { why: 'antiCheat', name: 'Easy Anti-Cheat', file: 'EasyAntiCheat\\EasyAntiCheat_EOS_Setup.exe' }, undefined, { why: 'online' }, { why: 'protected' }, undefined, undefined, { why: 'gone' }]
const NEW_FILES = ['Data\\Textures\\Sky\\clouds_a.dds', 'Data\\Textures\\Sky\\clouds_b.dds', 'Data\\Textures\\Sky\\moon.dds', 'Data\\Scripts\\sky.dll', 'Data\\Textures\\Sky\\rain.dds', 'Data\\Textures\\Sky\\stars.dds', 'Data\\readme.txt']
const PLACES = ['', 'BepInEx\\plugins', 'Data']

type Api = Pick<LibraryApi, 'checkMods' | 'pickMod' | 'planMod' | 'addMod' | 'dropMod' | 'changeMods' | 'openModLink'>

export function mockMods(mode: string | null, get: () => LibrarySnapshot, update: (patch: Partial<LibrarySnapshot>) => void): Api {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const installed = (): Game[] => get().games.filter((game) => game.installed).sort((a, b) => a.title.localeCompare(b.title))
  let own = OWN()
  let sets = [{ id: id(11), name: 'Everything', on: 4 }, { id: id(12), name: 'Only the map', on: 1 }]
  const firstId = (): string | undefined => installed()[0]?.id

  const state = (open: ModsState['open']): ModsState => {
    const games: Record<string, GameMods> = {}
    installed().forEach((game, i) => {
      if (mode === 'looking' || mode === 'waiting' ? i > 5 : false) return
      const block = BLOCKS[i]
      const some = mode !== 'none'
      games[game.id] = { own: some && i === 0 ? own.length : 0, on: some && i === 0 ? own.filter(({ on }) => on).length : 0, workshop: some && (i === 0 || i === 2) ? 11 : some && i === 11 ? 3 : 0, found: some && i === 0 ? 2 : some && i === 5 ? 6 : 0, ...(block && { block }), ...(mode === 'stuck' && i === 0 && { stuck: true }) }
    })
    return {
      games, gone: mode === 'none' ? [] : [{ gameId: 'gog:gone', title: 'Paper Lighthouse', own: 2, on: 0 }],
      ...((mode === 'looking' || mode === 'waiting') && { looking: { left: 31, ...(mode === 'waiting' && { waiting: true as const }) } }), ...(open && { open })
    }
  }
  const openState = (gameId: string): NonNullable<ModsState['open']> => {
    const all = installed()
    const at = all.findIndex((game) => game.id === gameId)
    const block = BLOCKS[at]
    const some = at === 0 && mode !== 'none'
    const list = share(own).map((one) => (mode === 'changed' && one.id === id(1) ? { ...one, changed: 6 } : one))
    return {
      gameId, title: all[at]?.title ?? 'Paper Lighthouse', looking: false, own: some ? list : [], sets: some ? sets.map((set) => ({ ...set, current: set.on === own.filter(({ on }) => on).length })) : [],
      found: some ? FOUND : at === 2 ? FOUND.filter(({ item }) => item) : [], ...(!block && { folder: 'D:\\Games\\Sample' }), ...(block && { block }), ...(mode === 'manager' && { manager: 'Vortex' }),
      ...(mode === 'stuck' && some && { stuck: 'The last change was cut short. A program in the folder of this game is open. Close it first.' })
    }
  }
  const refresh = (gameId = get().mods?.open?.gameId): void => update({ mods: state(gameId ? openState(gameId) : undefined) })
  const plan = (place: string, strip: boolean): ModPlan => {
    const into = PLACES[Number(place)]!
    const files = NEW_FILES.map((path) => (strip ? '' : 'Clear Skies 2\\') + path).map((path, i) => ({ path: into ? `${into}\\${path}` : path, ...(!into && strip && i < 3 && { replaces: true as const }) }))
    return { places: PLACES.map((path, i) => ({ id: id(i), into: path, ...(i === 0 && { suggested: true as const }) })), place, strip, files, total: files.length, replaces: files.filter(({ replaces }) => replaces).length, shares: !into && strip ? [{ name: 'Calmer Weather', files: 3, on: true }] : [] }
  }

  return {
    async checkMods(gameId) {
      await wait(get().mods?.open?.gameId === gameId && get().mods ? 0 : 200)
      if (mode === 'failed') return { ok: false, error: 'This is not available on this PC.' }
      refresh(gameId ?? get().mods?.open?.gameId)
      return { ok: true }
    },
    async pickMod(gameId) {
      await wait(300)
      const { block } = openState(gameId)
      if (block && isRefusal(block)) return { ok: false, error: 'This game has an anti-cheat.' }
      if (mode === 'badfile') return { ok: false, error: 'The archive is damaged or not complete. Download it again.' }
      return { ok: true, picked: { token: id(1), file: 'Clear_Skies_2-118-2-0.zip', name: 'Clear Skies 2', bytes: 96 * MB, programs: ['Data\\Scripts\\sky.dll'], outer: 'Clear Skies 2', plan: plan(id(0), true) } }
    },
    async planMod(_token, place, strip) {
      await wait(150)
      return place === OTHER_PLACE ? { ok: false, error: 'Choose a folder inside the folder of the game.' } : { ok: true, plan: plan(place, strip) }
    },
    async addMod(_token, _place, _strip, name, on) {
      await wait(400)
      own = [...own, mod(20 + own.length, name, 7, 96 * MB, '', on)]
      refresh()
      return { ok: true, note: `${name} is ${on ? 'on' : 'off'}.` }
    },
    dropMod: async () => ({ ok: true }),
    async changeMods(gameId, change, ifChanged) {
      if (mode === 'locked') return { ok: false, error: 'Windows did not let the app change “sky.dll”. Either a program is using it, or the folder of the game is protected. Everything is as it was before.' }
      if (mode === 'changed' && !ifChanged && change.do !== 'repair') return { ok: false, error: '', changed: NEW_FILES.slice(0, 6) }
      for (let done = 0; done < 214 && change.do !== 'saveSet' && change.do !== 'deleteSet'; done += 40) {
        update({ mods: { ...state(openState(gameId)), work: { gameId, done, total: 214 } } })
        await wait(80)
      }
      if (change.do === 'switch') own = own.map((one) => (one.id === change.id ? { ...one, on: change.on } : one))
      if (change.do === 'allOff') own = own.map((one) => ({ ...one, on: false }))
      if (change.do === 'remove') own = own.filter((one) => one.id !== change.id)
      if (change.do === 'order') own = change.ids.map((one) => own.find((other) => other.id === one)!)
      if (change.do === 'useSet') own = own.map((one, i) => ({ ...one, on: i < sets.find((set) => set.id === change.id)!.on }))
      if (change.do === 'saveSet') sets = [...sets, { id: id(30 + sets.length), name: change.name, on: own.filter(({ on }) => on).length }]
      if (change.do === 'deleteSet') sets = sets.filter((set) => set.id !== change.id)
      if (change.do === 'repair') mode = null
      refresh(firstId())
      return { ok: true }
    },
    openModLink: async () => ({ ok: true })
  }
}
