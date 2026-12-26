import { realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openStore } from '../store'
import { NotNow, type System } from './system'
import { fakeSystem, makeFiles } from './testing'
import { createXboxProvider } from './xbox'

const SETTINGS = { market: 'US', language: 'en-us' }
const productId = (n: number): string => `9TEST${String(n).padStart(7, '0')}`

const product = (id: string, title: string, extra: { type?: string; pfn?: string; bundled?: object[]; images?: object[]; category?: string; categories?: string[]; attributes?: string[]; publisher?: string } = {}) => ({
  ProductId: id,
  ProductType: extra.type ?? 'Game',
  LocalizedProperties: [{ ProductTitle: title, ShortDescription: `About ${title}`, DeveloperName: '', PublisherName: extra.publisher, Images: extra.images ?? [] }],
  Properties: { PackageFamilyName: extra.pfn ?? '', Category: extra.category, Categories: extra.categories ?? null, Attributes: extra.attributes?.map((Name) => ({ Name })) ?? null },
  DisplaySkuAvailabilities: [{ Sku: { Properties: { BundledSkus: extra.bundled ?? null } } }]
})

type Product = ReturnType<typeof product>

interface FakeStore {
  fetch: System['fetch']
  urls: string[]
  mostInFlight(): number
}

/** `fail` decides per details request whether the store answers with a server error. */
function fakeStore(listed: string[], products: Product[], fail: (ids: string[]) => boolean = () => false): FakeStore {
  const urls: string[] = []
  let inFlight = 0
  let most = 0
  return {
    urls,
    mostInFlight: () => most,
    fetch: async (url) => {
      urls.push(url)
      if (url.startsWith('https://catalog.gamepass.com/')) {
        return Response.json([{ siglId: 'list', title: 'All PC Games' }, ...listed.map((id) => ({ id }))])
      }
      most = Math.max(most, ++inFlight)
      await new Promise((resolve) => setTimeout(resolve, 1))
      inFlight--
      const ids = new URL(url).searchParams.get('bigIds')!.split(',')
      if (fail(ids)) return new Response('', { status: 503 })
      return Response.json({ Products: products.filter((entry) => ids.includes(entry.ProductId)) })
    }
  }
}

const numbered = (count: number): Product[] =>
  Array.from({ length: count }, (_, n) => product(productId(n), `Game ${n}`, { pfn: `Test.Game${n}_x` }))
const idsOf = (products: Product[]): string[] => products.map((entry) => entry.ProductId)

test('returns the whole catalogue in small batches with few requests at a time', async () => {
  const products = numbered(130)
  const store = fakeStore(idsOf(products), products)
  const games = await createXboxProvider({ system: fakeSystem({ fetch: store.fetch }) }).fetchLibrary(SETTINGS)
  expect(games).toHaveLength(130)
  expect(games?.[0]).toEqual({
    id: 'xbox:9TEST0000000',
    store: 'xbox',
    storeGameId: '9TEST0000000',
    title: 'Game 0',
    access: 'gamepass',
    description: 'About Game 0',
    companies: [],
    launch: { packageFamilyName: 'Test.Game0_x' }
  })
  expect(store.urls).toHaveLength(1 + 7)
  expect(store.mostInFlight()).toBe(4)
})

test('uses https art only and asks for a sensible size', async () => {
  const images = [
    { ImagePurpose: 'Poster', Uri: 'http://img.example/insecure' },
    { ImagePurpose: 'BoxArt', Uri: '//img.example/box' },
    { ImagePurpose: 'SuperHeroArt', Uri: 'https://img.example/hero?a=1' }
  ]
  const products = [product(productId(1), 'Game', { images })]
  const store = fakeStore(idsOf(products), products)
  const games = await createXboxProvider({ system: fakeSystem({ fetch: store.fetch }) }).fetchLibrary(SETTINGS)
  expect(games?.[0]).toMatchObject({
    coverUrl: 'https://img.example/box?w=600&h=600',
    heroUrl: 'https://img.example/hero?a=1&w=1920&h=1080'
  })
})

test('gives genres to catalogue and installed games', async () => {
  const products = [
    product(productId(1), 'One', { category: 'Role playing', categories: ['Action & adventure', 'Role playing', 'Other'] }),
    product(productId(2), 'Two')
  ]
  const { xbox } = await xboxWith({ 'Test.One': config(storeId(1) + executable) }, fakeStore(idsOf(products), products).fetch)
  expect((await xbox.fetchLibrary(SETTINGS))?.map((game) => game.genres)).toEqual([['Role-playing', 'Action-Adventure', 'Action', 'Adventure'], undefined])
  expect((await xbox.scanInstalled())[0]?.genres).toEqual(['Role-playing', 'Action-Adventure', 'Action', 'Adventure'])
})

test('gives player modes, companies, and not indie for a large publisher', async () => {
  const products = [
    product(productId(1), 'Big', { attributes: ['SinglePlayer', 'XblOnlineCoop', 'Capability4k'], publisher: 'Xbox Game Studios' }),
    product(productId(2), 'Small', { attributes: ['XblAchievements'], publisher: 'Someone' })
  ]
  const games = await createXboxProvider({ system: fakeSystem({ fetch: fakeStore(idsOf(products), products).fetch }), drives: [] }).fetchLibrary(SETTINGS)
  expect(games?.map(({ modes, indie, companies }) => [modes, indie, companies])).toEqual([
    [['single', 'multiplayer', 'coop'], false, ['Xbox Game Studios']],
    [undefined, undefined, ['Someone']]
  ])
})

test('shows install sizes on the scan after they were measured', async () => {
  let ready!: () => void
  const measured = new Promise<void>((resolve) => (ready = resolve))
  const { xbox, root } = await xboxWith({ 'Test.Game': config(executable) }, undefined, ready)
  expect((await xbox.scanInstalled())[0]?.sizeBytes).toBeUndefined()
  await measured
  expect((await xbox.scanInstalled())[0]?.sizeBytes).toBe((await stat(join(root, 'Test.Game', 'MicrosoftGame.config'))).size)
})

test('retries a failed batch', async () => {
  const products = numbered(30)
  let failures = 2
  const store = fakeStore(idsOf(products), products, () => failures-- > 0)
  const games = await createXboxProvider({ system: fakeSystem({ fetch: store.fetch }) }).fetchLibrary(SETTINGS)
  expect(games).toHaveLength(30)
})

test('accepts a few missing games but does not remember the gap', async () => {
  const products = numbered(400)
  let broken = true
  const store = fakeStore(idsOf(products), products, (ids) => broken && ids.includes(productId(0)))
  const xbox = createXboxProvider({ system: fakeSystem({ fetch: store.fetch }) })
  expect(await xbox.fetchLibrary(SETTINGS)).toHaveLength(380)
  broken = false
  expect(await xbox.fetchLibrary(SETTINGS)).toHaveLength(400)
})

test('fails when a large share of the catalogue is missing, or all of it', async () => {
  const products = numbered(100)
  const partial = fakeStore(idsOf(products), products, (ids) => ids.includes(productId(0)))
  await expect(createXboxProvider({ system: fakeSystem({ fetch: partial.fetch }) }).fetchLibrary(SETTINGS)).rejects.toThrow('20 of 100')
  const empty = fakeStore([], [])
  await expect(createXboxProvider({ system: fakeSystem({ fetch: empty.fetch }) }).fetchLibrary(SETTINGS)).rejects.toThrow('empty')
  await expect(createXboxProvider({ system: fakeSystem() }).fetchLibrary(SETTINGS)).rejects.toThrow()
})

test('keeps the catalogue for a day, per market', async () => {
  const products = numbered(1)
  const store = fakeStore(idsOf(products), products)
  let time = 0
  const xbox = createXboxProvider({ system: fakeSystem({ fetch: store.fetch }), now: () => time })
  const requestsAfter = async (market: string): Promise<number> => {
    await xbox.fetchLibrary({ market, language: 'en-us' })
    return store.urls.length
  }
  expect(await requestsAfter('US')).toBe(2)
  time = 23 * 3_600_000
  expect(await requestsAfter('US')).toBe(2)
  time = 25 * 3_600_000
  expect(await requestsAfter('US')).toBe(4)
  expect(await requestsAfter('SE')).toBe(6)
})

test('gives an edition the package of its base game, unless several editions share it', async () => {
  const [solo, sharedA, sharedB, withLauncher, plain] = [1, 2, 3, 4, 5].map(productId) as [string, string, string, string, string]
  const listed = [
    product(solo, 'Solo Standard Edition', { bundled: [{ BigId: productId(11), IsPrimary: true }, { BigId: productId(12) }] }),
    product(sharedA, 'Shared Standard', { bundled: [{ BigId: productId(13), IsPrimary: true }] }),
    product(sharedB, 'Shared Deluxe', { bundled: [{ BigId: productId(13), IsPrimary: true }] }),
    product(withLauncher, 'Blocks + Launcher', { bundled: [{ BigId: productId(14) }, { BigId: productId(15) }] }),
    product(plain, 'Other + Launcher', { bundled: [{ BigId: productId(14) }] })
  ]
  const contents = [
    product(productId(11), 'Solo', { pfn: 'Test.Solo_x' }),
    product(productId(12), 'Solo Pack', { pfn: 'Test.SoloPack_x', type: 'Durable' }),
    product(productId(13), 'Shared', { pfn: 'Test.Shared_x' }),
    product(productId(14), 'Launcher', { pfn: 'Test.Launcher_x' }),
    product(productId(15), 'Blocks', { pfn: 'Test.Blocks_x' })
  ]
  const store = fakeStore(idsOf(listed), [...listed, ...contents])
  const games = await createXboxProvider({ system: fakeSystem({ fetch: store.fetch }) }).fetchLibrary(SETTINGS)
  expect(games?.map((game) => [game.storeGameId, game.launch?.packageFamilyName])).toEqual([
    [solo, 'Test.Solo_x'],
    [sharedA, undefined],
    [sharedB, undefined],
    [withLauncher, 'Test.Blocks_x'],
    [plain, undefined]
  ])
})

const config = (body: string, title = 'Config Title'): string => `<?xml version="1.0"?>
<Game configVersion="1"><!-- <StoreId>9COMMENTED00</StoreId> -->
  <ShellVisuals
    DefaultDisplayName="${title}" Description="ms-resource:About" />${body}</Game>`
const executable = '<ExecutableList><Executable Name="a.exe" TargetDeviceFamily="PC" Id="Game" /></ExecutableList>'
const storeId = (n: number): string => `<StoreId>${productId(n)}</StoreId>`

async function xboxWith(packages: Record<string, string | undefined>, fetch = fakeSystem().fetch, onSizes?: () => void) {
  const files = Object.entries(packages).map(([name, xml]) => [`${name}/${xml ? 'MicrosoftGame.config' : 'other.txt'}`, xml ?? ''])
  const root = await makeFiles(Object.fromEntries(files))
  const listed = Object.keys(packages).map((name) => ({
    name,
    packageFamilyName: `${name}_x`,
    installLocation: join(root, name)
  }))
  const run = async (): Promise<string> => `${JSON.stringify(listed)}\r\n`
  return { root, xbox: createXboxProvider({ system: fakeSystem({ run, fetch }), drives: [root], onSizes }) }
}

test('an installed game shares its id with its catalogue entry', async () => {
  const products = [product(productId(1), 'Store Title', { pfn: 'Test.Game_x' })]
  const { xbox, root } = await xboxWith({ 'Test.Game': config(storeId(1) + executable) }, fakeStore(idsOf(products), products).fetch)
  const [installed] = await xbox.scanInstalled()
  expect(installed).toEqual({
    id: 'xbox:9TEST0000001',
    store: 'xbox',
    storeGameId: '9TEST0000001',
    title: 'Store Title',
    installPath: await realpath(join(root, 'Test.Game')),
    launch: { packageFamilyName: 'Test.Game_x', applicationId: 'Game' }
  })
  expect((await xbox.fetchLibrary(SETTINGS))?.[0]?.id).toBe(installed?.id)
})

test('works offline and without a product id', async () => {
  const { xbox } = await xboxWith({
    'Test.Named': config(storeId(1) + executable, 'Rock &amp; Roll&#33;'),
    'Test.Resource': config(executable, 'ms-resource:Title')
  })
  expect((await xbox.scanInstalled()).map((game) => [game.id, game.title])).toEqual([
    ['xbox:9TEST0000001', 'Rock & Roll!'],
    ['xbox:Test.Resource_x', 'Resource']
  ])
})

test('uses the store title when the config points to a resource', async () => {
  const store = fakeStore([], [product(productId(1), 'Real Title')])
  const { xbox } = await xboxWith({ 'Test.Game': config(storeId(1) + executable, 'ms-resource:Title') }, store.fetch)
  expect((await xbox.scanInstalled())[0]?.title).toBe('Real Title')
})

test('leaves out add-ons, ordinary apps and broken configs', async () => {
  const store = fakeStore([], [product(productId(3), 'Season Pass', { type: 'Durable' })])
  const { xbox } = await xboxWith(
    {
      'Test.Game': config(storeId(1) + executable),
      'Test.NoProgram': config(storeId(2)),
      'Test.Dependent': config(`${executable}<MainPackageDependency Name="Test.Game" />`),
      'Test.Durable': config(storeId(3) + executable),
      'Test.Broken': 'not xml',
      'Microsoft.GamingApp': undefined
    },
    store.fetch
  )
  expect((await xbox.scanInstalled()).map((game) => game.id)).toEqual(['xbox:9TEST0000001'])
  expect(await xbox.isLauncherInstalled()).toBe(true)
})

test('fails when Windows does not list its apps, and does not repeat the command in the error', async () => {
  for (const run of [async () => '[]', async () => '', async () => Promise.reject(new Error('Command failed: C:\\secret'))]) {
    const xbox = createXboxProvider({ system: fakeSystem({ run }) })
    await expect(xbox.scanInstalled()).rejects.toThrow(/^Windows did not return its list of installed apps\.$/)
  }
})

test('watches the default game folder and the one named by the drive', async () => {
  const gamingRoot = Buffer.concat([Buffer.from('RGBX\u0001\0\0\0', 'latin1'), Buffer.from('My Games\0', 'utf16le')])
  const drive = await makeFiles({ '.GamingRoot': gamingRoot, 'My Games/a.txt': '', 'XboxGames/a.txt': '' })
  const other = await makeFiles({ 'a.txt': '' })
  const xbox = createXboxProvider({ system: fakeSystem(), drives: [drive, other] })
  expect(await xbox.watchPaths()).toEqual([join(drive, 'XboxGames'), join(drive, 'My Games')])
})

test('keeps the catalogue across restarts, for the same market only', async () => {
  const directory = await makeFiles({})
  const products = numbered(3)
  const store = fakeStore(idsOf(products), products)
  let time = 1_000_000_000
  const restart = () =>
    createXboxProvider({ system: fakeSystem({ fetch: store.fetch }), now: () => time, cache: openStore(directory).gamePass })

  const first = await restart().fetchLibrary(SETTINGS)
  const count = store.urls.length
  time += 23 * 3_600_000
  expect(await restart().fetchLibrary(SETTINGS)).toEqual(first)
  expect(store.urls).toHaveLength(count)

  await restart().fetchLibrary({ ...SETTINGS, market: 'SE' })
  expect(store.urls.length).toBeGreaterThan(count)

  const beforeExpiry = store.urls.length
  time += 25 * 3_600_000
  await restart().fetchLibrary({ ...SETTINGS, market: 'SE' })
  expect(store.urls.length).toBeGreaterThan(beforeExpiry)

  const beforeClockChange = store.urls.length
  time -= 48 * 3_600_000
  await restart().fetchLibrary({ ...SETTINGS, market: 'SE' })
  expect(store.urls.length).toBeGreaterThan(beforeClockChange)
})

test('a catalogue saved by an earlier version loads, and is fetched again for its new details', async () => {
  const old = { key: '3|us|en-us', at: 1000, games: [{ id: `xbox:${productId(1)}`, store: 'xbox', storeGameId: productId(1), title: 'Old', access: 'gamepass', genres: ['Puzzle'] }] }
  const store = openStore(await makeFiles({ 'gamepass-catalogue.json': JSON.stringify(old) }))
  expect(await store.gamePass.load()).toEqual(old)
  const products = [product(productId(1), 'New', { attributes: ['SinglePlayer'] })]
  const xbox = createXboxProvider({ system: fakeSystem({ fetch: fakeStore(idsOf(products), products).fetch }), cache: store.gamePass, now: () => 2000 })
  expect((await xbox.fetchLibrary(SETTINGS))?.map(({ title, modes }) => [title, modes])).toEqual([['New', ['single']]])
})

test('keeps away from PowerShell while a Steam game is open, and asks for a scan once it has closed', async () => {
  let open = true
  const programs: string[] = []
  const run: System['run'] = async (file) => {
    programs.push(file)
    if (file === 'reg.exe') return `    RunningAppID    REG_DWORD    ${open ? '0x2da' : '0x0'}`
    return JSON.stringify([{ name: 'Microsoft.GamingApp', packageFamilyName: 'a_b', installLocation: 'C:\\none' }])
  }
  let wake = (): void => undefined
  const sleep = () => new Promise<void>((resolve) => (wake = resolve))
  let ready = 0
  let counted = false
  const xbox = createXboxProvider({ system: fakeSystem({ run, sleep }), drives: [], gameOpen: () => counted, onReady: () => ready++ })
  await expect(xbox.scanInstalled()).rejects.toThrow(NotNow)
  await expect(xbox.isLauncherInstalled()).rejects.toThrow(NotNow)
  expect(new Set(programs)).toEqual(new Set(['reg.exe']))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
  wake()
  await settle()
  expect(ready).toBe(0)
  open = false
  // The same holds for a game that this app counts.
  counted = true
  await expect(xbox.scanInstalled()).rejects.toThrow(NotNow)
  wake()
  await settle()
  expect(ready).toBe(0)
  expect(new Set(programs)).toEqual(new Set(['reg.exe']))
  counted = false
  wake()
  await settle()
  expect(ready).toBe(1)
  expect(await xbox.isLauncherInstalled()).toBe(true)
  expect(await xbox.scanInstalled()).toEqual([])
})
