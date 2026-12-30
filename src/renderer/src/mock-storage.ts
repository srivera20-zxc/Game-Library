import type { Leftover, Leftovers, LeftoverKind, StorageState, StoredGame } from '../../shared/storage'
import type { Game } from '../../shared/types'

/** Sample drives for the Storage page. `?storage=`: `measuring`, `waiting`, `stopped`, `failed`, `gone`, `clean`, `problem` or `binfull`. */

const GB = 1024 ** 3
const LETTERS = ['D', 'D', 'E', 'C', 'D', 'F']
const LEFT: [LeftoverKind, string, string, number, Partial<Leftover>?][] = [
  ['shaders', 'Night Train', 'D:\\SteamLibrary\\steamapps\\shadercache\\990010', 1.7],
  ['shaders', 'Quiet Harbour', 'D:\\SteamLibrary\\steamapps\\shadercache\\990020', 0.62],
  ['shaders', 'Steam game 990030', 'C:\\Program Files (x86)\\Steam\\steamapps\\shadercache\\990030', 0.21],
  ['download', 'Salt Circuit', 'D:\\SteamLibrary\\steamapps\\downloading\\990040', 23.4],
  ['folder', 'Broken Lantern', 'D:\\SteamLibrary\\steamapps\\common\\Broken Lantern', 41.8, { usedOn: 'E' }],
  ['folder', 'Frozen Expedition Dedicated Server', 'D:\\SteamLibrary\\steamapps\\common\\Frozen Expedition Dedicated Server', 6.3],
  ['folder', 'Paper Crown', 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Paper Crown', 0.04, { unreadable: true }]
]

export function mockStorage(games: Game[], mode: string | null): StorageState {
  const installed = games.filter((game) => game.installed)
  const lost = mode === 'measuring' || mode === 'waiting' || mode === 'stopped'
  const stored = Object.fromEntries(installed.map((game, i): [string, StoredGame] => {
    const letter = LETTERS[i % LETTERS.length]!
    if (lost && i % 4 === 1) return [game.id, { letter, why: 'waiting' }]
    if (i === 9) return [game.id, { letter, why: 'missing' }]
    if (i === 12) return [game.id, { letter, why: 'unreadable' }]
    return [game.id, { letter, ...(game.sizeBytes ? { bytes: game.sizeBytes } : { why: 'waiting' }) }]
  }))
  const left = Object.values(stored).filter(({ why }) => why === 'waiting').length
  const name = installed.find(({ id }) => stored[id]!.why === 'waiting')?.title ?? ''
  const used = (letter: string) => Object.values(stored).reduce((sum, one) => sum + (one.letter === letter ? (one.bytes ?? 0) : 0), 0)
  const drive = (letter: string, rest: number, free: number) => ({ letter, total: used(letter) + (rest + free) * GB, free: free * GB })
  return {
    drives: [drive('C', 388, 214), drive('D', 61, 38), drive('E', 903, 611), mode === 'gone' ? { letter: 'F' } : drive('F', 12, 420)],
    games: stored,
    ...(mode === 'measuring' && { measuring: { name, left } }),
    ...(mode === 'waiting' && { measuring: { name, left, waiting: true as const } }),
    ...(mode === 'stopped' && { stopped: left })
  }
}

export function mockLeftovers(mode: string | null): Leftovers {
  const problems = mode === 'problem' ? ['The Steam library on F: is not there now, so it was not searched.', 'One of Steam’s files about its games on E: could not be read. Folders of games there are not listed, because one of them could be in use.'] : []
  const items = mode === 'clean' || mode === 'problem' ? [] : LEFT.map(([kind, name, path, size, more], i): Leftover => ({ id: String(i).padStart(20, '0'), kind, name, path, letter: path[0]!, ...(!more?.unreadable && !(mode === 'waiting' && i > 2) && { bytes: Math.round(size * GB) }), ...more }))
  return { state: 'done', libraries: 3, items, problems }
}
