import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createSteamProvider, mapSteamOwnedGames, mapSteamStoreItems, parseLibraryFolders } from './steam'
import { fakeSystem, makeFiles } from './testing'

const manifest = (appId: number, name: string, flags = 4, extra = ''): string =>
  `"AppState"\n{\n"appid" "${appId}"\n"name" "${name}"\n"StateFlags" "${flags}"\n"installdir" "Folder ${appId}"\n${extra}}`

const storeItem = (id: number, name: string, type = 0, assets: object = {}): object => ({
  id,
  appid: id,
  success: 1,
  type,
  name,
  assets: { asset_url_format: `steam/apps/${id}/\${FILENAME}?t=1`, library_capsule: 'abc/library_capsule.jpg', ...assets }
})

const answer = (body: unknown) => async () => Response.json(body)

async function scan(manifests: Record<string, string>, system = fakeSystem()) {
  const files = Object.entries(manifests).map(([id, text]) => [`steamapps/appmanifest_${id}.acf`, text])
  const steamPath = await makeFiles({ 'steamapps/libraryfolders.vdf': '"libraryfolders" { }', ...Object.fromEntries(files) })
  return { steamPath, games: await createSteamProvider({ steamPath, system }).scanInstalled() }
}

test('reads installed games with their size, folder and last played time', async () => {
  const { steamPath, games } = await scan({
    10: manifest(10, 'Sagafjäll™', 4, '"LastPlayed" "1700000000"\n"SizeOnDisk" "123456789012"\n'),
    20: manifest(20, 'Never Played', 4, '"LastPlayed" "0"\n'),
    30: manifest(30, 'No Line'),
    40: manifest(40, 'Old Play', 4, '"LastPlayed" "86400"\n')
  })
  expect(games[0]).toEqual({
    id: 'steam:10',
    store: 'steam',
    storeGameId: '10',
    title: 'Sagafjäll™',
    installPath: join(steamPath, 'steamapps', 'common', 'Folder 10'),
    sizeBytes: 123456789012,
    lastPlayedAt: '2023-11-14T22:13:20.000Z',
    coverUrl: 'https://shared.steamstatic.com/store_item_assets/steam/apps/10/library_600x900.jpg',
    heroUrl: 'https://shared.steamstatic.com/store_item_assets/steam/apps/10/library_hero.jpg'
  })
  expect(games[1]).toMatchObject({ title: 'Never Played' })
  expect(games.map(({ lastPlayedAt, neverPlayed }) => [lastPlayedAt !== undefined, neverPlayed])).toEqual([[true, undefined], [false, true], [false, undefined], [false, undefined]])
})

test.each([
  ['installed', 4, true],
  ['installed with an update pending', 6, true],
  ['installed while updating', 1030, true],
  ['first download', 1026, false],
  ['uninstalled', 1, false]
])('state flags: %s', async (_, flags, expected) => {
  const { games } = await scan({ 10: manifest(10, 'Game', flags) })
  expect(games.length === 1).toBe(expected)
})

test('scans every library folder and leaves out folders that are gone', async () => {
  const second = await makeFiles({ 'steamapps/appmanifest_30.acf': manifest(30, 'Second Drive') })
  const escaped = (path: string): string => path.replaceAll('\\', '\\\\')
  const steamPath = await makeFiles({
    'steamapps/appmanifest_10.acf': manifest(10, 'First Drive'),
    'steamapps/libraryfolders.vdf': `"libraryfolders" { "0" { "path" "${escaped(second)}" } "1" { "path" "${escaped(second)}-gone" } }`
  })
  const provider = createSteamProvider({ steamPath, system: fakeSystem() })
  expect((await provider.scanInstalled()).map((game) => game.title)).toEqual(['First Drive', 'Second Drive'])
  expect(await provider.watchPaths()).toEqual([join(steamPath, 'steamapps'), join(second, 'steamapps')])
})

test('reads old library lists, which mix paths with other values', () => {
  expect(parseLibraryFolders('"LibraryFolders" { "TimeNextStatsReport" "123" "1" "D:\\\\Games" }')).toEqual(['D:\\Games'])
})

test('a broken manifest does not hide the others', async () => {
  const { games } = await scan({ 10: manifest(10, 'Cut Short').slice(0, 60), 20: manifest(20, 'Good') })
  expect(games.map((game) => game.title)).toEqual(['Good'])
})

test('an unreadable library list fails, so the caller keeps its last good data', async () => {
  const steamPath = await makeFiles({ 'steamapps/libraryfolders.vdf': '"libraryfolders" {' })
  await expect(createSteamProvider({ steamPath, system: fakeSystem() }).scanInstalled()).rejects.toThrow('library folders')
})

test('no Steam on this PC means no games', async () => {
  const provider = createSteamProvider({ system: fakeSystem() })
  expect(await provider.scanInstalled()).toEqual([])
  expect(await provider.isLauncherInstalled()).toBe(false)
})

test('placeholder names use the store, then the registry, then the folder', async () => {
  const manifests = { 10: manifest(10, 'appid_10') }
  const online = fakeSystem({ fetch: answer({ response: { store_items: [storeItem(10, 'Store Title')] } }) })
  expect((await scan(manifests, online)).games[0]).toMatchObject({
    title: 'Store Title',
    coverUrl: 'https://shared.steamstatic.com/store_item_assets/steam/apps/10/abc/library_capsule.jpg?t=1'
  })
  const registry = fakeSystem({ run: async () => '\r\nHKEY_CURRENT_USER\\X\r\n    Name    REG_SZ    Registry Title\r\n\r\n' })
  expect((await scan(manifests, registry)).games[0]?.title).toBe('Registry Title')
  expect((await scan(manifests)).games[0]?.title).toBe('Folder 10')
})

test('leaves out runtimes, SteamVR and soundtracks, but keeps similar names', async () => {
  const manifests = {
    1: manifest(1, 'Proton 9.0'),
    2: manifest(2, 'Steam Linux Runtime 3.0 (sniper)'),
    3: manifest(3, 'A Game Soundtrack'),
    4: manifest(4, 'Music From A Game'),
    5: manifest(5, 'Proton Pulse'),
    6: manifest(6, 'Desktop Software'),
    228980: manifest(228980, 'Steamworks Common Redistributables'),
    250820: manifest(250820, 'appid_250820')
  }
  const items = [storeItem(4, 'Music From A Game', 11), storeItem(6, 'Desktop Software', 6)]
  const { games } = await scan(manifests, fakeSystem({ fetch: answer({ response: { store_items: items } }) }))
  expect(games.map((game) => game.title)).toEqual(['Proton Pulse', 'Desktop Software'])
})

test('passes on whether the store calls it a game', async () => {
  const types = { 10: 0, 11: 1, 12: 2, 20: 4, 21: 6, 22: 12, 23: 13, 30: 99 }
  const ids = Object.keys(types).map(Number)
  const items = Object.entries(types).map(([id, type]) => storeItem(Number(id), `App ${id}`, type))
  // An app without a public page has an entry without details.
  const system = fakeSystem({ fetch: answer({ response: { store_items: [...items, { id: 31, success: 15 }] } }) })
  const manifests = Object.fromEntries([...ids, 31].map((id) => [id, manifest(id, `App ${id}`)]))
  const expected = ['game', 'game', 'game', 'extra', 'extra', 'extra', 'extra', undefined, undefined]
  expect((await scan(manifests, system)).games.map(({ kind }) => kind)).toEqual(expected)
  const owned = { response: { games: [...ids, 31].map((appid) => ({ appid, name: `App ${appid}` })) } }
  expect(mapSteamOwnedGames(owned, mapSteamStoreItems({ response: { store_items: items } })).map(({ kind }) => kind)).toEqual(expected)
})

test('takes genres from store tags, and does without them when the store fails', async () => {
  const item = (id: number, type = 0) => ({ ...storeItem(id, 'Game', type), tags: [{ tagid: 1, weight: 9 }, { tagid: 2, weight: 8 }, { tagid: 3, weight: 7 }] })
  const names = { response: { tags: [{ tagid: 1, name: 'Singleplayer' }, { tagid: 2, name: 'RPG' }, { tagid: 3, name: 'Stealth' }] } }
  const manifests = { 10: manifest(10, 'Game'), 20: manifest(20, 'Tool') }
  const store = (tagList: Response) =>
    fakeSystem({ fetch: async (url) => (url.includes('GetTagList') ? tagList : Response.json({ response: { store_items: [item(10), item(20, 6)] } })) })
  const genres = async (tagList: Response) => (await scan(manifests, store(tagList))).games.map((game) => game.genres)
  expect(await genres(Response.json(names))).toEqual([['Role-playing', 'Stealth'], undefined])
  expect(await genres(new Response(null, { status: 404 }))).toEqual([undefined, undefined])
})

test('takes player modes and indie from the store, and leaves indie open without evidence', async () => {
  const item = (id: number, modes: number[], indieVotes: number, publisher: string) => ({
    ...storeItem(id, 'Game'),
    tags: [{ tagid: 1, weight: 1000 }, ...(indieVotes ? [{ tagid: 492, weight: indieVotes }] : [])],
    categories: { supported_player_categoryids: modes },
    basic_info: { developers: [{ name: 'Someone' }], publishers: [{ name: publisher }] }
  })
  const items = [item(10, [2], 700, 'Someone'), item(20, [1, 9, 24], 130, 'Psyonix LLC'), item(30, [2, 1], 0, 'Someone'), item(40, [], 0, 'Rockstar Games')]
  const system = fakeSystem({ fetch: async () => Response.json({ response: { store_items: items } }) })
  const { games } = await scan({ 10: manifest(10, 'A'), 20: manifest(20, 'B'), 30: manifest(30, 'C'), 40: manifest(40, 'D') }, system)
  expect(games.map(({ modes, indie }) => [modes, indie])).toEqual([
    [['single'], true],
    [['multiplayer', 'coop', 'couch'], false],
    [['single', 'multiplayer'], undefined],
    [undefined, false]
  ])
})

test('the store is asked about app ids only, and once per game', async () => {
  let urls: string[] = []
  const steamPath = await makeFiles({ 'steamapps/appmanifest_10.acf': manifest(10, 'Game') })
  const system = fakeSystem({
    fetch: async (url) => {
      urls.push(url)
      return Response.json({ response: { store_items: [storeItem(10, 'Game')] } })
    }
  })
  const provider = createSteamProvider({ steamPath, system })
  await provider.scanInstalled()
  await provider.scanInstalled()
  urls = urls.filter((url) => !url.includes('GetTagList'))
  expect(urls).toHaveLength(1)
  expect(JSON.parse(new URL(urls[0]!).searchParams.get('input_json')!)).toEqual({
    ids: [{ appid: 10 }],
    context: { language: 'english', country_code: 'US' },
    data_request: { include_assets: true, include_basic_info: true, include_release: true, include_tag_count: 20 }
  })
})

test('maps owned games and keeps unknown playtime apart from none', () => {
  const games = mapSteamOwnedGames(
    {
      response: {
        game_count: 5,
        games: [
          { appid: 10, name: 'Played', playtime_forever: 90, rtime_last_played: 1700000000 },
          { appid: 20, name: 'Unplayed', playtime_forever: 0, rtime_last_played: 0 },
          { appid: 30, name: 'Old Play', rtime_last_played: 86400 },
          { appid: 40 },
          { appid: 50, name: 'Fine Soundtrack', playtime_forever: 0 },
          { name: 'No id' }
        ]
      }
    },
    mapSteamStoreItems({ response: { store_items: [storeItem(40, 'From Store')] } })
  )
  expect(games.map(({ id, title, access, playtimeMinutes, lastPlayedAt }) => [id, title, access, playtimeMinutes, lastPlayedAt])).toEqual([
    ['steam:10', 'Played', 'owned', 90, '2023-11-14T22:13:20.000Z'],
    ['steam:20', 'Unplayed', 'owned', 0, undefined],
    ['steam:30', 'Old Play', 'owned', undefined, undefined],
    ['steam:40', 'From Store', 'owned', undefined, undefined]
  ])
})

test('a withheld game list is a failure, and an empty library is not', () => {
  expect(() => mapSteamOwnedGames({ response: {} })).toThrow('Privacy Settings')
  expect(mapSteamOwnedGames({ response: { game_count: 0 } })).toEqual([])
})

test.each([
  ['its day on Steam', { steam_release_date: 1607558400, original_release_date: 0 }, '2020-12-10'],
  ['the original day of an older game', { steam_release_date: 1607558400, original_release_date: 1100592000 }, '2004-11-16'],
  ['nothing before it is out', { steam_release_date: 1893456000, is_coming_soon: true }, undefined],
  ['nothing when Steam does not say', {}, undefined]
])('gives a game %s', (_, release, day) => {
  expect(mapSteamStoreItems({ response: { store_items: [{ id: 1, success: 1, release }] } }).get('1')!.released).toBe(day)
})
