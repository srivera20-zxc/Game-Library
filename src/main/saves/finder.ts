import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { PlaceFrom, PlaceIs } from '../../shared/saves'
import { normalise } from '../../shared/collections'
import { titleKey } from '../../shared/titles'
import type { Game } from '../../shared/types'
import { isShared } from '../added/folder'
import { asObject, asText } from '../providers/system'
import { isInside, samePath } from '../storage/steam-leftovers'
import { fromPortable, portable, type HomeName, type Homes } from './homes'
import { knownPlaces } from './known'
import { isOfProgram, isSkippedFolder } from './rules'

/** Finds where a game keeps its saves. Only lists folders, and opens nothing but the small files in which an engine names its game. */

export interface Found {
  /** The same on every PC, so that a backup from another one finds its place here. Never used as a path. */
  key: string
  path: string
  label: string
  is: PlaceIs
  from: PlaceFrom
  /** Only these, from `path`. */
  names?: string[]
}

export interface Where {
  homes: Homes
  steamRoot?: string
  ubisoftRoot?: string
}

/** Folders of the user's data by their plain name, so that each game needs no search of its own. */
export type Index = Map<string, string[]>

const plain = (words: string): string => words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const MOST_IN_A_FOLDER = 3_000
/** Shorter names fit too much. */
const SHORTEST = 4

const foldersIn = async (path: string): Promise<string[]> =>
  (await readdir(path, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory()).slice(0, MOST_IN_A_FOLDER).map(({ name }) => name)
const isFolder = (path: string): Promise<boolean> => lstat(path).then((info) => info.isDirectory(), () => false)

/** Two levels, because many games are in a folder of their maker. */
export async function indexHomes(homes: Homes, rest: () => Promise<void> = async () => undefined): Promise<Index> {
  const index: Index = new Map()
  const add = (name: string, path: string): void => void index.set(plain(name), [...(index.get(plain(name)) ?? []), path])
  const roots = [homes.Documents, homes.Documents && win32.join(homes.Documents, 'My Games'), homes['Saved Games'], homes.AppData, homes.LocalLow, homes.LocalAppData, homes.ProgramData]
  for (const root of roots.filter((one) => one !== undefined)) {
    const isData = root !== homes.Documents
    for (const name of await foldersIn(root)) {
      if (isData && (isOfProgram(name) || isSkippedFolder(name))) continue
      const path = win32.join(root, name)
      add(name, path)
      if (samePath(path, win32.join(homes.Documents ?? '', 'My Games'))) continue
      await rest()
      for (const inner of await foldersIn(path)) if (!isOfProgram(inner) && !isSkippedFolder(inner)) add(inner, win32.join(path, inner))
    }
  }
  return index
}

/** What a folder of the game says about how it was made. */
interface Made {
  /** The names that an Unreal game uses for itself. */
  projects: string[]
  unity?: { company: string; product: string }
}

async function howMade(root: string): Promise<Made> {
  const made: Made = { projects: [] }
  for (const name of await foldersIn(root)) {
    if (/_Data$/i.test(name) && !made.unity) {
      const [company, product] = (await readSmall(win32.join(root, name, 'app.info')))?.split(/\r?\n/).map((line) => line.trim()) ?? []
      if (company && product && isName(company) && isName(product)) made.unity = { company, product }
    }
    if (/^engine$/i.test(name)) continue
    if (await isFolder(win32.join(root, name, 'Content', 'Paks'))) made.projects.push(name)
  }
  return made
}
const isName = (words: string): boolean => words.length <= 120 && !/[\x00-\x1f\\/:*?"<>|%]/.test(words) && !/^\.+$/.test(words)
async function readSmall(path: string): Promise<string | undefined> {
  const info = await stat(path).catch(() => undefined)
  return info?.isFile() && info.size <= 64 * 1024 ? readFile(path, 'utf8').catch(() => undefined) : undefined
}

const SAVES_INSIDE = /^(?:saves?|saved ?games?|save ?games?|save ?data|save ?files?|playersaves|userdata|savs?)$/i

/** The folder of a game, or undefined where it holds other things too. */
export async function gameRoot({ installPath, installed }: Pick<Game, 'installPath' | 'installed'>): Promise<string | undefined> {
  if (!installed || !installPath || !/^[a-z]:[\\/]/i.test(installPath)) return undefined
  const root = await realpath(installPath).catch(() => undefined)
  return root && !isShared(root) && (await isFolder(root)) ? root : undefined
}

/** `expected`: also places that are not there yet, where the game itself says which one it will be. */
export async function findPlaces(game: Game, where: Where, index: Index, expected = false): Promise<Found[]> {
  const { homes, steamRoot, ubisoftRoot } = where
  const found: Found[] = []
  const root = await gameRoot(game)
  /** Better reasons come first, so what is inside or around a place that is there already adds nothing. */
  const add = async (from: PlaceFrom, path: string, label: string, key?: string): Promise<void> => {
    const info = await lstat(path).catch(() => undefined)
    if (info ? !info.isDirectory() || !samePath(await realpath(path).catch(() => ''), path) : !expected || (from !== 'known' && from !== 'engine')) return
    if (found.some((one) => isInside(path, one.path) || isInside(one.path, path))) return
    found.push({ key: key ?? portable(path, homes, root ? [['Game', root]] : []), path, label, is: 'folder', from })
  }

  const steam = game.store === 'steam' ? game.storeGameId : game.launch?.steamAppId
  const made = root ? await howMade(root) : { projects: [] }
  for (const words of knownPlaces(game.store === 'steam' ? game.storeGameId : undefined, [game.title])) {
    const path = fromPortable(words, homes)
    if (path) await add('known', path, 'Saves')
  }
  for (const project of made.projects) {
    const saved = homes.LocalAppData && win32.join(homes.LocalAppData, project, 'Saved')
    if (!saved) continue
    const games = win32.join(saved, 'SaveGames')
    await add('engine', (await isFolder(games)) ? games : saved, 'Saves')
  }
  if (made.unity && homes.LocalLow) await add('engine', win32.join(homes.LocalLow, made.unity.company, made.unity.product), 'Saves')
  if (root) for (const path of await savesInside(root)) await add('game', path, `Saves in ${win32.relative(root, path)}`)
  await findInStores()
  await findByName()
  if (made.unity) {
    const key = `HKCU\\Software\\${made.unity.company}\\${made.unity.product}`
    found.push({ key, path: key, label: 'Settings in the registry', is: 'registry', from: 'registry' })
  }
  return found

  async function findInStores(): Promise<void> {
    if (steam && /^[1-9]\d{0,9}$/.test(steam) && steamRoot) {
      const users = win32.join(await realpath(steamRoot).catch(() => steamRoot), 'userdata')
      const accounts = (await foldersIn(users)).filter((name) => /^[1-9]\d*$/.test(name)).sort()
      const has: string[] = []
      for (const account of accounts) if (await isFolder(win32.join(users, account, steam, 'remote'))) has.push(account)
      for (const [i, account] of has.entries()) await add('steam', win32.join(users, account, steam, 'remote'), has.length > 1 ? `Steam Cloud, account ${i + 1}` : 'Steam Cloud', `Steam Cloud${i > 0 ? ` ${i + 1}` : ''}`)
    }
    const ubisoft = game.launch?.ubisoftId
    if (ubisoft && /^\d{1,10}$/.test(ubisoft) && ubisoftRoot) {
      const all = win32.join(await realpath(ubisoftRoot).catch(() => ubisoftRoot), 'savegames')
      const users = await foldersIn(all)
      for (const [i, user] of users.entries()) await add('ubisoft', win32.join(all, user, ubisoft), 'Ubisoft Connect', `Ubisoft Connect${i > 0 ? ` ${i + 1}` : ''}`)
    }
    if (game.store === 'gog' && root && homes.LocalAppData && /^\d+$/.test(game.storeGameId)) {
      const client = asText(asObject(parse(await readSmall(win32.join(root, `goggame-${game.storeGameId}.info`)))).clientId)
      const all = win32.join(homes.LocalAppData, 'GOG.com', 'Galaxy', 'Applications')
      if (client && /^\d{5,25}$/.test(client)) await add('gog', win32.join(all, client, 'Storage'), 'GOG Galaxy', 'GOG Galaxy')
    }
    const family = game.store === 'xbox' ? game.launch?.packageFamilyName : undefined
    if (family && /^[\w.-]+_[a-z0-9]{13}$/i.test(family) && homes.LocalAppData) await add('xbox', win32.join(homes.LocalAppData, 'Packages', family, 'SystemAppData', 'wgs'), 'Saves of the Xbox app', 'Xbox app')
  }

  async function findByName(): Promise<void> {
    const exe = game.launch?.exe
    const words = [game.title, ...(root ? [win32.basename(root)] : []), ...(exe && !/^(?:launcher|game|start|run|main|app|client)$/i.test(win32.basename(exe, '.exe')) ? [win32.basename(exe, win32.extname(exe))] : []), ...made.projects]
    const names = new Set([...words, ...words.map(titleKey), ...words.map(normalise)].map(plain).filter((name) => name.length >= SHORTEST))
    for (const path of [...names].flatMap((name) => index.get(name) ?? [])) {
      const inside = [win32.join(path, 'Saved', 'SaveGames'), win32.join(path, 'Saved')]
      const better = (await isFolder(inside[0]!)) ? inside[0]! : (await isFolder(inside[1]!)) ? inside[1]! : path
      await add('name', better, 'Saves')
    }
    // Ren'Py puts a number behind the name.
    if (homes.AppData) for (const name of await foldersIn(win32.join(homes.AppData, 'RenPy'))) if (names.has(plain(name.replace(/-\d+$/, '')))) await add('engine', win32.join(homes.AppData, 'RenPy', name), 'Saves')
    if (homes.AppData) for (const name of await foldersIn(win32.join(homes.AppData, 'Godot', 'app_userdata'))) if (names.has(plain(name))) await add('engine', win32.join(homes.AppData, 'Godot', 'app_userdata', name), 'Saves')
  }
}

const parse = (text: string | undefined): unknown => {
  try {
    return JSON.parse(text ?? '')
  } catch {
    return undefined
  }
}

/** Old games and those of small makers keep saves next to the program. */
async function savesInside(root: string): Promise<string[]> {
  const found: string[] = []
  for (const name of await foldersIn(root)) {
    const path = win32.join(root, name)
    if (SAVES_INSIDE.test(name)) found.push(path)
    else for (const inner of await foldersIn(path)) {
      if (SAVES_INSIDE.test(inner)) found.push(win32.join(path, inner))
      else if (/^saved$/i.test(inner) && (await isFolder(win32.join(path, inner, 'SaveGames')))) found.push(win32.join(path, inner, 'SaveGames'))
    }
  }
  return found.slice(0, 5)
}

export type { HomeName }
