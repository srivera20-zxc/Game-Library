import { isRefusal, OTHER_PLACE, type Block, type FoundMod, type GameMods, type ImportedSet, type ModCategory, type ModChange, type ModConflict, type ModPlan, type ModProblem, type ModSet, type ModsState, type OwnMod, type OwnModFile } from '../../shared/mods'
import type { PluginList } from '../../shared/plugins'
import type { Game, LibraryApi, LibrarySnapshot } from '../../shared/types'

/** Sample mods for the Mods page. `?mods=`: `looking`, `waiting`, `none`, `failed`, `changed`, `stuck`, `badfile`, `locked`, `manager`, `partly` or `many`. The first installed games by name have the most to show. */

const MB = 1024 ** 2
const id = (n: number): string => String(n).padStart(12, '0')
const mod = (n: number, name: string, files: number, bytes: number, into: string, on = true, more: Partial<OwnMod> = {}): OwnMod => ({ id: id(n), name, file: `${name}.zip`, addedAt: `2026-12-${String(28 - (n % 27)).padStart(2, '0')}T10:00:00Z`, on, files, bytes, into, shares: [], ...more })
const page = (modId: number, version: string): Partial<OwnMod> => ({ version, nexus: { domain: 'samplegame', modId, fileId: modId - 98 } })
const OWN = (): OwnMod[] => [
  mod(1, 'Sharper Textures', 214, 1480 * MB, 'Data\\Textures', true, { ...page(118, '3.2'), category: 'Visuals' }),
  mod(2, 'Calmer Weather', 12, 3.4 * MB, 'Data\\Textures\\Sky', true, { ...page(119, '1.4'), category: 'Weather', noted: true }),
  mod(3, 'Better Map', 4, 0.8 * MB, 'BepInEx\\plugins\\Better Map', true, { ...page(103, '1.0'), category: 'Interface', before: { version: '0.9' }, needs: [{ modId: 107, name: 'Weather Forecast', state: 'missing' }, { modId: 125, name: 'Menu Framework', state: 'on', id: id(7) }] }),
  mod(4, 'Longer Days', 2, 0.1 * MB, 'BepInEx\\plugins', false, { category: 'Must have' }),
  mod(5, 'Harbour Lights', 38, 212 * MB, 'Data\\Textures', true, { ...page(121, '2.0'), category: 'Visuals' }),
  mod(6, 'Night Sky', 9, 64 * MB, 'Data\\Textures\\Sky', true, { ...page(122, '1.1'), category: 'Weather' }),
  mod(7, 'Menu Framework', 21, 1.9 * MB, 'BepInEx\\plugins\\MenuFramework', true, { ...page(125, '5.0.1'), category: 'Must have' }),
  mod(8, 'Quiet Footsteps', 61, 18 * MB, 'Data\\Sound', true, { ...page(104, '1.2'), category: 'Sound', older: { made: '1.4', now: '1.6' } }),
  mod(9, 'Old Railway Signs', 14, 7 * MB, 'Data\\Textures', false),
  mod(10, 'Cats of the Harbour', 126, 88 * MB, 'Data\\Creatures', true, { ...page(105, '2.6'), category: 'Creatures', quiet: true })
]
const MANY = (): OwnMod[] => [...OWN(), ...Array.from({ length: 390 }, (_, i) => mod(1000 + i, `Sample Mod ${i + 1}`, 3 + (i % 80), (1 + (i * 37) % 300) * MB, 'Data', i % 5 !== 0, { ...page(1000 + i, `1.${i % 9}`), category: ['Visuals', 'Weather', 'Interface', 'Sound', 'Creatures', 'Quests'][i % 6]! }))]
/** Pairs with some of the same files, how many, and how many of those are identical. */
const PAIRS: [number, number, number, number][] = [[1, 2, 9, 2], [2, 6, 5, 0], [1, 5, 3, 3]]
const share = (all: OwnMod[]): OwnMod[] => all.map((one) => ({ ...one, shares: PAIRS.flatMap(([a, b, files, same]) => {
  const other = all.find((each) => each.id === (one.id === id(a) ? id(b) : one.id === id(b) ? id(a) : ''))
  return other ? [{ id: other.id, name: other.name, files, same, on: other.on, wins: all.indexOf(one) > all.indexOf(other) }] : []
}) }))
const WORKSHOP = ['Harbour Overhaul', 'More Lanterns', 'Fishing at Night', 'Old Railway Signs', 'Quiet Footsteps', 'Weather Forecast', 'Larger Backpack', 'Snow in Winter', 'Hand-drawn Map', 'Cats of the Harbour', 'Second Orchard']
const FOUND = (): FoundMod[] => [
  ...WORKSHOP.map((name, i): FoundMod => ({ id: id(100 + i), name, from: 'Steam Workshop', item: String(2900000000 + i), bytes: (i * 37 + 4) * MB })),
  { id: id(200), name: 'Camera Tools', from: 'BepInEx\\plugins', bytes: 0.3 * MB },
  { id: id(201), name: 'Photo Mode', from: 'BepInEx\\plugins', bytes: 1.2 * MB, off: true, kept: true },
  { id: id(202), name: 'Shared Library', from: 'BepInEx\\plugins', bytes: 0.2 * MB, why: 'Some files have a second name somewhere else, as another mod manager does it.' }
]
const PLUGINS = (): PluginList => ({ game: 'Sample Game', at: 'one', plugins: [
  { name: 'Sample.esm', on: true, master: true, masters: [], fixed: true }, { name: 'FarCoast.esm', on: true, master: true, masters: ['Sample.esm'], fixed: true },
  { name: 'HarbourOverhaul.esm', on: true, master: true, masters: ['Sample.esm'], mod: 'Harbour Overhaul' }, { name: 'SmallFixes.esl', on: true, master: true, light: true, masters: ['Sample.esm'] },
  { name: 'ClearSkies.esp', on: true, masters: ['Sample.esm'], mod: 'Night Sky' }, { name: 'HarbourSnowPatch.esp', on: true, masters: ['Sample.esm', 'HarbourOverhaul.esm', 'Snowfall.esp'] },
  { name: 'Snowfall.esp', on: false, masters: ['Sample.esm'] }, { name: 'Lanterns.esp', on: true, masters: ['Sample.esm', 'FarCoast.esm'], mod: 'Harbour Lights' }, { name: 'OldQuest.esp', on: false, masters: ['Sample.esm', 'QuestCore.esm'] }, { name: 'CatHomes.esp', on: true, light: true, masters: ['Sample.esm'], mod: 'Cats of the Harbour' }
], undo: true } as PluginList)
const BLOCKS: (Block | undefined)[] = [undefined, { why: 'antiCheat', name: 'Easy Anti-Cheat', file: 'EasyAntiCheat\\EasyAntiCheat_EOS_Setup.exe' }, undefined, { why: 'online' }, { why: 'protected' }, undefined, undefined, { why: 'gone' }]
const NEW_FILES = ['Data\\Textures\\Sky\\clouds_a.dds', 'Data\\Textures\\Sky\\clouds_b.dds', 'Data\\Textures\\Sky\\moon.dds', 'Data\\Scripts\\sky.dll', 'Data\\Textures\\Sky\\rain.dds', 'Data\\Textures\\Sky\\stars.dds', 'Data\\readme.txt']
const PLACES = ['', 'BepInEx\\plugins', 'Data']

type Api = Pick<LibraryApi, 'readOwnMod' | 'readModConflicts' | 'checkModHealth' | 'readPlugins' | 'changePlugins' | 'exportModSet' | 'importModSet' | 'checkMods' | 'pickMod' | 'planMod' | 'addMod' | 'dropMod' | 'changeMods' | 'openModLink'>

export function mockMods(mode: string | null, get: () => LibrarySnapshot, update: (patch: Partial<LibrarySnapshot>) => void): Api {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const installed = (): Game[] => get().games.filter((game) => game.installed).sort((a, b) => a.title.localeCompare(b.title))
  const start = mode === 'many' ? MANY() : OWN()
  let own = start
  let found = FOUND()
  let plugins = PLUGINS()
  let categories: ModCategory[] = [{ id: id(300), name: 'Must have', colour: 'mint' }, { id: id(301), name: 'Visuals', colour: 'purple' }, { id: id(302), name: 'Weather', colour: 'blue' }]
  const onNow = (): string[] => own.filter(({ on }) => on).map((one) => one.id)
  let sets: Omit<ModSet, 'current' | 'on'>[] = [{ id: id(11), name: 'Everything on', mods: onNow(), wants: [] }, { id: id(12), name: 'Only the map', mods: [id(3), id(7)], wants: [] }]
  let undo: { own: OwnMod[]; words: string } | undefined
  const notes = new Map([[id(2), 'Only with Sharper Textures. Rain is too loud at 100%.']])
  /** Gives words for what can be taken back. */
  const act = (change: ModChange): string | undefined => {
    const many = (ids: string[]) => (ids.length === 1 ? own.find((one) => one.id === ids[0])?.name : `${ids.length} mods`)
    const pick = (ids: string[]) => ids.flatMap((one) => own.find((other) => other.id === one) ?? [])
    switch (change.do) {
      case 'switch': own = own.map((one) => (change.ids.includes(one.id) ? { ...one, on: change.on } : one)); return `${many(change.ids)} ${change.on ? 'on' : 'off'}`
      case 'allOff': own = own.map((one) => ({ ...one, on: false })); return 'All mods off'
      case 'order': own = pick(change.ids); return 'New order'
      case 'win': { const winner = own.find((one) => one.id === change.winner)!; const rest = own.filter((one) => one !== winner); own = rest.toSpliced(rest.findIndex((one) => one.id === change.loser) + 1, 0, winner); return `${winner.name} wins` }
      case 'useSet': { const set = sets.find((one) => one.id === change.id)!; own = [...own.filter((one) => !set.mods.includes(one.id)).map((one) => ({ ...one, on: false })), ...pick(set.mods).map((one) => ({ ...one, on: true }))]; return `Set ${set.name}` }
      case 'undo': own = undo?.own ?? own; return undefined
      case 'remove': own = own.filter((one) => !change.ids.includes(one.id)); return undefined
      case 'saveSet': sets = [...sets, { id: id(30 + sets.length), name: change.name, mods: onNow(), wants: [] }]; return undefined
      case 'deleteSet': sets = sets.filter((set) => set.id !== change.id); return undefined
      case 'renameSet': sets = sets.map((set) => (set.id === change.id ? { ...set, name: change.name } : set)); return undefined
      case 'copySet': sets = [...sets, { ...sets.find((set) => set.id === change.id)!, id: id(30 + sets.length), name: change.name }]; return undefined
      case 'importSet': sets = [...sets, { id: id(30 + sets.length), name: change.name, mods: [id(1), id(2), id(3)], wants: [{ name: 'Lanterns and Lamps', modId: 102, fileId: 17 }] }]; return undefined
      case 'inSet': sets = sets.map((set) => (set.id === change.id ? { ...set, mods: change.on ? [...new Set([...set.mods, ...change.ids])] : set.mods.filter((one) => !change.ids.includes(one)) } : set)); return undefined
      case 'category': own = own.map(({ category, ...one }) => (change.ids.includes(one.id) ? { ...one, ...(change.name && { category: change.name }) } : { ...one, ...(category && { category }) })); return undefined
      case 'editCategory': { const old = categories.find((one) => one.id === change.id)?.name; own = own.map((one) => (old && one.category === old ? { ...one, category: change.name } : one)); const next = { id: change.id ?? id(310 + categories.length), name: change.name, colour: change.colour }; categories = change.id ? categories.map((one) => (one.id === change.id ? next : one)) : [...categories, next]; return undefined }
      case 'deleteCategory': { const old = categories.find((one) => one.id === change.id)?.name; own = own.map(({ category, ...one }) => ({ ...one, ...(category && category !== old && { category }) })); categories = categories.filter((one) => one.id !== change.id); return undefined }
      case 'notes': notes.set(change.id, change.text); return undefined
      case 'quiet': own = own.map(({ quiet, ...one }) => ({ ...one, ...((change.ids.includes(one.id) ? change.on : quiet) && { quiet: true as const }) })); return undefined
      case 'found': found = change.how === 'delete' || change.how === 'takeOver' ? found.filter((one) => one.id !== change.id) : found.map(({ off: _, kept: __, ...one }) => (one.id === change.id && change.how === 'off' ? { ...one, off: true, kept: true } : one)); return undefined
      default: return undefined
    }
  }
  const firstId = (): string | undefined => installed()[0]?.id

  const state = (open: ModsState['open']): ModsState => {
    const games: Record<string, GameMods> = {}
    installed().forEach((game, i) => {
      if (mode === 'looking' || mode === 'waiting' ? i > 5 : false) return
      const block = BLOCKS[i]
      const some = mode !== 'none'
      games[game.id] = { own: some && i === 0 ? own.length : 0, on: some && i === 0 ? own.filter(({ on }) => on).length : 0, workshop: some && (i === 0 || i === 2) ? 11 : some && i === 11 ? 3 : 0, ...(some && i === 0 && { problems: 2 }), found: some && i === 0 ? 3 : some && i === 5 ? 6 : 0, ...(block && { block }), ...(mode === 'stuck' && i === 0 && { stuck: true }) }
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
      gameId, title: all[at]?.title ?? 'Paper Lighthouse', looking: false, own: some ? list : [], sets: some ? sets.map((set) => ({ ...set, on: set.mods.length, current: set.mods.join() === onNow().join() })) : [], categories, keptBytes: some ? 640 * MB : 0, ...(some && { plugins: true as const }), ...(undo && { undo: undo.words }),
      found: some ? found : at === 2 ? found.filter(({ item }) => item) : [], ...(!block && { folder: 'D:\\Games\\Sample' }), ...(block && { block }), ...(mode === 'manager' && { manager: 'Vortex' }),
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
      for (let done = 0; done < 214 && ['switch', 'remove', 'order', 'win', 'allOff', 'useSet', 'undo', 'repair'].includes(change.do); done += 40) {
        update({ mods: { ...state(openState(gameId)), work: { gameId, done, total: 214 } } })
        await wait(80)
      }
      const before = own
      const words = act(change)
      undo = words ? { own: before, words } : change.do === 'undo' ? undefined : undo
      if (change.do === 'repair') mode = null
      refresh(firstId())
      if (mode === 'partly' && change.do === 'switch' && change.ids.length > 1) return { ok: true, note: 'Not all of them worked.', results: change.ids.map((one, i) => ({ name: own.find((each) => each.id === one)!.name, ok: i !== 1, text: i === 1 ? 'stays as it was. Windows did not let the app change “sky.dll”.' : change.on ? 'is on.' : 'is off.' })) }
      return { ok: true, ...(words && { note: `${words}.`, undo: true as const }) }
    },
    async readOwnMod(_game, one) {
      await wait(150)
      const list = share(own)
      const mine = list.find((each) => each.id === one)!
      const names = ['rock_a.dds', 'rock_b.dds', 'water.dds', 'harbour\\wall.dds', 'harbour\\crane.dds', 'harbour\\ropes.dds', 'sky\\clouds_a.dds', 'sky\\clouds_b.dds', 'sky\\moon.dds', 'readme.txt']
      const over = mine.shares.find(({ on, wins }) => on && !wins)
      const files = Array.from({ length: mine.files }, (_, i): OwnModFile => ({ path: `${mine.into}\\${i < names.length ? names[i] : `parts\\part_${i}.dds`}`, bytes: Math.round(mine.bytes / mine.files), state: !mine.on ? 'off' : over && i > 5 && i < 9 ? 'covered' : i === 1 && mine.id === id(1) ? 'changed' : 'used', ...(over && mine.on && i > 5 && i < 9 && { by: over.name }), ...(i < 4 && { replaces: true as const }) }))
      return { ok: true, at: Date.now(), data: { notes: notes.get(one) ?? '', files, total: files.length, made: mine.older ? [mine.older.made] : ['1.6'], log: [{ at: '2026-11-02T18:00:00Z', what: 'added', version: mine.before?.version ?? mine.version }, { at: '2026-12-08T20:00:00Z', what: 'off' }, { at: '2026-12-09T19:00:00Z', what: 'on' }, ...(mine.before ? [{ at: '2026-12-20T12:00:00Z', what: 'updated' as const, version: mine.version }] : [])] } }
    },
    async readModConflicts() {
      await wait(150)
      const at = (one: string) => own.findIndex((each) => each.id === one)
      const data = PAIRS.flatMap(([a, b, total, same]): ModConflict[] => {
        const [first, second] = [own[at(id(a))], own[at(id(b))]]
        if (!first?.on || !second?.on) return []
        const [winner, loser] = at(first.id) > at(second.id) ? [first, second] : [second, first]
        return [{ winner, loser, total, differ: total - same, files: Array.from({ length: total }, (_, i) => ({ path: `Data\\Textures\\Sky\\${['clouds_a', 'clouds_b', 'moon', 'stars', 'rain', 'fog', 'dawn', 'dusk', 'snow'][i]}.dds`, ...(i >= total - same ? { same: true as const } : i === 0 && a === 1 && { final: 'Night Sky' }) })) }]
      })
      return { ok: true, at: Date.now(), data }
    },
    async checkModHealth() {
      await wait(300)
      const problems: ModProblem[] = [
        { id: 'a', kind: 'changed', title: '3 files of Sharper Textures have changed', text: 'An update of the game or another app did this. The app can put its own files back.', items: NEW_FILES.slice(0, 3), fix: { label: 'Put back', change: { do: 'repair' } } },
        { id: 'b', kind: 'need', title: 'Better Map needs Weather Forecast', text: 'You do not have it. Better Map may not work without it.', fix: { label: 'Get it', get: [{ modId: 107, name: 'Weather Forecast' }] } },
        { id: 'c', kind: 'plugins', title: 'HarbourSnowPatch.esp needs a plugin that is off', text: 'Snowfall.esp has to be on and come before it. The game may not start like this.', fix: { label: 'Show the plugins', open: 'plugins' } },
        { id: 'd', kind: 'older', title: 'Quiet Footsteps is for an older version of the game', text: 'Its page names version 1.4, and 1.6 is installed. It can still work.', fix: { label: 'Show the mod', mod: id(8) } },
        { id: 'e', kind: 'folders', title: '2 empty folders are left over', text: 'A mod that is gone made them. They do no harm.', items: ['BepInEx\\plugins\\OldMap', 'Data\\Textures\\Old'], fix: { label: 'Remove them', change: { do: 'tidy' } } },
        { id: 'f', kind: 'copy', title: 'The app’s copy of Old Railway Signs is not complete', text: '1 file is missing, so the app cannot turn it on. Remove the mod and add it again from its file.' }
      ]
      return { ok: true, at: Date.now(), data: { problems: mode === 'none' ? [] : problems, mods: own.length, files: own.reduce((sum, one) => sum + one.files, 0) } }
    },
    readPlugins: async () => { await wait(100); return { ok: true, at: Date.now(), data: plugins } },
    async changePlugins(_game, change) {
      await wait(200)
      if (change.do === 'undo') plugins = PLUGINS()
      else plugins = { ...plugins, at: 'two', undo: true, plugins: change.plugins.map(({ name, on }) => ({ ...plugins.plugins.find((one) => one.name === name)!, on })) }
      return { ok: true, note: 'The list was saved.' }
    },
    exportModSet: async () => ({ ok: true, note: 'The set was saved to a file.' }),
    async importModSet() {
      const data: ImportedSet = { token: id(9), name: 'Cosy harbour', game: 'Sample Game', mods: [
        ...own.slice(0, 3).map((one) => ({ name: one.name, version: one.version, on: true, have: { id: one.id, name: one.name, version: one.version } })),
        { name: 'Lanterns and Lamps', version: '3.2', on: true, nexus: { modId: 102, fileId: 17 } }, { name: 'Winter Clothes', version: '1.0', on: true, nexus: { modId: 110, fileId: 17 } }, { name: 'My own fix', on: true }
      ] } as ImportedSet
      return { ok: true, at: Date.now(), data }
    },
    openModLink: async () => ({ ok: true })
  }
}
