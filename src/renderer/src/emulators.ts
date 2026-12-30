import { emulatorFor, MIXED, SYSTEM_IDS, systemName, type EmulatedGame, type Emulator, type EmulatorChange, type EmulatorsState, type GameFolder, type SystemFiles, type SystemId } from '../../shared/emulators'
import type { Game, UserGameData } from '../../shared/types'
import { formatSize, gameCount, listed } from './format'
import { normalise } from '../../shared/collections'
import { compareNames } from './library'

/** What the Emulators tab works out from its state. Nothing here changes anything. */

export type Section = 'emulators' | 'folders' | 'games' | 'check'

/** All systems by name, with those of the user. */
export const allSystems = (state: Pick<EmulatorsState, 'systems'>): SystemId[] =>
  [...SYSTEM_IDS, ...state.systems.map(({ id }) => id)].sort((a, b) => compareNames(systemName(a, state.systems), systemName(b, state.systems)))

export const playerOf = (state: EmulatorsState, game: Pick<EmulatedGame, 'system' | 'emulator'>): Emulator | undefined => emulatorFor(state.emulators, state.plays, game.system, game.emulator)

/** How many games each emulator would start. */
export function countPlayed(state: EmulatorsState): Map<string, number> {
  const counts = new Map<string, number>()
  for (const game of state.games) {
    const { id } = playerOf(state, game) ?? {}
    if (id && !game.leftOut) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

const names = (files: SystemFiles['files']): string => listed(files.slice(0, 6).map(({ name }) => name), 'or')

/** One line about a file that an emulator needs, or undefined when there is nothing to say. */
export function needText({ state, files }: SystemFiles, folder: string | undefined): string {
  const where = folder ? ` in ${folder}` : ''
  switch (state) {
    case 'ready': return files.some((file) => file.state === 'known') ? 'There, and the right file' : 'There'
    case 'wrong': return `${names(files.filter((file) => file.state === 'wrong'))} is there, but is not the file that its name says`
    case 'missing': return files.length > 0 ? `Missing. It looks for ${names(files)}${where}` : `Missing. It looks${where || ' in its own folder'}`
    case 'optional': return 'Not there. It works without, but some games may not'
    case 'own': return 'Chosen in the settings of the emulator, so the app cannot see it'
    case 'unset': return 'The app does not know where this emulator looks. Choose the folder to check it'
  }
}

export type Standing = 'ready' | 'needs' | 'gone' | 'cores'
/** Whether it can start games now. */
export const standingOf = ({ problem, needs }: Emulator): Standing => problem ?? (needs.some(({ state }) => state === 'missing' || state === 'wrong') ? 'needs' : 'ready')
export const STANDING_TEXT: Record<Standing, string> = { ready: 'Ready', needs: 'Needs a system file', gone: 'Not there now', cores: 'Has no cores' }

export const folderName = ({ path }: Pick<GameFolder, 'path'>): string => path.split('\\').filter(Boolean).at(-1) ?? path

export type Fix = { change: EmulatorChange } | { edit: string } | { folder: string } | { section: Section; system?: SystemId } | { add: 'emulator' } | { look: true }
export interface Problem {
  key: string
  title: string
  text: string
  /** Something may still work. */
  mild?: true
  fixes: { label: string; fix: Fix }[]
}

/** What keeps games from starting, and what the app was not sure about. */
export function findProblems(state: EmulatorsState): Problem[] {
  const problems: Problem[] = []
  const add = (key: string, title: string, text: string, fixes: Problem['fixes'], mild = false): void => void problems.push({ key, title, text, fixes, ...(mild && { mild: true as const }) })
  const played = countPlayed(state)
  const lost = new Map<SystemId, number>()
  for (const game of state.games) if (!game.leftOut && !playerOf(state, game)) lost.set(game.system, (lost.get(game.system) ?? 0) + 1)
  for (const [system, count] of lost) {
    const name = systemName(system, state.systems)
    add(`lost:${system}`, `Nothing plays ${name}`, `${gameCount(count)} cannot start until you add an emulator for ${name}, or say in its settings that one of yours plays it.`, [{ label: 'Add an emulator', fix: { add: 'emulator' } }])
  }
  for (const one of state.emulators) {
    const { id, name, needs, files, problem } = one
    if (problem === 'gone') add(`gone:${id}`, `${name} is not there now`, `${one.file} is no longer in ${one.folder}. If you moved it, choose the program again. Your choices for it stay.`, [{ label: 'Choose the program', fix: { change: { kind: 'locateEmulator', id } } }])
    if (problem === 'cores') add(`cores:${id}`, `${name} has no cores`, 'It needs a core for each system before it can play anything. You get them in RetroArch itself, under Main Menu, Load Core.', [{ label: 'Look again', fix: { look: true } }])
    // An emulator that the user has no games for is not a problem.
    if (played.get(id)) for (const need of needs.filter(({ state: how }) => how === 'missing' || how === 'wrong')) {
      add(`need:${id}:${need.system}`, `${name} needs a system file for ${systemName(need.system, state.systems)}`, `${needText(need, files?.path)}. It has to come from your own console.`, [{ label: 'Choose another folder', fix: { change: { kind: 'place', id, what: 'files' } } }])
    }
  }
  for (const folder of state.folders) {
    const name = folderName(folder)
    const locate = { label: 'Choose where it is', fix: { change: { kind: 'locateFolder', id: folder.id } as const } }
    if (folder.problem === 'gone') add(`folder:${folder.id}`, `${name} is not there now`, `${folder.path} was not found. If it is on another drive, connect it. Your choices for its games stay.`, [locate])
    if (folder.problem === 'unreadable') add(`folder:${folder.id}`, `${name} cannot be read`, `Windows does not let the app look in ${folder.path}.`, [{ label: 'Look again', fix: { change: { kind: 'look', id: folder.id } } }])
    if (folder.unsure) add(`unsure:${folder.id}`, `${folder.unsure === 1 ? '1 file' : `${folder.unsure.toLocaleString('en')} files`} in ${name} left out`, 'Several systems use files of this type, so the app cannot tell which one they are for. Put them in a folder named after the system, or choose one system for this folder.', [{ label: 'Change folder', fix: { folder: folder.id } }], true)
    if (folder.cut) add(`cut:${folder.id}`, `${name} is very large`, 'The app stopped before it had seen everything. Choose the folders inside it instead.', [{ label: 'Change folder', fix: { folder: folder.id } }], true)
  }
  for (const game of state.games) if (game.empty) add(`empty:${game.id}`, `${game.title} is empty`, `${game.path} has nothing in it, so it cannot start. Copy it again.`, [{ label: 'Leave it out', fix: { change: { kind: 'games', ids: [game.id], leftOut: true } } }])
  return problems
}

export const GAME_SORTS = { name: 'Name', system: 'System', size: 'Size', playtime: 'Playtime', lastPlayed: 'Last played', added: 'Date added' } as const
export interface GameFilters {
  search: string
  system: SystemId | ''
  region: string
  language: string
  /** `lost`: no emulator plays it. */
  show: 'in' | 'favourites' | 'out' | 'lost' | 'all'
  sort: keyof typeof GAME_SORTS
  descending: boolean
}
export const ALL_GAMES: GameFilters = { search: '', system: '', region: '', language: '', show: 'in', sort: 'name', descending: false }

const regionsOf = ({ region }: EmulatedGame): string[] => region?.split(', ') ?? []
/** What can be chosen, with how many games each has. */
export function gameChoices(games: readonly EmulatedGame[], key: 'system' | 'region' | 'language'): [value: string, count: number][] {
  const counts = new Map<string, number>()
  for (const game of games) for (const value of key === 'system' ? [game.system] : key === 'region' ? regionsOf(game) : (game.languages ?? [])) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts].sort(([a], [b]) => compareNames(a, b))
}

export function showGames(state: EmulatorsState, filters: GameFilters, library: ReadonlyMap<string, Game>, userData: Readonly<Record<string, UserGameData>>): EmulatedGame[] {
  const search = normalise(filters.search)
  const number = ({ id, bytes, addedAt }: EmulatedGame): number => {
    const { playtimeMinutes = 0, lastPlayedAt } = library.get(id) ?? {}
    return { size: bytes, added: addedAt, playtime: playtimeMinutes, lastPlayed: Date.parse(lastPlayedAt ?? '') || 0, name: 0, system: 0 }[filters.sort]
  }
  const direction = filters.descending ? -1 : 1
  return state.games
    .filter((game) => (!search || normalise(`${game.title} ${game.file} ${systemName(game.system, state.systems)}`).includes(search))
      && (!filters.system || game.system === filters.system) && (!filters.region || regionsOf(game).includes(filters.region)) && (!filters.language || game.languages?.includes(filters.language) === true)
      && { all: true, in: !game.leftOut, out: game.leftOut === true, favourites: userData[game.id]?.favourite === true, lost: !game.leftOut && !playerOf(state, game) }[filters.show])
    .sort((a, b) => direction * (number(a) - number(b) || (filters.sort === 'system' ? compareNames(systemName(a.system, state.systems), systemName(b.system, state.systems)) : 0)) || (filters.sort === 'name' ? direction : 1) * compareNames(a.title, b.title))
}

export const systemsText = (state: Pick<EmulatorsState, 'systems'>, systems: readonly SystemId[], most = 4): string => {
  const all = systems.map((id) => systemName(id, state.systems))
  return all.length > most + 1 ? `${all.slice(0, most).join(', ')} and ${all.length - most} more` : listed(all, 'and')
}

export const gameLine = (state: EmulatorsState, game: EmulatedGame): string =>
  [systemName(game.system, state.systems), game.region, game.discs && `${game.discs.length} discs`, formatSize(game.bytes)].filter(Boolean).join(' · ')

/** Systems with games or with a choice between emulators. */
export const systemsInUse = (state: EmulatorsState): SystemId[] => {
  const used = new Set([...state.games.filter(({ leftOut }) => !leftOut).map(({ system }) => system), ...state.folders.map(({ system }) => system).filter((system) => system !== MIXED)])
  return allSystems(state).filter((system) => used.has(system) || state.plays[system])
}
