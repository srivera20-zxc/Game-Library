import { utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createEpicProvider } from './epic'
import { fakeSystem, makeFiles } from './testing'

const item = (appName: string, extra: object = {}): string =>
  JSON.stringify({
    AppName: appName,
    DisplayName: `Title ${appName}`,
    InstallLocation: `D:\\Epic\\${appName}`,
    InstallSize: 1000,
    CatalogNamespace: 'ns',
    CatalogItemId: `item-${appName}`,
    MainGameAppName: appName,
    AppCategories: ['public', 'games', 'applications'],
    bIsIncompleteInstall: false,
    ...extra
  })

const record = (id: string, extra: object = {}): string =>
  JSON.stringify({
    installationId: id,
    complete: true,
    dir: `D:\\Epic\\Folder ${id}`,
    namespace: 'ns',
    itemId: `item-${id}`,
    artifactId: id,
    version: '1',
    ...extra
  })

const entry = (appName: string, extra: object = {}): object => ({
  appId: { namespaceId: 'ns', itemId: `item-${appName}`, appName },
  recordType: 'APPLICATION',
  title: `List ${appName}`,
  owned: true,
  tags: [],
  ...extra
})
const library = (...items: object[]): string => JSON.stringify({ items, schemaVersion: 4 })
const catalogue = (items: Record<string, object>): string =>
  JSON.stringify({ items: Object.fromEntries(Object.entries(items).map(([appName, item]) => [`item-${appName}`, { item }])) })
const LIBRARY = (account: string): string => `data/cache/prod/account/${account}/library-cache.json`
const PLAYTIME = (account: string): string => `data/cache/prod/account/${account}/playtime-cache.json`
const CATALOGUE = 'data/cache/prod/catalog-cache.json'
const SETTINGS = { market: 'US', language: 'en-us' }

async function provider(files: Record<string, string>) {
  const root = await makeFiles(files)
  const paths = { manifestsPath: join(root, 'Manifests'), dataPath: join(root, 'data'), eaRecords: join(root, 'EA') }
  return { root, epic: createEpicProvider({ system: fakeSystem(), launcherPaths: [join(root, 'launcher.exe')], ...paths }) }
}

test('reads games from the older launcher and skips everything else', async () => {
  const { epic } = await provider({
    'Manifests/game.item': item('Game'),
    'Manifests/standalone.item': item('Standalone', { MainGameAppName: '' }),
    'Manifests/dlc.item': item('Dlc', { MainGameAppName: 'Game' }),
    'Manifests/addon.item': item('AddOn', { MainGameAppName: '', AppCategories: ['addons', 'addons/durable'] }),
    'Manifests/engine.item': item('UE_5.4', { CatalogNamespace: 'ue', AppCategories: ['engines'] }),
    'Manifests/asset.item': item('Asset', { AppCategories: ['assets', 'assets/environments'] }),
    'Manifests/partial.item': item('Partial', { bIsIncompleteInstall: true }),
    'Manifests/broken.item': '{"AppName": "Bro',
    'Manifests/notes.txt': item('NotAManifest')
  })
  const games = await epic.scanInstalled()
  expect(games.map((game) => game.id).sort()).toEqual(['epic:Game', 'epic:Standalone'])
  expect(games.find((game) => game.id === 'epic:Game')).toEqual({
    id: 'epic:Game',
    store: 'epic',
    storeGameId: 'Game',
    title: 'Title Game',
    installPath: 'D:\\Epic\\Game',
    sizeBytes: 1000,
    launch: { epicNamespace: 'ns', epicCatalogItemId: 'item-Game' }
  })
})

test('missing Epic folders mean no games, nothing to watch and no launcher', async () => {
  const { epic } = await provider({})
  expect(await epic.scanInstalled()).toEqual([])
  expect(await epic.watchPaths()).toEqual([])
  expect(await epic.isLauncherInstalled()).toBe(false)
  expect(await epic.fetchLibrary({ market: 'US', language: 'en-us' })).toBeNull()
})

test('a registered link proves the launcher only when its program exists', async () => {
  const root = await makeFiles({ 'My Launcher.exe': '' })
  const launcher = (program: string) =>
    createEpicProvider({
      launcherPaths: [],
      system: fakeSystem({ run: async () => `\r\nHKEY_CLASSES_ROOT\\x\r\n    (Default)    REG_SZ    "${join(root, program)}" %1\r\n` })
    }).isLauncherInstalled()
  expect(await launcher('My Launcher.exe')).toBe(true)
  expect(await launcher('Gone.exe')).toBe(false)
})

test('reads the newer launcher, where the last line for each installation wins', async () => {
  const { epic, root } = await provider({
    'Manifests/stale.item': item('Stale'),
    'data/installations.jsonl': [
      JSON.stringify({ version: 1, entries: 9 }),
      record('Done', { complete: false, version: undefined, pendingVersion: '1' }),
      record('Done'),
      record('Dlc', { parentInstallationId: 'Done' }),
      record('FirstDownload', { complete: false, version: undefined, pendingVersion: '1' }),
      record('Updating', { complete: false, pendingVersion: '2' }),
      record('Removing', { complete: false }),
      record('Removed'),
      JSON.stringify({ installationId: 'Removed', deleted: true }),
      record('UE_5.4', { namespace: 'ue' }),
      record('CutShort').slice(0, 40)
    ].join('\n'),
    'data/cache/prod/catalog-cache.json': JSON.stringify({
      items: {
        'item-Done': {
          item: {
            title: 'Done™',
            categories: [{ path: 'games' }],
            keyImages: [
              { type: 'DieselGameBoxTall', url: 'http://cdn.example/insecure.jpg' },
              { type: 'OfferImageTall', url: 'https://cdn.example/tall.jpg' },
              { type: 'DieselGameBox', url: 'https://cdn.example/wide.jpg' }
            ]
          }
        }
      }
    }),
    'data/cache/disk-size-cache.json': JSON.stringify({ entries: [{ app_id: { appName: 'Done' }, bytes: 77 }] }),
    'data/last-played.json': JSON.stringify({
      me: { 'ns:item-Done:Done': '2026-01-02T03:04:05.123456789+00:00' },
      other: { 'ns:item-Done:Done': '2026-05-02T03:04:05+00:00' }
    }),
    [LIBRARY('me')]: library(entry('Done'))
  })
  const games = await epic.scanInstalled()
  expect(games.map((game) => game.title)).toEqual(['Done™', 'Folder Updating'])
  expect(games[0]).toEqual({
    id: 'epic:Done',
    store: 'epic',
    storeGameId: 'Done',
    title: 'Done™',
    installPath: 'D:\\Epic\\Folder Done',
    sizeBytes: 77,
    lastPlayedAt: '2026-01-02T03:04:05.123Z',
    coverUrl: 'https://cdn.example/tall.jpg',
    heroUrl: 'https://cdn.example/wide.jpg',
    launch: { epicNamespace: 'ns', epicCatalogItemId: 'item-Done' }
  })
  expect(await epic.watchPaths()).toEqual([
    join(root, 'Manifests'),
    ...['installations.jsonl', 'cache/prod/catalog-cache.json', 'cache/prod/account', 'cache/prod/account/me/library-cache.json'].map((file) => join(root, 'data', file))
  ])
})

test('a damaged installation list fails, so the caller keeps its last good data', async () => {
  const { epic } = await provider({ 'data/installations.jsonl': '\u0000\u0000\u0000' })
  await expect(epic.scanInstalled()).rejects.toThrow('could not be read')
})

test('maps owned games from the launcher, skipping add-ons, extras and Unreal content', async () => {
  const { epic } = await provider({
    [LIBRARY('me')]: library(
      entry('Game', { tags: [{ name: 'RPG', groupName: 'genre' }, { name: 'Co-op', groupName: 'feature' }, { name: 'Stealth', groupName: 'genre' }] }),
      entry('Indie', { tags: [{ name: 'Indie', groupName: 'genre' }, { name: 'Single Player', groupName: 'feature' }] }),
      entry('Dlc'),
      entry('Extra'),
      entry('Engine', { appId: { namespaceId: 'ue', itemId: 'item-Engine', appName: 'Engine' } }),
      entry('Asset'),
      entry('Lent', { owned: false }),
      entry('NoDetails'),
      { title: 'No id' }
    ),
    [PLAYTIME('me')]: JSON.stringify({ items: [{ artifactId: 'Game', totalTime: 5400 }] }),
    'data/last-played.json': JSON.stringify({ me: { 'ns:item-Game:Game': '2026-01-02T03:04:05Z' } }),
    [CATALOGUE]: catalogue({
      Game: { title: 'Real Title', description: 'About', developer: 'Sony Interactive Entertainment', categories: [{ path: 'games' }], mainGameItem: null },
      Indie: { title: 'Small', developer: 'Playstack', categories: [{ path: 'games' }] },
      Dlc: { title: 'Dlc', categories: [{ path: 'games' }], mainGameItem: { id: 'item-Game' } },
      Extra: { title: 'Extra', categories: [{ path: 'digitalextras' }] },
      Asset: { title: 'Asset', categories: [{ path: 'assets/props' }] },
      Lent: { title: 'Lent', categories: [{ path: 'games' }] }
    })
  })
  const games = await epic.fetchLibrary(SETTINGS)
  expect(games?.map((game) => [game.id, game.title, game.genres])).toEqual([
    ['epic:Game', 'Real Title', ['Role-playing', 'Stealth']],
    ['epic:Indie', 'Small', ['Indie']],
    ['epic:NoDetails', 'List NoDetails', undefined]
  ])
  // Epic leaves the Indie tag off many indie games, so only the company can say no.
  expect(games?.map(({ modes, indie }) => [modes, indie])).toEqual([[['multiplayer', 'coop'], false], [['single'], true], [undefined, undefined]])
  expect(games?.[0]).toEqual({
    id: 'epic:Game',
    store: 'epic',
    storeGameId: 'Game',
    title: 'Real Title',
    access: 'owned',
    playtimeMinutes: 90,
    lastPlayedAt: '2026-01-02T03:04:05.000Z',
    description: 'About',
    genres: ['Role-playing', 'Stealth'],
    modes: ['multiplayer', 'coop'],
    indie: false,
    companies: ['Sony Interactive Entertainment'],
    launch: { epicNamespace: 'ns', epicCatalogItemId: 'item-Game' }
  })
})

test('uses only the account that the launcher updated last', async () => {
  const time = (totalTime: number): string => JSON.stringify({ items: [{ artifactId: 'Shared', totalTime }] })
  const { epic, root } = await provider({
    [LIBRARY('old')]: library(entry('Shared'), entry('OnlyOld')),
    [PLAYTIME('old')]: time(60),
    [LIBRARY('new')]: library(entry('Shared')),
    [PLAYTIME('new')]: time(5400),
    [CATALOGUE]: catalogue({ Shared: { title: 'Shared' } }),
    'data/installations.jsonl': [record('Shared'), record('Other')].join('\n')
  })
  await utimes(join(root, LIBRARY('old')), 1000, 1000)
  const games = await epic.fetchLibrary(SETTINGS)
  expect(games?.map((game) => [game.id, game.playtimeMinutes])).toEqual([['epic:Shared', 90]])
  expect((await epic.scanInstalled()).map((game) => game.playtimeMinutes)).toEqual([90, undefined])
  expect(JSON.stringify(games)).not.toMatch(/old|new/)
})

test.each<[string, Record<string, string>]>([
  ['the list is damaged', { [LIBRARY('me')]: '{"items": [', [CATALOGUE]: catalogue({ Game: { title: 'Game' } }) }],
  ['the list has another shape', { [LIBRARY('me')]: library({ id: 1 }), [CATALOGUE]: catalogue({ Game: { title: 'Game' } }) }],
  ['the details are missing, so add-ons cannot be told apart', { [LIBRARY('me')]: library(entry('Game')) }]
])('fails when %s, and still finds installed games', async (_name, files) => {
  const { epic } = await provider({ ...files, 'data/installations.jsonl': record('Game') })
  await expect(epic.fetchLibrary(SETTINGS)).rejects.toThrow(/^The Epic launcher's list/)
  expect(await epic.scanInstalled()).toHaveLength(1)
})

test('a missing or empty list says nothing about what is owned', async () => {
  const empty = await provider({ [LIBRARY('me')]: library(), [CATALOGUE]: catalogue({ Game: { title: 'Game' } }) })
  expect(await empty.epic.fetchLibrary(SETTINGS)).toBeNull()
  const none = await provider({ [PLAYTIME('me')]: '{}' })
  expect(await none.epic.fetchLibrary(SETTINGS)).toBeNull()
})

test("finds a store page in the launcher's own list", async () => {
  const { epic } = await provider({ 'data/cache/prod/product-mapping-cache.json': JSON.stringify({ mapping: { ns: 'a-game' } }) })
  expect(await epic.pageName!('ns')).toBe('a-game')
  expect(await epic.pageName!('other')).toBeUndefined()
  expect(await epic.pageName!('constructor')).toBeUndefined()
  const { epic: empty } = await provider({})
  expect(await empty.pageName!('ns')).toBeUndefined()
})

test('finds games that Epic sells and another launcher installs', async () => {
  const attributes = (values: Record<string, string>) => ({ customAttributes: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { type: 'STRING', value }])) })
  const root = await makeFiles({ 'Survivor/game.exe': '' })
  const place = { ThirdPartyManagedApp: 'Origin', RegistryPath: 'SOFTWARE\\Studio\\Survivor', RegistryKey: 'Install Dir' }
  const games = {
    Survivor: { title: 'Survivor', ...attributes(place) },
    Whole: { title: 'Whole', ...attributes({ ThirdPartyManagedApp: 'The EA App', RegistryLocation: 'SOFTWARE\\Studio\\Whole\\Install Dir' }) },
    Gone: { title: 'Gone', ...attributes({ ...place, RegistryPath: 'SOFTWARE\\Studio\\Gone' }) },
    Odd: { title: 'Odd', ...attributes({ ...place, RegistryPath: 'SYSTEM\\Studio' }) },
    Own: { title: 'Own', ...attributes({ RegistryPath: 'SOFTWARE\\Studio\\Survivor', RegistryKey: 'Install Dir' }) }
  }
  const asked: string[] = []
  const files = await makeFiles({
    'data/cache/prod/account/me/library-cache.json': JSON.stringify({ items: Object.keys(games).map((appName) => ({ owned: true, appId: { appName, namespaceId: 'ns', itemId: `item-${appName}` } })) }),
    [CATALOGUE]: catalogue(games)
  })
  const epic = createEpicProvider({
    launcherPaths: [], manifestsPath: join(files, 'Manifests'), dataPath: join(files, 'data'),
    system: fakeSystem({ run: async (_file, [, key]) => {
      asked.push(key!)
      return `\r\nHKEY_LOCAL_MACHINE\\x\r\n    Install Dir    REG_SZ    ${key!.endsWith('Gone') ? join(root, 'Gone') : join(root, 'Survivor')}\\\r\n`
    } })
  })
  expect((await epic.scanInstalled()).map(({ id, installPath, launch }) => ({ id, installPath, launch }))).toEqual(['Survivor', 'Whole'].map((name) => ({
    id: `epic:${name}`, installPath: join(root, 'Survivor'), launch: { epicNamespace: 'ns', epicCatalogItemId: `item-${name}` }
  })))
  expect(asked.sort()).toEqual(['Gone', 'Survivor', 'Whole'].map((name) => `HKLM\\SOFTWARE\\Studio\\${name}`))
})
