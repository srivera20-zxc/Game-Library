import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { InstalledGame, LibraryGame, PlayMode, Provider, Settings } from '../../shared/types'
import {
  asArray,
  asObject,
  asText,
  chunk,
  existing,
  fetchJson,
  httpsUrl,
  mapLimit,
  realSystem,
  type System,
  NotNow,
  steamGameOpen
} from './system'
import { FolderSizes, type SizeCache } from './folder-size'
import { tidyGenres } from './genres'
import { judgeIndie } from './indie'
import { xboxModes } from './modes'

const PC_GAMES_LIST = 'fdd9e2a7-0fee-49f6-ad69-4354098401ff'
const DAY_MS = 24 * 60 * 60 * 1000
/** Above this share of missing products the result is treated as a failed sync. */
const MAX_MISSING_SHARE = 0.1
const REQUEST = { attempts: 3, timeoutMs: 15_000 }

type Locale = Pick<Settings, 'market' | 'language'>

export interface XboxProduct {
  productId: string
  title: string
  /** Microsoft's own word: Game, Durable (an add-on), Application and so on. */
  productType?: string
  packageFamilyName?: string
  description?: string
  coverUrl?: string
  heroUrl?: string
  genres?: string[]
  modes?: PlayMode[]
  /** Developer and publisher. */
  companies: string[]
  /** Products inside an edition or bundle, which has no package of its own. */
  bundled: { productId: string; isPrimary: boolean }[]
}

export function parseXboxProducts(response: unknown): XboxProduct[] {
  return asArray(asObject(response).Products).flatMap((raw): XboxProduct[] => {
    const product = asObject(raw)
    const productId = asText(product.ProductId)?.toUpperCase()
    const text = asObject(asArray(product.LocalizedProperties)[0])
    const title = asText(text.ProductTitle)
    if (!productId || !title) return []
    const properties = asObject(product.Properties)
    const images = asArray(text.Images).map(asObject)
    const image = (width: number, height: number, ...purposes: string[]): string | undefined => {
      for (const purpose of purposes) {
        const url = httpsUrl(images.find((entry) => entry.ImagePurpose === purpose)?.Uri)
        // Originals can be several megabytes. The image server scales them on request.
        if (url) return `${url}${url.includes('?') ? '&' : '?'}w=${width}&h=${height}`
      }
      return undefined
    }
    const bundled = new Map<string, boolean>()
    for (const sku of asArray(product.DisplaySkuAvailabilities)) {
      for (const entry of asArray(asObject(asObject(asObject(sku).Sku).Properties).BundledSkus).map(asObject)) {
        const id = asText(entry.BigId)?.toUpperCase()
        if (id) bundled.set(id, bundled.get(id) === true || entry.IsPrimary === true)
      }
    }
    return [
      {
        productId,
        title,
        productType: asText(product.ProductType),
        packageFamilyName: asText(properties.PackageFamilyName),
        description: asText(text.ShortDescription) ?? asText(text.ProductDescription),
        coverUrl: image(600, 900, 'Poster') ?? image(600, 600, 'BoxArt'),
        heroUrl: image(1920, 1080, 'SuperHeroArt', 'TitledHeroArt'),
        genres: tidyGenres([properties.Category, ...asArray(properties.Categories)].flatMap((name) => asText(name) ?? [])),
        modes: xboxModes(asArray(properties.Attributes).flatMap((entry) => asText(asObject(entry).Name) ?? [])),
        companies: [text.DeveloperName, text.PublisherName].flatMap((name) => asText(name) ?? []),
        bundled: [...bundled].map(([id, isPrimary]) => ({ productId: id, isPrimary }))
      }
    ]
  })
}

/**
 * Finds the installed package behind each edition, because Windows reports the base game and not the edition.
 * A package that several editions share is left out, since it cannot say which one is installed.
 */
export function resolveEditionPackages(editions: XboxProduct[], contents: XboxProduct[]): Map<string, string> {
  const byId = new Map(contents.map((product) => [product.productId, product]))
  const uses = new Map<string, number>()
  for (const { bundled } of editions) {
    for (const { productId } of bundled) uses.set(productId, (uses.get(productId) ?? 0) + 1)
  }
  const packages = new Map<string, string>()
  for (const edition of editions) {
    const games = edition.bundled.filter((entry) => byId.get(entry.productId)?.productType === 'Game')
    const unique = games.filter((entry) => uses.get(entry.productId) === 1)
    const primary = games.find((entry) => entry.isPrimary)
    const chosen = primary ? unique.find((entry) => entry === primary) : unique.length === 1 ? unique[0] : undefined
    const packageName = chosen && byId.get(chosen.productId)?.packageFamilyName
    if (packageName) packages.set(edition.productId, packageName)
  }
  return packages
}

export interface XboxPackage {
  name: string
  packageFamilyName: string
  installLocation: string
  version?: string
}

export interface XboxGameConfig {
  storeId?: string
  applicationId?: string
  /** undefined when the config points to a resource instead of naming the game. */
  title?: string
}

/** Reads MicrosoftGame.config. Returns undefined for add-on content, which has nothing to run. */
export function parseXboxGameConfig(xml: string): XboxGameConfig | undefined {
  const text = xml.replace(/<!--[\s\S]*?-->/g, '')
  if (!/<Game[\s>]/.test(text)) throw new Error('The game config is not valid.')
  const executables = [...text.matchAll(/<Executable\s([^>]*)>/g)].map((match) => match[1]!)
  if (executables.length === 0 || /<MainPackageDependency\s/.test(text)) return undefined
  const forPc = executables.find((attributes) => (attribute(attributes, 'TargetDeviceFamily') ?? 'PC') === 'PC')
  const storeId = /<StoreId>\s*([0-9a-z]{12})\s*<\/StoreId>/i.exec(text)?.[1]?.toUpperCase()
  const title = attribute(/<ShellVisuals\s([^>]*)>/.exec(text)?.[1] ?? '', 'DefaultDisplayName')
  return {
    storeId,
    applicationId: attribute(forPc ?? executables[0]!, 'Id'),
    title: title && !/^ms-resource:/i.test(title) ? title : undefined
  }
}

function attribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes)
  return asText(decodeXml(match?.[1] ?? match?.[2] ?? ''))
}

function decodeXml(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (whole, hex, decimal, name) => {
    if (name) return named[name.toLowerCase()]!
    const code = hex ? parseInt(hex, 16) : Number(decimal)
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

/** Reads a drive's .GamingRoot file, which names the folder where Xbox games go on that drive. */
export function parseGamingRoot(data: Uint8Array): string | undefined {
  const buffer = Buffer.from(data)
  if (buffer.toString('latin1', 0, 4) !== 'RGBX') return undefined
  return buffer.toString('utf16le', 8).split('\0')[0] || undefined
}

const LIST_PACKAGES = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false',
  '$found = @(Get-AppxPackage | Where-Object { $_.InstallLocation -and -not $_.IsFramework } | ForEach-Object {',
  '  @{ name = $_.Name; packageFamilyName = $_.PackageFamilyName; installLocation = $_.InstallLocation; version = [string]$_.Version } })',
  'ConvertTo-Json -Compress -InputObject $found'
].join('\n')

/** The last complete catalogue, and the region and language it is for. */
export interface XboxCatalogue {
  key: string
  /** Milliseconds since 1970. */
  at: number
  games: LibraryGame[]
}

/** The number rises when saved catalogues lack something new, so they are fetched again. */
const catalogueKey = ({ market, language }: Locale): string => `4|${market}|${language}`.toLowerCase()

export interface CatalogueCache {
  load(): Promise<XboxCatalogue | null>
  save(catalogue: XboxCatalogue): Promise<void>
}

export interface XboxOptions {
  system?: System
  /** Drive roots to search for .GamingRoot. */
  drives?: string[]
  now?(): number
  /** Keeps the catalogue across restarts. */
  cache?: CatalogueCache
  /** Keeps measured install sizes across restarts. */
  sizes?: SizeCache
  /** Called when sizes measured in the background are ready, so a rescan would show them. */
  onSizes?(): void
  /** A game started from this app is open, which holds up a scan like a Steam game does. */
  gameOpen?(): boolean
  /** Called when a game that held up a scan has closed. */
  onReady?(): void
}

const ASK_AGAIN_MS = 30_000

export function createXboxProvider(options: XboxOptions = {}): Provider {
  const { system = realSystem, now = Date.now, cache } = options
  const drives = options.drives ?? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `${letter}:\\`)
  /** undefined until the saved copy has been read. */
  let catalogue: XboxCatalogue | null | undefined
  /** Details for installed games, so a rescan does not ask again. */
  const installedDetails = new Map<string, XboxProduct>()
  const folderSizes = new FolderSizes({ cache: options.sizes, onChange: options.onSizes, now })
  let locale: Locale = { market: 'US', language: 'en-us' }

  let waiting = false
  const mustWait = async (): Promise<boolean> => options.gameOpen?.() || steamGameOpen(system.run)
  /** Steam asks players to close PowerShell while a game with Valve Anti-Cheat runs, so the list has to wait. */
  const waitForGame = async (): Promise<void> => {
    if (!(await mustWait())) return
    if (!waiting) {
      waiting = true
      void (async () => {
        do await system.sleep(ASK_AGAIN_MS)
        while (await mustWait())
        waiting = false
        options.onReady?.()
      })()
    }
    throw new NotNow('A game is open.')
  }

  const listPackages = async (): Promise<XboxPackage[]> => {
    await waitForGame()
    let output: string
    try {
      output = await system.run('WindowsPowerShell\\v1.0\\powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        LIST_PACKAGES
      ])
      const packages = asArray(JSON.parse(output.replace(/^\uFEFF/, ''))).flatMap((raw): XboxPackage[] => {
        const entry = asObject(raw)
        const name = asText(entry.name)
        const packageFamilyName = asText(entry.packageFamilyName)
        const installLocation = asText(entry.installLocation)
        return name && packageFamilyName && installLocation ? [{ name, packageFamilyName, installLocation, version: asText(entry.version) }] : []
      })
      // Windows itself ships packages, so an empty list means the question failed.
      if (packages.length > 0) return packages
    } catch {
      // Reported below, without the script or paths that the original error contains.
    }
    throw new Error('Windows did not return its list of installed apps.')
  }

  /** Failed batches are left out of `products` and counted in `failed`. */
  const fetchProducts = async (ids: string[], at: Locale): Promise<{ products: XboxProduct[]; failed: number }> => {
    let failed = 0
    const batches = await mapLimit(chunk(ids, 20), 4, async (batch) => {
      const query = new URLSearchParams({ bigIds: batch.join(','), market: at.market, languages: at.language })
      try {
        const url = `https://displaycatalog.mp.microsoft.com/v7.0/products?${query}`
        return parseXboxProducts(await fetchJson(system, url, REQUEST))
      } catch {
        failed++
        return []
      }
    })
    return { products: batches.flat(), failed }
  }

  const fetchCatalogue = async (at: Locale): Promise<{ games: LibraryGame[]; complete: boolean }> => {
    const query = new URLSearchParams({ id: PC_GAMES_LIST, language: at.language, market: at.market })
    const list = await fetchJson(system, `https://catalog.gamepass.com/sigls/v2?${query}`, REQUEST)
    const ids = [...new Set(asArray(list).flatMap((entry) => asText(asObject(entry).id)?.toUpperCase() ?? []))]
    if (ids.length === 0) throw new Error('The Game Pass catalogue came back empty.')

    const { products, failed } = await fetchProducts(ids, at)
    const byId = new Map(products.map((product) => [product.productId, product]))
    const found = ids.flatMap((id) => byId.get(id) ?? [])
    if (ids.length - found.length > ids.length * MAX_MISSING_SHARE) {
      throw new Error(`Details were missing for ${ids.length - found.length} of ${ids.length} Game Pass games.`)
    }

    const editions = found.filter((product) => !product.packageFamilyName && product.bundled.length > 0)
    const contentIds = [...new Set(editions.flatMap((product) => product.bundled.map((entry) => entry.productId)))]
    const contents = await fetchProducts(contentIds, at)
    const editionPackages = resolveEditionPackages(editions, contents.products)

    const games = found.map((product): LibraryGame => {
      const packageFamilyName = product.packageFamilyName ?? editionPackages.get(product.productId)
      return {
        id: `xbox:${product.productId}`,
        store: 'xbox',
        storeGameId: product.productId,
        title: product.title,
        access: 'gamepass',
        coverUrl: product.coverUrl,
        heroUrl: product.heroUrl,
        description: product.description,
        genres: product.genres,
        modes: product.modes,
        indie: judgeIndie({ companies: product.companies }),
        companies: product.companies,
        launch: packageFamilyName ? { packageFamilyName } : undefined
      }
    })
    return { games, complete: failed === 0 && contents.failed === 0 }
  }

  const findGameFolders = async (): Promise<string[]> => {
    const folders = await Promise.all(
      drives.map(async (drive) => {
        const named = await readFile(join(drive, '.GamingRoot')).then(parseGamingRoot, () => undefined)
        return [join(drive, 'XboxGames'), ...(named ? [join(drive, named)] : [])]
      })
    )
    const unique = new Map(folders.flat().map((folder) => [folder.toLowerCase(), folder]))
    return existing([...unique.values()])
  }

  return {
    store: 'xbox',

    async isLauncherInstalled() {
      return (await listPackages()).some((entry) => entry.name === 'Microsoft.GamingApp')
    },

    async scanInstalled() {
      const packages = await listPackages()
      const found = (
        await Promise.all(
          packages.map(async (entry) => {
            try {
              const config = parseXboxGameConfig(await readFile(join(entry.installLocation, 'MicrosoftGame.config'), 'utf8'))
              return config ? [{ ...entry, config }] : []
            } catch {
              // Most packages are not games and have no such file.
              return []
            }
          })
        )
      ).flat()

      const unknown = found.flatMap(({ config }) =>
        config.storeId && !installedDetails.has(config.storeId) ? [config.storeId] : []
      )
      for (const product of (await fetchProducts(unknown, locale)).products) {
        installedDetails.set(product.productId, product)
      }

      const games = await Promise.all(
        found.map(async ({ config, ...entry }): Promise<InstalledGame[]> => {
          const details = config.storeId ? installedDetails.get(config.storeId) : undefined
          if (details?.productType === 'Durable') return []
          const storeGameId = config.storeId ?? entry.packageFamilyName
          // Windows reports a protected link. The real folder can be opened by the user.
          const installPath = await realpath(entry.installLocation).catch(() => entry.installLocation)
          return [
            {
              id: `xbox:${storeGameId}`,
              store: 'xbox',
              storeGameId,
              title: details?.title ?? config.title ?? entry.name.replace(/^[^.]*\./, ''),
              installPath,
              sizeBytes: await folderSizes.get(installPath, entry.version ?? ''),
              coverUrl: details?.coverUrl,
              heroUrl: details?.heroUrl,
              genres: details?.genres,
              modes: details?.modes,
              indie: details && judgeIndie({ companies: details.companies }),
              launch: { packageFamilyName: entry.packageFamilyName, applicationId: config.applicationId }
            }
          ]
        })
      )
      return games.flat()
    },

    async fetchLibrary(settings) {
      const at: Locale = { market: settings.market, language: settings.language }
      const key = catalogueKey(at)
      if (key !== catalogueKey(locale)) installedDetails.clear()
      locale = at
      if (catalogue === undefined) catalogue = (await cache?.load()) ?? null
      const age = catalogue?.key === key ? now() - catalogue.at : NaN
      // A negative age means the clock was set back.
      if (catalogue && age >= 0 && age < DAY_MS) return catalogue.games
      const { games, complete } = await fetchCatalogue(at)
      // A result with gaps is worth showing but not worth keeping for a day.
      if (complete) {
        catalogue = { key, at: now(), games }
        // Failing to save only means downloading again after a restart.
        await cache?.save(catalogue).catch(() => undefined)
      }
      return games
    },

    watchPaths: findGameFolders
  }
}
