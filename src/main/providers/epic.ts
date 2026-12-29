import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, join, win32 } from 'node:path'
import type { InstalledGame, LibraryGame, Provider } from '../../shared/types'
import {
  asArray,
  asCount,
  asObject,
  asText,
  exists,
  existing,
  httpsUrl,
  isMissing,
  readRegistry,
  realSystem,
  type Json,
  type System
} from './system'
import { tidyGenres } from './genres'
import { judgeIndie } from './indie'
import { epicModes } from './modes'

const LIBRARY_CACHE = 'library-cache.json'
const ADD_ON = /^(?:addons|digitalextras|dlc)(?:\/|$)/i
const UNREAL = /^(?:engines|assets|plugins|projects)(?:\/|$)/i

/** One product from Epic's public catalogue, as its services and launcher cache return it. */
export interface EpicCatalogItem {
  title?: string
  description?: string
  /** Often the publisher instead. */
  developer?: string
  categories: string[]
  isAddOn: boolean
  coverUrl?: string
  heroUrl?: string
}

export function parseEpicCatalogItem(value: unknown): EpicCatalogItem {
  const item = asObject(value)
  const images = asArray(item.keyImages).map(asObject)
  const image = (...types: string[]): string | undefined => {
    for (const type of types) {
      const url = httpsUrl(images.find((entry) => entry.type === type)?.url)
      if (url) return url
    }
    return undefined
  }
  return {
    title: asText(item.title),
    description: asText(item.description),
    developer: asText(item.developer),
    categories: asArray(item.categories).flatMap((category) => asText(asObject(category).path) ?? []),
    isAddOn: Object.keys(asObject(item.mainGameItem)).length > 0,
    coverUrl: image('DieselGameBoxTall', 'OfferImageTall', 'DieselStoreFrontTall'),
    heroUrl: image('DieselGameBox', 'DieselGameBoxWide', 'OfferImageWide', 'DieselStoreFrontWide')
  }
}

function isGame(namespace: string | undefined, categories: string[]): boolean {
  return namespace !== 'ue' && !categories.some((path) => ADD_ON.test(path) || UNREAL.test(path))
}

/** An installation from either launcher generation, before titles and art are added. */
interface Installation {
  appName: string
  namespace?: string
  catalogItemId?: string
  title?: string
  installPath: string
  sizeBytes?: number
}

/** Reads one *.item file. Returns undefined for anything that is not a complete game. */
export function parseEpicManifest(text: string): Installation | undefined {
  const item = asObject(JSON.parse(text))
  const appName = asText(item.AppName)
  const installPath = asText(item.InstallLocation)
  if (!appName || !installPath) throw new Error('The Epic manifest has no app name or folder.')
  const namespace = asText(item.CatalogNamespace)
  const mainGame = asText(item.MainGameAppName)
  const categories = asArray(item.AppCategories).flatMap((category) => asText(category) ?? [])
  if (item.bIsIncompleteInstall === true) return undefined
  if (mainGame && mainGame !== appName) return undefined
  if (!isGame(namespace, categories)) return undefined
  return {
    appName,
    namespace,
    catalogItemId: asText(item.CatalogItemId),
    title: asText(item.DisplayName),
    installPath,
    sizeBytes: asCount(item.InstallSize) || undefined
  }
}

/** Reads installations.jsonl, the newer launcher's append-only log. The last line for each id wins. */
export function parseEpicInstallations(text: string): Installation[] {
  const latest = new Map<string, Json>()
  let readable = 0
  for (const line of text.split('\n')) {
    try {
      const record = asObject(JSON.parse(line))
      readable++
      const id = asText(record.installationId)
      if (id) latest.set(id, record)
    } catch {
      // Blank, or still being written.
    }
  }
  if (readable === 0) throw new Error("Epic's list of installed games could not be read.")
  return [...latest.values()].flatMap((record): Installation[] => {
    const appName = asText(record.artifactId)
    const installPath = asText(record.dir)
    const namespace = asText(record.namespace)
    // A first download has no version yet, and an installation being removed has no pending version.
    const updating = asText(record.version) !== undefined && asText(record.pendingVersion) !== undefined
    if (record.deleted === true || !(record.complete === true || updating)) return []
    if (!appName || !installPath || asText(record.parentInstallationId) || namespace === 'ue') return []
    return [{ appName, namespace, catalogItemId: asText(record.itemId), installPath }]
  })
}

/** Where Windows keeps the folder of a game that Epic sells and another launcher installs, such as the EA app. Undefined for any other game. */
export function parseManaged(catalogItem: unknown): { key: string; value: string } | undefined {
  const attributes = asObject(asObject(catalogItem).customAttributes)
  const read = (name: string): string | undefined => asText(asObject(attributes[name]).value)
  if (!read('ThirdPartyManagedApp')) return undefined
  const whole = read('RegistryLocation') ?? ''
  const key = read('RegistryPath') ?? win32.dirname(whole)
  const value = read('RegistryKey') ?? win32.basename(whole)
  return /^SOFTWARE\\[^"%/\r\n]{1,200}$/i.test(key) && /^[^"%/\\\r\n]{1,80}$/.test(value) ? { key: `HKLM\\${key}`, value } : undefined
}

/** Reads the launcher's playtime list, in minutes by app name. */
export function parseEpicPlaytime(items: unknown): Map<string, number> {
  return new Map(
    asArray(items).flatMap((raw): [string, number][] => {
      const { artifactId, totalTime } = asObject(raw)
      const appName = asText(artifactId)
      const seconds = asCount(totalTime)
      return appName && seconds !== undefined ? [[appName, Math.round(seconds / 60)]] : []
    })
  )
}

/** What the newer launcher keeps about the account that is signed in to it. */
interface EpicAccountCache {
  /** Minutes by app name. */
  playtime: ReadonlyMap<string, number>
  /** Times by `namespace:catalogItemId:appName`. */
  lastPlayed: Json
}

/** Epic shows this for some games of other companies too, so it cannot tell games apart. */
const PLACEHOLDER_DEVELOPER = 'Epic Dev Test Account'

/**
 * Maps the launcher's list of owned games, plus catalogue entries by catalogItemId.
 * Items without an entry are kept, because an odd title is better than a missing game.
 */
export function mapEpicLibrary(items: unknown[], catalog: Json, { playtime, lastPlayed }: EpicAccountCache): LibraryGame[] {
  const games = new Map<string, LibraryGame>()
  let readable = 0
  for (const raw of items) {
    const item = asObject(raw)
    const id = asObject(item.appId)
    const appName = asText(id.appName)
    const namespace = asText(id.namespaceId)
    const catalogItemId = asText(id.itemId)
    if (!appName || !catalogItemId) continue
    readable++
    if (item.owned === false) continue
    const details = parseEpicCatalogItem(asObject(catalog[catalogItemId]).item)
    if (details.isAddOn || !isGame(namespace, details.categories)) continue
    const tags = asArray(item.tags).map(asObject)
    const named = (group: string): string[] => tags.flatMap((tag) => (tag.groupName === group ? (asText(tag.name) ?? []) : []))
    const genres = named('genre')
    games.set(appName, {
      id: `epic:${appName}`,
      store: 'epic',
      storeGameId: appName,
      title: details.title ?? asText(item.title) ?? appName,
      access: 'owned',
      playtimeMinutes: playtime.get(appName),
      lastPlayedAt: isoTime(lastPlayed[`${namespace}:${catalogItemId}:${appName}`]),
      coverUrl: details.coverUrl,
      heroUrl: details.heroUrl,
      description: details.description,
      genres: tidyGenres(genres),
      modes: epicModes(named('feature')),
      // Epic leaves the tag off many indie games, so its absence says nothing.
      indie: judgeIndie({ companies: details.developer ? [details.developer] : [], declared: genres.includes('Indie') }),
      companies: details.developer && details.developer !== PLACEHOLDER_DEVELOPER ? [details.developer] : undefined,
      launch: { epicNamespace: namespace, epicCatalogItemId: catalogItemId }
    })
  }
  if (items.length > 0 && readable === 0) throw new Error("The Epic launcher's list of owned games has a new format.")
  return [...games.values()]
}

export interface EpicOptions {
  system?: System
  /** Folder of *.item files written by launcher versions up to 20. */
  manifestsPath?: string
  /** Where the EA app keeps a folder for each game that it installed. */
  eaRecords?: string
  /** Data folder of the newer launcher. Skips the registry lookup. */
  dataPath?: string
  /** Launcher programs to look for besides the registered ones. */
  launcherPaths?: string[]
}

export function createEpicProvider(options: EpicOptions = {}): Provider {
  const { system = realSystem } = options
  const programData = process.env.ProgramData ?? 'C:\\ProgramData'
  const localAppData = process.env.LOCALAPPDATA ?? ''
  const programFiles = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const eaRecords = options.eaRecords ?? join(programData, 'EA Desktop', 'InstallData')
  const manifestsPath = options.manifestsPath ?? join(programData, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')
  const launcherPaths = options.launcherPaths ?? [
    join(localAppData, 'Epic Games', 'Launcher', 'EpicGamesLauncher.exe'),
    join(programFiles, 'Epic Games', 'Launcher', 'Portal', 'Binaries', 'Win64', 'EpicGamesLauncher.exe')
  ]

  const findDataPath = async (): Promise<string> =>
    options.dataPath ??
    (await readRegistry(system.run, 'HKCU\\Software\\Epic Games\\EpicGamesLauncher', 'AppDataPath')) ??
    join(localAppData, 'com.epicgames.eglv2')

  const readManifests = async (): Promise<Installation[]> => {
    let files: string[]
    try {
      files = (await readdir(manifestsPath)).filter((file) => /\.item$/i.test(file))
    } catch (error) {
      if (isMissing(error)) return []
      throw new Error("Epic's list of installed games could not be read.")
    }
    const manifests = await Promise.all(
      files.map(async (file) => {
        try {
          return parseEpicManifest(await readFile(join(manifestsPath, file), 'utf8')) ?? []
        } catch {
          // One broken manifest must not hide the others.
          return []
        }
      })
    )
    return manifests.flat()
  }

  const readInstallations = async (dataPath: string): Promise<Installation[] | undefined> => {
    let text: string
    try {
      text = await readFile(join(dataPath, 'installations.jsonl'), 'utf8')
    } catch (error) {
      if (isMissing(error)) return undefined
      throw new Error("Epic's list of installed games could not be read.")
    }
    return parseEpicInstallations(text)
  }

  const readJson = async (path: string): Promise<Json> => asObject(JSON.parse(await readFile(path, 'utf8')))
  const optionalJson = (path: string): Promise<Json> => readJson(path).catch(() => ({}))

  const readAccount = async (dataPath: string, account: string | undefined): Promise<EpicAccountCache> => {
    if (!account) return { playtime: new Map(), lastPlayed: {} }
    const [playtime, played] = await Promise.all([
      optionalJson(join(account, 'playtime-cache.json')),
      optionalJson(join(dataPath, 'last-played.json'))
    ])
    return { playtime: parseEpicPlaytime(playtime.items), lastPlayed: asObject(played[basename(account)]) }
  }

  /** Epic does not list these as installed, but only it can start them without another sign-in. */
  const readManaged = async (account: string | undefined, catalog: Json): Promise<Installation[]> => {
    if (!account) return []
    const { items } = await optionalJson(join(account, LIBRARY_CACHE))
    const found = await Promise.all(
      asArray(items).map(async (raw): Promise<Installation[]> => {
        const { appId, owned } = asObject(raw)
        const { appName, namespaceId, itemId } = asObject(appId)
        const name = asText(appName)
        const catalogItemId = asText(itemId)
        const place = name && catalogItemId && owned !== false ? parseManaged(asObject(catalog[catalogItemId]).item) : undefined
        if (!place) return []
        const folder = await readRegistry(system.run, place.key, place.value).catch(() => undefined)
        const installPath = folder && win32.normalize(folder).replace(/\\+$/, '')
        if (!installPath || !win32.isAbsolute(installPath) || !(await exists(installPath))) return []
        return [{ appName: name!, namespace: asText(namespaceId), catalogItemId, installPath }]
      })
    )
    return found.flat()
  }

  return {
    store: 'epic',

    async isLauncherInstalled() {
      const command = await readRegistry(system.run, 'HKCR\\com.epicgames.launcher\\shell\\open\\command')
      const registered = command && /^"([^"]+\.exe)"|^(\S+\.exe)/i.exec(command)
      const paths = registered ? [registered[1] ?? registered[2]!, ...launcherPaths] : launcherPaths
      return (await existing(paths)).length > 0
    },

    async scanInstalled() {
      const dataPath = await findDataPath()
      // The newer launcher takes over the old manifests, so its own list replaces them.
      const own = (await readInstallations(dataPath)) ?? (await readManifests())
      const account = await findAccount(dataPath)
      const [catalogCache, sizeCache, { playtime, lastPlayed }] = await Promise.all([
        optionalJson(join(dataPath, 'cache', 'prod', 'catalog-cache.json')),
        optionalJson(join(dataPath, 'cache', 'disk-size-cache.json')),
        readAccount(dataPath, account)
      ])
      const catalog = asObject(catalogCache.items)
      const managed = await readManaged(account, catalog)
      const installations = [...own, ...managed.filter(({ appName }) => !own.some((other) => other.appName === appName))]
      const sizes = new Map(
        asArray(sizeCache.entries).map((raw) => {
          const entry = asObject(raw)
          return [asObject(entry.app_id).appName, asCount(entry.bytes)]
        })
      )

      return installations.flatMap((entry): InstalledGame[] => {
        const raw = entry.catalogItemId ? asObject(catalog[entry.catalogItemId]).item : undefined
        const details = parseEpicCatalogItem(raw)
        if (details.isAddOn || !isGame(entry.namespace, details.categories)) return []
        return [
          {
            id: `epic:${entry.appName}`,
            store: 'epic',
            storeGameId: entry.appName,
            title: details.title ?? entry.title ?? basename(entry.installPath),
            installPath: entry.installPath,
            sizeBytes: sizes.get(entry.appName) || entry.sizeBytes,
            playtimeMinutes: playtime.get(entry.appName),
            lastPlayedAt: isoTime(lastPlayed[`${entry.namespace}:${entry.catalogItemId}:${entry.appName}`]),
            coverUrl: details.coverUrl,
            heroUrl: details.heroUrl,
            launch: { epicNamespace: entry.namespace, epicCatalogItemId: entry.catalogItemId }
          }
        ]
      })
    },

    /**
     * Reads only what the newer launcher already keeps on this PC, and contacts nobody.
     * Its sign-in is in a separate folder, which is never opened.
     */
    async fetchLibrary() {
      const dataPath = await findDataPath()
      const account = await findAccount(dataPath)
      if (!account) return null
      let items: unknown[]
      let catalog: Json
      try {
        const [library, details] = await Promise.all([
          readJson(join(account, LIBRARY_CACHE)),
          readJson(join(dataPath, 'cache', 'prod', 'catalog-cache.json'))
        ])
        if (!Array.isArray(library.items)) throw new Error('No list.')
        items = library.items
        // Without these details, add-ons could not be told apart from games.
        catalog = asObject(details.items)
        if (Object.keys(catalog).length === 0) throw new Error('No details.')
      } catch {
        throw new Error("The Epic launcher's list of owned games could not be read.")
      }
      // An empty list is also what a launcher has before it first loads the library.
      return items.length === 0 ? null : mapEpicLibrary(items, catalog, await readAccount(dataPath, account))
    },

    /** The launcher keeps this list for itself. It lacks some newer games. */
    async pageName(namespace) {
      const { mapping } = await optionalJson(join(await findDataPath(), 'cache', 'prod', 'product-mapping-cache.json'))
      const pages = asObject(mapping)
      return Object.hasOwn(pages, namespace) ? asText(pages[namespace]) : undefined
    },

    async watchPaths() {
      const dataPath = await findDataPath()
      const prod = join(dataPath, 'cache', 'prod')
      const account = await findAccount(dataPath)
      return existing([
        manifestsPath,
        join(dataPath, 'installations.jsonl'),
        join(prod, 'catalog-cache.json'),
        // Shows when another account signs in.
        join(prod, 'account'),
        // The EA app notes each game that it installs here.
        eaRecords,
        ...(account ? [join(account, LIBRARY_CACHE), join(account, 'playtime-cache.json')] : [])
      ])
    }
  }
}

/**
 * The folder of the account that the launcher used last, or undefined when it has no list of owned games.
 * Each account that has used this PC has its own folder, and the launcher updates only the one signed in.
 */
async function findAccount(dataPath: string): Promise<string | undefined> {
  const accounts = join(dataPath, 'cache', 'prod', 'account')
  const folders = await readdir(accounts).catch(() => [])
  const dated = await Promise.all(
    folders.map(async (name) => {
      const path = join(accounts, name)
      const at = await stat(join(path, LIBRARY_CACHE)).then((info) => info.mtimeMs, () => undefined)
      return at === undefined ? [] : [{ path, at }]
    })
  )
  return dated.flat().sort((a, b) => b.at - a.at)[0]?.path
}

function isoTime(value: unknown): string | undefined {
  const time = Date.parse(asText(value) ?? '')
  return Number.isNaN(time) ? undefined : new Date(time).toISOString()
}
