import { readFile, readdir } from 'node:fs/promises'
import { join, normalize } from 'node:path'
import type { SteamPrice } from '../../shared/deals'
import type { Game, InstalledGame, LibraryGame, PlayMode, Provider, VrSupport } from '../../shared/types'
import {
  asArray,
  asCount,
  asObject,
  asText,
  chunk,
  exists,
  existing,
  fetchJson,
  isMissing,
  mapLimit,
  readRegistry,
  realSystem,
  type System
} from './system'
import { steamGenres, type SteamTag } from './genres'
import { indieShare, judgeIndie } from './indie'
import { steamModes, steamVr } from './modes'
import { parseVdf, vdfObject, vdfText } from './vdf'

const ART = 'https://shared.steamstatic.com/store_item_assets/'
const STATE_INSTALLED = 4
const STORE_TYPE_SOFTWARE = 6
const STORE_TYPE_MUSIC = 11
/** Games, demos and mods are played. Films, extra content, software, betas and tools are not games. */
const PLAYED_TYPES = [0, 1, 2]
const EXTRA_TYPES = [3, 4, 5, STORE_TYPE_SOFTWARE, 7, 8, 9, 10, 12, 13, 14]
export const TAG_LIST = 'https://api.steampowered.com/IStoreService/GetTagList/v1/?language=english'
const NOT_GAMES = new Set(['228980', '250820'])
const NOT_GAME_NAME =
  /^Proton (?:\d|Experimental|Hotfix|Next|EasyAntiCheat|BattlEye)|^Steam Linux Runtime|^Steamworks Common|\bSoundtrack$/i

export interface SteamManifest {
  appId: string
  name?: string
  installDir: string
  installed: boolean
  sizeBytes?: number
  lastPlayedAt?: string
  neverPlayed?: boolean
}

export interface SteamStoreItem {
  title?: string
  type?: number
  coverUrl?: string
  heroUrl?: string
  /** Smaller wide art, with the name of the game on it. */
  wideUrl?: string
  /** In the region that was asked for. Missing for a free game and one that is not for sale there. */
  price?: Omit<SteamPrice, 'market'>
  tags?: SteamTag[]
  modes?: PlayMode[]
  vr?: VrSupport
  /** Developers and publishers. */
  companies?: string[]
  description?: string
  /** See Game. */
  released?: string
}

export function parseSteamManifest(text: string): SteamManifest {
  const state = vdfObject(parseVdf(text).appstate)
  const appId = vdfText(state.appid)
  const installDir = vdfText(state.installdir)
  if (!appId || !/^\d+$/.test(appId) || !installDir) throw new Error('The Steam manifest has no app id or folder.')
  const name = vdfText(state.name)?.trim()
  const lastPlayed = vdfText(state.lastplayed)
  return {
    appId,
    name: name && name !== `appid_${appId}` ? name : undefined,
    installDir,
    installed: (Number(vdfText(state.stateflags)) & STATE_INSTALLED) !== 0,
    sizeBytes: Number(vdfText(state.sizeondisk)) || undefined,
    lastPlayedAt: steamTime(Number(lastPlayed)),
    neverPlayed: lastPlayed === '0' || undefined
  }
}

export function parseLibraryFolders(text: string): string[] {
  return Object.values(vdfObject(parseVdf(text).libraryfolders)).flatMap((entry) => {
    const path = typeof entry === 'string' ? entry : vdfText(entry?.path)
    // Old files mix folder paths with plain numbers at the same level.
    return path && /^(?:[a-z]:|\\\\)/i.test(path) ? [normalize(path)] : []
  })
}

/** Steam uses 0 for never, and small placeholder values for play that predates its records. */
function steamTime(seconds: unknown): string | undefined {
  const steamLaunch = Date.UTC(2003, 0) / 1000
  return typeof seconds === 'number' && seconds > steamLaunch && seconds < 1e11
    ? new Date(seconds * 1000).toISOString()
    : undefined
}

/** Correct for most games. Newer ones use hashed paths that only the store service knows. */
function defaultArt(appId: string): { coverUrl: string; heroUrl: string } {
  const base = `${ART}steam/apps/${appId}/`
  return { coverUrl: `${base}library_600x900.jpg`, heroUrl: `${base}library_hero.jpg` }
}

function isNotGame(appId: string, name: string | undefined, type?: number): boolean {
  return NOT_GAMES.has(appId) || type === STORE_TYPE_MUSIC || (name !== undefined && NOT_GAME_NAME.test(name))
}

/** Reads IStoreBrowseService/GetItems. Apps without a public store page are returned as empty items. */
export function mapSteamStoreItems(response: unknown): Map<string, SteamStoreItem> {
  const items = new Map<string, SteamStoreItem>()
  for (const raw of asArray(asObject(asObject(response).response).store_items)) {
    const item = asObject(raw)
    if (typeof item.id !== 'number') continue
    const assets = asObject(item.assets)
    const format = asText(assets.asset_url_format)
    const art = (file: unknown): string | undefined => {
      const name = asText(file)
      return format && name ? ART + format.replace('${FILENAME}', () => name) : undefined
    }
    items.set(
      String(item.id),
      item.success === 1
        ? {
            title: asText(item.name),
            type: asCount(item.type),
            coverUrl: art(assets.library_capsule_2x ?? assets.library_capsule),
            heroUrl: art(assets.library_hero),
            wideUrl: art(assets.main_capsule ?? assets.header),
            price: steamPrice(asObject(item.best_purchase_option)),
            tags: asArray(item.tags).flatMap((raw): SteamTag[] => {
              const { tagid, weight } = asObject(raw)
              return typeof tagid === 'number' ? [{ id: tagid, weight: asCount(weight) ?? 0 }] : []
            }),
            modes: steamModes(asArray(asObject(item.categories).supported_player_categoryids)),
            vr: steamVr([...asArray(asObject(item.categories).supported_player_categoryids), ...asArray(asObject(item.categories).feature_categoryids)]),
            companies: ['developers', 'publishers'].flatMap((role) =>
              asArray(asObject(item.basic_info)[role]).flatMap((company) => asText(asObject(company).name) ?? [])
            ),
            description: asText(asObject(item.basic_info).short_description),
            released: releasedOn(asObject(item.release))
          }
        : {}
    )
  }
  return items
}

function steamPrice(option: Record<string, unknown>): SteamStoreItem['price'] {
  const cents = Number(asText(option.final_price_in_cents))
  const text = asText(option.formatted_final_price)
  if (!Number.isSafeInteger(cents) || cents < 0 || !text || text.length > 24) return undefined
  const wasText = asText(option.formatted_original_price)
  const discount = asCount(option.discount_pct) ?? 0
  const end = asCount(asObject(asArray(option.active_discounts)[0]).discount_end_date)
  const isCut = discount > 0 && discount <= 100 && wasText !== undefined && wasText.length <= 24
  return { cents, text, discount: isCut ? Math.round(discount) : 0, ...(isCut && { wasText }), ...(isCut && end && end < 1e11 && { until: new Date(end * 1000).toISOString() }) }
}

/** The original day counts for a game that reached Steam years later. Before a game is out, its date is a guess. */
function releasedOn({ steam_release_date: here, original_release_date: first, is_coming_soon: soon }: Record<string, unknown>): string | undefined {
  const seconds = asCount(first) || asCount(here)
  return seconds && seconds < 1e11 && soon !== true ? new Date(seconds * 1000).toISOString().slice(0, 10) : undefined
}

/** Public names, types, tags, player modes, companies, release dates and art. Sends only app ids. Batches that fail are left out of the result. */
export async function fetchSteamStoreItems(
  appIds: string[],
  system: System = realSystem
): Promise<Map<string, SteamStoreItem>> {
  const batches = await mapLimit(chunk(appIds, 50), 4, async (batch) => {
    const input = {
      ids: batch.map((id) => ({ appid: Number(id) })),
      context: { language: 'english', country_code: 'US' },
      data_request: { include_assets: true, include_basic_info: true, include_release: true, include_tag_count: 20 }
    }
    const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`
    try {
      return [...mapSteamStoreItems(await fetchJson(system, url, { attempts: 2, timeoutMs: 8_000 }))]
    } catch {
      return []
    }
  })
  return new Map(batches.flat())
}

export const readTagNames = (answer: unknown): Map<number, string> =>
  new Map(
    asArray(asObject(asObject(answer).response).tags).flatMap((raw): [number, string][] => {
      const { tagid, name } = asObject(raw)
      return typeof tagid === 'number' && typeof name === 'string' ? [[tagid, name]] : []
    })
  )

/** Tag names by id, or an empty map when Steam did not answer. */
export async function fetchSteamTagNames(system: System): Promise<Map<number, string>> {
  try {
    return readTagNames(await fetchJson(system, TAG_LIST, { attempts: 2, timeoutMs: 8_000 }))
  } catch {
    return new Map()
  }
}

/** Maps IPlayerService/GetOwnedGames. Throws when Steam withheld the list, so an old library is kept. */
export function mapSteamOwnedGames(
  response: unknown,
  storeItems: ReadonlyMap<string, SteamStoreItem> = new Map(),
  tagNames: ReadonlyMap<number, string> = new Map()
): LibraryGame[] {
  const body = asObject(asObject(response).response)
  if (!Array.isArray(body.games)) {
    if (body.game_count === 0) return []
    throw new Error(
      'Steam returned no game list, usually because your game details are private. In Steam, open Edit Profile, then Privacy Settings, and set Game details to Public.'
    )
  }
  return body.games.flatMap((raw): LibraryGame[] => {
    const game = asObject(raw)
    if (!Number.isInteger(game.appid)) return []
    const appId = String(game.appid)
    const item = storeItems.get(appId)
    const title = asText(game.name) ?? item?.title
    if (isNotGame(appId, title, item?.type)) return []
    return [
      {
        id: `steam:${appId}`,
        store: 'steam',
        storeGameId: appId,
        title: title ?? `Steam app ${appId}`,
        access: 'owned',
        playtimeMinutes: asCount(game.playtime_forever),
        lastPlayedAt: steamTime(game.rtime_last_played),
        kind: kindOf(item?.type),
        ...detailsOf(item, tagNames),
        ...art(appId, item)
      }
    ]
  })
}

function kindOf(type: number | undefined): Game['kind'] {
  if (type === undefined) return undefined
  return PLAYED_TYPES.includes(type) ? 'game' : EXTRA_TYPES.includes(type) ? 'extra' : undefined
}

export function detailsOf(item: SteamStoreItem | undefined, tagNames: ReadonlyMap<number, string>): Pick<LibraryGame, 'genres' | 'modes' | 'vr' | 'indie' | 'released'> {
  // Players tag tools as games for fun.
  if (!item?.tags || item.type === STORE_TYPE_SOFTWARE) return {}
  return {
    genres: steamGenres(item.tags, tagNames),
    modes: item.modes,
    vr: item.vr,
    released: item.released,
    indie: judgeIndie({ share: indieShare(item.tags), companies: item.companies })
  }
}

function art(appId: string, item: SteamStoreItem | undefined): { coverUrl?: string; heroUrl?: string } {
  return item?.title ? { coverUrl: item.coverUrl, heroUrl: item.heroUrl } : defaultArt(appId)
}

export async function findSteamRoot(system: System = realSystem): Promise<string | undefined> {
  const path = await readRegistry(system.run, 'HKCU\\Software\\Valve\\Steam', 'SteamPath')
  return path && normalize(path)
}

export interface SteamOptions {
  system?: System
  /** The GetOwnedGames response, or null when there is no Steam key. */
  fetchOwnedGames?(): Promise<unknown>
  /** Skips the registry lookup. */
  steamPath?: string
}

export function createSteamProvider({ system = realSystem, steamPath, fetchOwnedGames }: SteamOptions = {}): Provider {
  const knownItems = new Map<string, SteamStoreItem>()
  let tagNames: ReadonlyMap<number, string> = new Map()

  const findRoot = async (): Promise<string | undefined> =>
    steamPath === undefined ? findSteamRoot(system) : normalize(steamPath)

  const learnItems = async (appIds: string[]): Promise<void> => {
    if (appIds.length === 0) return
    const unknown = appIds.filter((appId) => !knownItems.has(appId))
    const [items, names] = await Promise.all([
      fetchSteamStoreItems(unknown, system),
      tagNames.size > 0 ? tagNames : fetchSteamTagNames(system)
    ])
    for (const [appId, item] of items) knownItems.set(appId, item)
    tagNames = names
  }

  const findSteamApps = async (): Promise<string[]> => {
    const root = await findRoot()
    if (!root) return []
    let folders: string[] = []
    try {
      folders = parseLibraryFolders(await readFile(join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8'))
    } catch (error) {
      if (!isMissing(error)) throw new Error('The list of Steam library folders could not be read.')
    }
    const unique = new Map([root, ...folders].map((folder) => [folder.toLowerCase(), join(folder, 'steamapps')]))
    return existing([...unique.values()])
  }

  const readManifests = async (steamApps: string): Promise<(SteamManifest & { installPath: string })[]> => {
    const files = (await readdir(steamApps)).filter((file) => /^appmanifest_\d+\.acf$/i.test(file))
    const manifests = await Promise.all(
      files.map(async (file) => {
        try {
          const manifest = parseSteamManifest(await readFile(join(steamApps, file), 'utf8'))
          return [{ ...manifest, installPath: join(steamApps, 'common', manifest.installDir) }]
        } catch {
          // Steam may be rewriting this one file. The others are still good.
          return []
        }
      })
    )
    return manifests.flat()
  }

  const localName = (appId: string): Promise<string | undefined> =>
    readRegistry(system.run, `HKCU\\Software\\Valve\\Steam\\Apps\\${appId}`, 'Name').catch(() => undefined)

  return {
    store: 'steam',

    async isLauncherInstalled() {
      const root = await findRoot()
      return root !== undefined && exists(join(root, 'steam.exe'))
    },

    async scanInstalled() {
      const found = (await Promise.all((await findSteamApps()).map(readManifests))).flat()
      const manifests = [...new Map(found.filter((entry) => entry.installed).map((entry) => [entry.appId, entry])).values()]
        .filter((entry) => !isNotGame(entry.appId, entry.name))

      await learnItems(manifests.map((entry) => entry.appId))

      const games = await Promise.all(
        manifests.map(async (entry): Promise<InstalledGame[]> => {
          const item = knownItems.get(entry.appId)
          const title = entry.name ?? item?.title ?? (await localName(entry.appId)) ?? entry.installDir
          if (isNotGame(entry.appId, title, item?.type)) return []
          return [
            {
              id: `steam:${entry.appId}`,
              store: 'steam',
              storeGameId: entry.appId,
              title,
              installPath: entry.installPath,
              sizeBytes: entry.sizeBytes,
              lastPlayedAt: entry.lastPlayedAt,
              neverPlayed: entry.neverPlayed,
              kind: kindOf(item?.type),
              ...detailsOf(item, tagNames),
              ...art(entry.appId, item)
            }
          ]
        })
      )
      return games.flat()
    },

    async fetchLibrary() {
      const owned = (await fetchOwnedGames?.()) ?? null
      if (owned === null) return null
      await learnItems(mapSteamOwnedGames(owned).map((game) => game.storeGameId))
      return mapSteamOwnedGames(owned, knownItems, tagNames)
    },

    watchPaths: findSteamApps
  }
}
