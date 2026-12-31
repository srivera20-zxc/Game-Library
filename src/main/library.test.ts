import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Game, InstalledGame, LibraryGame, LibrarySnapshot, Provider, Result, Settings, SyncedStore } from '../shared/types'
import { AppLibrary, type AppLibraryOptions } from './app-library'
import type { SteamKeyController } from './auth-contract'
import { isNeverPlayed } from '../shared/collections'
import { mergeGames } from './library'
import { PlaytimeCounter } from './playtime/counter'
import { NotNow } from './providers/system'
import { openStore } from './store'
import { LauncherWatcher, watchPath } from './watcher'

const owned = (id: string, extra: Partial<LibraryGame> = {}): LibraryGame => ({
  id: `steam:${id}`,
  store: 'steam',
  storeGameId: id,
  title: `Owned ${id}`,
  access: 'owned',
  ...extra
})
const found = (id: string, extra: Partial<InstalledGame> = {}): InstalledGame => ({
  id: `steam:${id}`,
  store: 'steam',
  storeGameId: id,
  title: `Found ${id}`,
  ...extra
})

describe('merging library and installed games', () => {
  it('adds install details to the matching library game', () => {
    const library = [owned('1', { playtimeMinutes: 0, lastPlayedAt: '2026-02-01T00:00:00Z' }), owned('2')]
    const installed = [found('1', { installPath: 'C:\\g', sizeBytes: 5, lastPlayedAt: '2026-01-01T00:00:00Z' })]
    const [one, two] = mergeGames(library, installed)
    expect(one).toEqual({
      ...library[0],
      installed: true,
      installPath: 'C:\\g',
      sizeBytes: 5,
      lastPlayedAt: '2026-02-01T00:00:00Z'
    })
    expect(two).toEqual({ ...library[1], installed: false })
  })

  it('prefers online playtime, even 0, and uses the local figure only when there is none', () => {
    const playtime = (online?: number, local?: number) =>
      mergeGames([owned('1', { playtimeMinutes: online })], [found('1', { playtimeMinutes: local })])[0]?.playtimeMinutes
    expect([playtime(90, 5), playtime(0, 5), playtime(undefined, 5), playtime()]).toEqual([90, 0, 5, undefined])
  })

  it('takes the later date when the scan has it', () => {
    const [game] = mergeGames([owned('1')], [found('1', { lastPlayedAt: '2026-01-01T00:00:00Z' })])
    expect(game?.lastPlayedAt).toBe('2026-01-01T00:00:00Z')
  })

  it('keeps the local answer that a game was never played, and lets what the store knows win', () => {
    const never = found('1', { neverPlayed: true })
    const answers = [[], [owned('1')], [owned('1', { playtimeMinutes: 0 })], [owned('1', { playtimeMinutes: 9 })], [owned('1', { lastPlayedAt: '2026-01-01T00:00:00Z' })]]
    expect(answers.map((library) => isNeverPlayed(mergeGames(library, [never])[0]!))).toEqual([true, true, true, false, false])
    expect(isNeverPlayed(mergeGames([owned('1')], [found('1')])[0]!)).toBe(false)
  })

  it('takes what the store calls it from either side, the online library first', () => {
    const kind = (online?: Game['kind'], local?: Game['kind']) => mergeGames([owned('1', { kind: online })], [found('1', { kind: local })])[0]?.kind
    expect([kind('game', 'extra'), kind(undefined, 'extra'), kind()]).toEqual(['game', 'extra', undefined])
  })

  it('keeps installed games that the library does not list as local', () => {
    expect(mergeGames([], [found('9')])).toEqual([{ ...found('9'), access: 'local', installed: true }])
  })

  it('matches an Xbox package to its catalogue entry', () => {
    const base = { store: 'xbox', title: 'Hades' } as const
    const catalogue: LibraryGame = {
      ...base, id: 'xbox:9P', storeGameId: '9P', access: 'gamepass', launch: { packageFamilyName: 'V.Hades_abc' }
    }
    const scan: InstalledGame = {
      ...base, id: 'xbox:V.Hades_abc', storeGameId: 'V.Hades_abc',
      launch: { packageFamilyName: 'v.hades_abc', applicationId: 'Game' }
    }
    const games = mergeGames([catalogue], [scan])
    expect(games).toHaveLength(1)
    expect(games[0]).toMatchObject({ id: 'xbox:9P', installed: true, access: 'gamepass', launch: { applicationId: 'Game' } })
  })
})

/** A store whose answers each test controls. */
function fakeProvider(store: SyncedStore) {
  const provider = {
    store,
    isLauncherInstalled: vi.fn(async () => true),
    scanInstalled: vi.fn(async (): Promise<InstalledGame[]> => []),
    fetchLibrary: vi.fn(async (_settings: Settings): Promise<LibraryGame[] | null> => null),
    watchPaths: vi.fn(async (): Promise<string[]> => [])
  }
  return provider satisfies Provider
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

describe('merging the times games were first seen', () => {
  it('keeps the earlier time when a scan and the library know a game by different ids', () => {
    const base = { store: 'xbox', title: 'Hades', launch: { packageFamilyName: 'V.Hades_abc' } } as const
    const [game] = mergeGames(
      [{ ...base, id: 'xbox:9P', storeGameId: '9P', access: 'gamepass' }],
      [{ ...base, id: 'xbox:V.Hades_abc', storeGameId: 'V.Hades_abc' }],
      { 'xbox:9P': '2026-02-02T00:00:00.000Z', 'xbox:V.Hades_abc': '2026-01-01T00:00:00.000Z' }
    )
    expect(game).toMatchObject({ id: 'xbox:9P', addedAt: '2026-01-01T00:00:00.000Z' })
  })
})

describe('syncing', () => {
  let directory: string
  let steam: ReturnType<typeof fakeProvider>
  let epic: ReturnType<typeof fakeProvider>
  let xbox: ReturnType<typeof fakeProvider>
  let time: Date
  let region: string | undefined
  let extra: Provider[]
  let accounts: AppLibraryOptions['accounts']
  let settled: (store: SyncedStore) => void
  const steamKey = {
    getStatus: vi.fn<SteamKeyController['getStatus']>(async () => ({ connection: 'connected', accountName: 'Player' })),
    setKey: vi.fn<SteamKeyController['setKey']>(async () => ({ ok: true })),
    disconnect: vi.fn<SteamKeyController['disconnect']>(async () => ({ ok: true })),
    close: vi.fn<SteamKeyController['close']>(async () => undefined)
  }
  const openUri = vi.fn(async (_uri: string): Promise<void> => undefined)
  const nothing = async (): Promise<void> => undefined

  const open = (lookup?: AppLibraryOptions['lookup'], hdr?: AppLibraryOptions['hdr'], lengths?: AppLibraryOptions['lengths'], playtime?: AppLibraryOptions['playtime'], deals?: AppLibraryOptions['deals']): Promise<AppLibrary> =>
    AppLibrary.open({
      deals,
      hdr,
      playtime,
      lookup,
      lengths,
      store: openStore(directory),
      providers: [steam, epic, xbox, ...extra],
      steamKey,
      accounts,
      system: { openUri, startXboxApp: nothing, openFolder: nothing, startProgram: nothing, runProgram: nothing },
      region: async () => region,
      now: () => time,
      watcher: (onSettled) => {
        settled = onSettled
        return new LauncherWatcher(onSettled)
      }
    })
  const status = (snapshot: LibrarySnapshot, store: SyncedStore) => snapshot.statuses.find((entry) => entry.store === store)!

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'game-library-'))
    steam = fakeProvider('steam')
    epic = fakeProvider('epic')
    xbox = fakeProvider('xbox')
    time = new Date('2026-01-01T00:00:00Z')
    region = undefined
    extra = []
    accounts = undefined
    openUri.mockClear()
  })
  const addedAt = async (app: AppLibrary) =>
    Object.fromEntries((await app.getSnapshot()).games.map((game) => [game.id, game.addedAt?.slice(0, 10)]))
  // Something can still be saving in the background.
  afterEach(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }))

  it('shows saved games after a restart, before any sync', async () => {
    steam.fetchLibrary.mockResolvedValue([owned('1')])
    const first = await open()
    expect(await first.sync('steam')).toEqual({ ok: true })
    await first.close()

    const snapshot = await (await open()).getSnapshot()
    expect(snapshot.games).toMatchObject([{ ...owned('1'), installed: false }])
    expect(status(snapshot, 'steam')).toMatchObject({ launcherInstalled: true, syncing: false, connection: 'connected' })
    expect(status(snapshot, 'steam').lastSyncAt).toBeDefined()
    expect(status(snapshot, 'epic').connection).toBe('not-required')
    expect(status(snapshot, 'xbox').connection).toBe('not-required')
  })

  it('keeps the last list, without an error, when an importer must not look now', async () => {
    xbox.scanInstalled.mockResolvedValueOnce([{ ...found('1'), id: 'xbox:1', store: 'xbox' }])
    const app = await open()
    await app.sync('xbox')
    xbox.scanInstalled.mockRejectedValueOnce(new NotNow())
    expect(await app.sync('xbox')).toEqual({ ok: true })
    const snapshot = await app.getSnapshot()
    expect(snapshot.games).toMatchObject([{ id: 'xbox:1', installed: true }])
    expect(status(snapshot, 'xbox').lastError).toBeUndefined()
  })

  it('opens a deal on Steam in the Steam app, and in the browser without it', async () => {
    const openLink = vi.fn(async () => ({ ok: true as const }))
    const app = await open(undefined, undefined, undefined, undefined, { openLink } as unknown as AppLibraryOptions['deals'])
    const link = { to: 'deal', id: 'x', appId: '570' } as const
    expect(await app.openDealLink(link)).toEqual({ ok: true })
    expect(openUri.mock.calls).toEqual([['steam://store/570']])
    expect(openLink).not.toHaveBeenCalled()
    steam.isLauncherInstalled.mockResolvedValue(false)
    await app.openDealLink(link)
    await app.openDealLink({ to: 'deal', id: 'y' })
    expect(openLink.mock.calls).toEqual([[link], [{ to: 'deal', id: 'y' }]])
    expect(openUri).toHaveBeenCalledOnce()
  })

  it('hides a store that is turned off, asks it nothing, and brings it back', async () => {
    steam.fetchLibrary.mockResolvedValue([owned('1')])
    const app = await open()
    await app.sync()
    expect(await app.updateSettings({ hiddenStores: ['steam'] })).toEqual({ ok: true })
    expect((await app.getSnapshot()).games).toEqual([])
    steam.scanInstalled.mockClear()
    await app.sync()
    expect(steam.scanInstalled).not.toHaveBeenCalled()
    await app.close()

    const again = await open()
    expect((await again.getSnapshot()).games).toEqual([])
    await again.updateSettings({ hiddenStores: [] })
    expect((await again.getSnapshot()).games).toMatchObject([{ id: 'steam:1' }])
    await vi.waitFor(() => expect(steam.scanInstalled).toHaveBeenCalled())
  })

  it('shows a game once when a store installed it and its own launcher knows it too', async () => {
    steam.scanInstalled.mockResolvedValue([found('1', { installPath: 'D:\\Steam\\common\\Far Cry' })])
    steam.fetchLibrary.mockResolvedValue([{ ...owned('1'), title: 'Far Cry® 6' }])
    const ubisoft = fakeProvider('ubisoft')
    const game = (id: string, title: string) => ({ id: `ubisoft:${id}`, store: 'ubisoft' as const, storeGameId: id, title })
    ubisoft.scanInstalled.mockResolvedValue([{ ...game('far-cry', 'Far Cry'), installPath: 'd:/steam/common/far cry/' }, { ...game('anno', 'Anno'), installPath: 'D:\\Steam\\common\\Far Cry 2' }])
    ubisoft.fetchLibrary.mockResolvedValue([{ ...game('far-cry-6', 'Far Cry 6'), access: 'owned' }, { ...game('trials', 'Trials'), access: 'owned' }])
    extra = [ubisoft]
    const app = await open()
    await app.sync()
    expect((await app.getSnapshot()).games.map(({ id }) => id).sort()).toEqual(['steam:1', 'ubisoft:anno', 'ubisoft:trials'])
  })

  it('keeps what the user chose when a game of the EA app turns out to be from Epic', async () => {
    const folder = 'C:\\EA Games\\Survivor'
    const ea = fakeProvider('ea')
    const jedi = { store: 'ea' as const, title: 'Survivor' }
    ea.scanInstalled.mockResolvedValue([{ ...jedi, id: 'ea:A', storeGameId: 'A', installPath: folder, sizeBytes: 7 }])
    ea.fetchLibrary.mockResolvedValue([{ ...jedi, id: 'ea:B', storeGameId: 'B', access: 'owned' }])
    extra = [ea]
    const app = await open()
    await app.sync()
    await app.updateGames(['ea:B'], { hdr: true, favourite: true })
    epic.scanInstalled.mockResolvedValue([{ store: 'epic', id: 'epic:aves', storeGameId: 'aves', title: 'Survivor', installPath: `${folder}\\` }])
    await app.sync('epic')
    const { games, userData } = await app.getSnapshot()
    expect(games.filter(({ title }) => title === 'Survivor')).toMatchObject([{ id: 'epic:aves', installed: true, sizeBytes: 7 }])
    expect(userData).toEqual({ 'epic:aves': { hdr: true, favourite: true } })
  })

  it('puts an EA game together with another offer of it in the account', () => {
    const base = { store: 'ea', title: 'Jedi™ Survivor' } as const
    expect(mergeGames([{ ...base, id: 'ea:B', storeGameId: 'B', access: 'owned' }], [{ ...base, title: 'Jedi Survivor', id: 'ea:A', storeGameId: 'A' }])).toMatchObject([{ id: 'ea:B', installed: true, access: 'owned' }])
  })

  it('signs in to a store and out of it, with its library', async () => {
    const gog = fakeProvider('gog')
    let connection: 'connected' | 'disconnected' = 'disconnected'
    const account = {
      getStatus: async () => ({ connection }),
      connect: vi.fn(async (): Promise<Result> => ((connection = 'connected'), { ok: true })),
      disconnect: async (): Promise<Result> => ((connection = 'disconnected'), { ok: true }),
      close: async () => undefined
    }
    gog.fetchLibrary.mockImplementation(async () => (connection === 'connected' ? [{ id: 'gog:1', store: 'gog', storeGameId: '1', title: 'G', access: 'owned' }] : null))
    extra = [gog]
    accounts = { gog: account }
    const app = await open()
    await app.sync('gog')
    expect(status(await app.getSnapshot(), 'gog').connection).toBe('disconnected')
    expect(await app.connectStore('gog')).toEqual({ ok: true })
    await vi.waitFor(async () => expect((await app.getSnapshot()).games).toMatchObject([{ id: 'gog:1' }]))
    expect(status(await app.getSnapshot(), 'gog').connection).toBe('connected')
    expect(await app.disconnectStore('gog')).toEqual({ ok: true })
    expect((await app.getSnapshot()).games).toEqual([])
    account.connect.mockResolvedValueOnce({ ok: true, note: 'closed' })
    gog.fetchLibrary.mockClear()
    await app.connectStore('gog')
    expect(gog.fetchLibrary).not.toHaveBeenCalled()
  })

  it('updates when games are uninstalled', async () => {
    steam.fetchLibrary.mockResolvedValue([owned('1')])
    steam.scanInstalled.mockResolvedValueOnce([found('1', { installPath: 'C:\\g' }), found('2')])
    const app = await open()
    await app.sync('steam')
    expect((await app.getSnapshot()).games.map((game) => [game.id, game.installed, game.access])).toEqual([
      ['steam:1', true, 'owned'],
      ['steam:2', true, 'local']
    ])
    await app.sync('steam')
    expect((await app.getSnapshot()).games).toEqual([{ ...owned('1'), installed: false, addedAt: time.toISOString() }])
  })

  it('keeps the last good data of a store that fails, and still updates the others', async () => {
    steam.fetchLibrary.mockResolvedValueOnce([owned('1')])
    steam.scanInstalled.mockResolvedValueOnce([found('1')])
    const app = await open()
    await app.sync()
    const before = (await app.getSnapshot()).games

    steam.scanInstalled.mockRejectedValueOnce(new Error('disk busy'))
    steam.fetchLibrary.mockRejectedValueOnce(new Error('answered 503 at https://api.test/?access_token=abc'))
    xbox.fetchLibrary.mockResolvedValue([
      { id: 'xbox:9P', store: 'xbox', storeGameId: '9P', title: 'Hades', access: 'gamepass' }
    ])
    expect((await app.sync()).ok).toBe(false)

    const after = await app.getSnapshot()
    expect(after.games.filter((game) => game.store === 'steam')).toEqual(before)
    expect(after.games.some((game) => game.id === 'xbox:9P')).toBe(true)
    expect(status(after, 'steam').lastError).toMatch(/disk busy.*503/)
    expect(status(after, 'steam').lastError).not.toMatch(/api\.test|abc/)
    expect(status(after, 'xbox').lastError).toBeUndefined()

    steam.fetchLibrary.mockResolvedValue([owned('1')])
    await app.sync('steam')
    expect(status(await app.getSnapshot(), 'steam').lastError).toBeUndefined()
  })

  it('does not treat a missing sign-in as an empty library', async () => {
    steam.fetchLibrary.mockResolvedValueOnce([owned('1')])
    const app = await open()
    await app.sync('steam')
    steam.fetchLibrary.mockResolvedValueOnce(null)
    await app.sync('steam')
    expect((await app.getSnapshot()).games).toHaveLength(1)
    steam.fetchLibrary.mockResolvedValueOnce([])
    await app.sync('steam')
    expect((await app.getSnapshot()).games).toHaveLength(0)
  })

  it('runs one sync for overlapping requests to the same store', async () => {
    const answer = deferred<LibraryGame[]>()
    steam.fetchLibrary.mockReturnValueOnce(answer.promise)
    const app = await open()
    const both = [app.sync('steam'), app.sync('steam')]
    expect(status(await app.getSnapshot(), 'steam').syncing).toBe(true)
    await app.sync('xbox')
    answer.resolve([owned('1')])
    expect(await Promise.all(both)).toEqual([{ ok: true }, { ok: true }])
    expect(steam.fetchLibrary).toHaveBeenCalledTimes(1)
    expect(status(await app.getSnapshot(), 'steam').syncing).toBe(false)
  })

  it('fetches again when settings change during a sync', async () => {
    const answer = deferred<LibraryGame[]>()
    xbox.fetchLibrary.mockReturnValueOnce(answer.promise)
    const app = await open()
    const running = app.sync('xbox')
    await vi.waitFor(() => expect(xbox.fetchLibrary).toHaveBeenCalledTimes(1))
    await app.updateSettings({ market: 'SE' })
    answer.resolve([])
    await running
    await vi.waitFor(() => expect(xbox.fetchLibrary).toHaveBeenCalledTimes(2))
    expect(xbox.fetchLibrary.mock.lastCall?.[0].market).toBe('SE')
    await app.sync('xbox')
  })

  it('leaves out the Game Pass catalogue when it is off, but not its games on this PC', async () => {
    const pass = (id: string): LibraryGame => ({ id: `xbox:${id}`, store: 'xbox', storeGameId: id, title: id, access: 'gamepass' })
    xbox.fetchLibrary.mockResolvedValue([pass('here'), pass('away')])
    xbox.scanInstalled.mockResolvedValue([{ id: 'xbox:here', store: 'xbox', storeGameId: 'here', title: 'here' }])
    const app = await open()
    const ids = async () => (await app.getSnapshot()).games.map(({ id }) => id)
    await app.sync('xbox')
    expect(await ids()).toEqual(['xbox:here', 'xbox:away'])
    await app.updateSettings({ gamePassCatalogue: false })
    expect(await ids()).toEqual(['xbox:here'])
    xbox.fetchLibrary.mockClear()
    await app.sync('xbox')
    await app.updateSettings({ market: 'SE' })
    expect(xbox.fetchLibrary).not.toHaveBeenCalled()
    await app.updateSettings({ gamePassCatalogue: true })
    expect(await ids()).toEqual(['xbox:here', 'xbox:away'])
    await vi.waitFor(() => expect(xbox.fetchLibrary.mock.lastCall?.[0].market).toBe('SE'))
    await app.close()
  })

  it('changes the HDR switches without a sync, and keeps them', async () => {
    const app = await open()
    await app.updateSettings({ hdrOffAfter: false })
    expect(app.currentSettings).toMatchObject({ hdrOffAfter: false })
    expect(xbox.fetchLibrary).not.toHaveBeenCalled()
    await app.close()
    expect((await (await open()).getSnapshot()).settings.hdrOffAfter).toBe(false)
  })

  it('asks for HDR only for games the user chose, shows its state, and closes it before saving ends', async () => {
    const hdr = {
      beforeLaunch: vi.fn(async (_game: unknown, _wanted: boolean) => ({ note: 'A note.', cancel: async () => undefined })),
      answer: async (): Promise<Result> => ({ ok: true }), turnBackOn: async (): Promise<Result> => ({ ok: true }), switchByHand: async (): Promise<Result> => ({ ok: true }), canTurnOn: async () => true, getState: () => ({ mainDisplay: 'off' as const, turnedOn: false }),
      close: vi.fn(async () => undefined)
    }
    steam.scanInstalled.mockResolvedValue([found('1'), found('2')])
    const app = await open(undefined, hdr)
    await app.sync('steam')
    await app.updateGames(['steam:2'], { hdr: true })
    expect(await app.runAction('steam:1', 'play')).toEqual({ ok: true, note: 'A note.' })
    await app.runAction('steam:2', 'play')
    expect(hdr.beforeLaunch.mock.calls.map(([game, wanted]) => [(game as Game).id, wanted])).toEqual([['steam:1', false], ['steam:2', true]])
    await app.createCollection({ name: 'On this PC', automatic: { match: 'all', rules: [{ field: 'installed', is: true }] }, hdr: true })
    await app.updateGames(['steam:2'], { hdr: false })
    await app.runAction('steam:1', 'play')
    await app.runAction('steam:2', 'play')
    expect(hdr.beforeLaunch.mock.calls.slice(2).map(([, wanted]) => wanted)).toEqual([true, false])
    expect((await app.getSnapshot()).hdr).toEqual({ mainDisplay: 'off', turnedOn: false })
    await app.close()
    expect(hdr.close).toHaveBeenCalledOnce()
  })

  it('refuses to turn on HDR when the main monitor lacks it, and changes nothing', async () => {
    let has = true
    const hdr = { beforeLaunch: async () => ({ cancel: async () => undefined }), answer: async (): Promise<Result> => ({ ok: true }), turnBackOn: async (): Promise<Result> => ({ ok: true }), switchByHand: async (): Promise<Result> => ({ ok: true }), canTurnOn: async () => has, getState: () => ({ mainDisplay: 'off' as const, turnedOn: false }), close: async () => undefined }
    const app = await open(undefined, hdr)
    await app.createCollection({ name: 'Old', hdr: true })
    await app.createCollection({ name: 'Plain' })
    await app.updateGames(['steam:1'], { hdr: true })
    has = false
    const refused = { ok: false, error: expect.stringContaining('does not support HDR') as string }
    expect(await app.checkHdr()).toEqual(refused)
    expect(await app.updateGames(['steam:2'], { hdr: true })).toEqual(refused)
    expect(await app.createCollection({ name: 'New', hdr: true })).toEqual(refused)
    expect(await app.updateCollection('Plain', { name: 'Plain', hdr: true })).toEqual(refused)
    const { userData, collections } = await app.getSnapshot()
    expect(userData['steam:2']).toBeUndefined()
    expect(collections).toEqual([{ name: 'Old', hdr: true }, { name: 'Plain' }])
    // What was chosen before can still be changed and turned off.
    expect(await app.updateCollection('old', { name: 'Older', hdr: true })).toEqual({ ok: true })
    expect(await app.updateGames(['steam:1'], { hdr: false })).toEqual({ ok: true })
    await app.close()
  })

  it('passes on the switch for HDR and its answer', async () => {
    const switchByHand = vi.fn(async (on: boolean): Promise<Result> => (on ? { ok: true } : { ok: false, error: 'No.' }))
    const hdr = { beforeLaunch: async () => ({ cancel: async () => undefined }), answer: async (): Promise<Result> => ({ ok: true }), turnBackOn: async (): Promise<Result> => ({ ok: true }), switchByHand, canTurnOn: async () => true, getState: () => ({ mainDisplay: 'off' as const, turnedOn: false }), close: async () => undefined }
    const app = await open(undefined, hdr)
    expect(await app.switchHdr(true)).toEqual({ ok: true })
    expect(await app.switchHdr(false)).toEqual({ ok: false, error: 'No.' })
    await app.close()
  })

  it('never makes HDR wait for a tool, unless the user chose HDR for it', async () => {
    const beforeLaunch = vi.fn(async (_game: unknown, _wanted: boolean) => ({ cancel: async () => undefined }))
    const hdr = { beforeLaunch, answer: async (): Promise<Result> => ({ ok: true }), turnBackOn: async (): Promise<Result> => ({ ok: true }), switchByHand: async (): Promise<Result> => ({ ok: true }), canTurnOn: async () => true, getState: () => ({ mainDisplay: 'on' as const, turnedOn: true }), close: async () => undefined }
    steam.scanInstalled.mockResolvedValue([found('1')])
    const app = await open(undefined, hdr)
    await app.sync('steam')
    await app.updateGames(['steam:1'], { isGame: false })
    expect(await app.runAction('steam:1', 'play')).toEqual({ ok: true })
    expect(beforeLaunch).not.toHaveBeenCalled()
    await app.updateGames(['steam:1'], { hdr: true })
    await app.runAction('steam:1', 'play')
    expect(beforeLaunch.mock.calls.map(([, wanted]) => wanted)).toEqual([true])
    await app.close()
  })

  it('shows counted hours and uses them in rules, without saving them as the store\'s own', async () => {
    const store = openStore(directory)
    await store.playtime.save({ times: { 'steam:1': { ms: 90 * 60_000, lastPlayedAt: '2026-03-01T00:00:00.000Z', since: '2026-02-01T00:00:00.000Z' } }, games: [] })
    const playtime = await PlaytimeCounter.open({ file: store.playtime, settings: () => ({}), programs: { names: async () => [], list: async () => [] } })
    const beforeLaunch = vi.fn(async (_game: unknown, _wanted: boolean) => ({ cancel: async () => undefined }))
    const hdr = { beforeLaunch, answer: async (): Promise<Result> => ({ ok: true }), turnBackOn: async (): Promise<Result> => ({ ok: true }), switchByHand: async (): Promise<Result> => ({ ok: true }), canTurnOn: async () => true, getState: () => ({ mainDisplay: 'off' as const, turnedOn: false }), close: async () => undefined }
    steam.scanInstalled.mockResolvedValue([found('1')])
    const app = await open(undefined, hdr, undefined, playtime)
    await app.sync('steam')
    const snapshot = await app.getSnapshot()
    expect(snapshot.games[0]).toMatchObject({ playtimeMinutes: 90, lastPlayedAt: '2026-03-01T00:00:00.000Z', countedSince: '2026-02-01T00:00:00.000Z' })
    expect(snapshot.countedGames).toBe(1)
    await app.createCollection({ name: 'Long', automatic: { match: 'all', rules: [{ field: 'playtime', is: 'atLeast', minutes: 60 }] }, hdr: true })
    await app.runAction('steam:1', 'play')
    expect(beforeLaunch.mock.calls.map(([, wanted]) => wanted)).toEqual([true])
    expect(await readFile(join(directory, 'library-steam.json'), 'utf8')).not.toMatch(/playtimeMinutes|countedSince/)

    expect(await app.clearPlaytime()).toEqual({ ok: true })
    const after = await app.getSnapshot()
    expect(after.countedGames).toBe(0)
    expect(after.games[0]!.playtimeMinutes).toBeUndefined()
    await app.close()
  })

  it('does not bring back an account that was disconnected during a sync', async () => {
    const answer = deferred<LibraryGame[]>()
    steam.scanInstalled.mockResolvedValue([found('1')])
    steam.fetchLibrary.mockReturnValueOnce(answer.promise)
    const app = await open()
    const running = app.sync('steam')
    await vi.waitFor(() => expect(steam.fetchLibrary).toHaveBeenCalled())
    expect(await app.disconnectSteam()).toEqual({ ok: true })
    answer.resolve([owned('1'), owned('2')])
    await running
    expect((await app.getSnapshot()).games.map((game) => [game.id, game.access])).toEqual([['steam:1', 'local']])
  })

  it('tells the user when a damaged save file was set aside', async () => {
    const intact = await open()
    expect((await intact.getSnapshot()).notices).toBeUndefined()
    await writeFile(join(directory, 'user-data.json'), 'nonsense')
    await writeFile(join(directory, 'gamepass-catalogue.json'), 'nonsense')
    const { notices } = await (await open()).getSnapshot()
    expect(notices).toEqual([expect.stringMatching(/favourites.* was damaged/)])
  })

  it('leaves favourites and collections alone, even for games that disappear', async () => {
    steam.fetchLibrary.mockResolvedValueOnce([owned('1')])
    const app = await open()
    await app.sync('steam')
    await Promise.all([
      app.createCollection({ name: 'RPG' }),
      app.updateGames(['steam:1'], { favourite: true }),
      app.updateGames(['steam:1'], { addToCollections: ['RPG'] })
    ])
    const saved = await readFile(join(directory, 'user-data.json'), 'utf8')
    steam.fetchLibrary.mockResolvedValueOnce([])
    await app.sync('steam')
    expect((await app.getSnapshot()).userData).toEqual({ 'steam:1': { favourite: true, collections: ['RPG'] } })
    expect(await readFile(join(directory, 'user-data.json'), 'utf8')).toBe(saved)
  })

  it('gives games from a first sync one time, and later games their own', async () => {
    const answer = deferred<LibraryGame[]>()
    steam.scanInstalled.mockResolvedValue([found('2')])
    steam.fetchLibrary.mockReturnValueOnce(answer.promise)
    const app = await open()
    const first = app.sync('steam')
    await vi.waitFor(async () => expect((await app.getSnapshot()).games).toHaveLength(1))
    time = new Date('2026-01-02T00:00:00Z')
    answer.resolve([owned('1'), owned('2')])
    await first
    steam.fetchLibrary.mockResolvedValue([owned('1'), owned('2'), owned('3')])
    await app.sync('steam')
    expect(await addedAt(app)).toEqual({ 'steam:1': '2026-01-01', 'steam:2': '2026-01-01', 'steam:3': '2026-01-02' })
  })

  it('remembers when a game was first seen while it is missing, disconnected or after a restart', async () => {
    steam.fetchLibrary.mockResolvedValue([owned('1')])
    const app = await open()
    await app.sync('steam')
    time = new Date('2026-03-01T00:00:00Z')
    steam.fetchLibrary.mockResolvedValueOnce([])
    await app.sync('steam')
    expect(await addedAt(app)).toEqual({})
    await app.sync('steam')
    expect(await addedAt(app)).toEqual({ 'steam:1': '2026-01-01' })
    await app.disconnectSteam()
    expect(await addedAt(app)).toEqual({})
    await app.setSteamApiKey('key')
    await app.sync('steam')
    await app.close()
    expect(await addedAt(await open())).toEqual({ 'steam:1': '2026-01-01' })
  })

  it('loads data from earlier versions and dates its games by their last sync', async () => {
    const data = { library: [owned('1')], installed: [found('1')], launcherInstalled: true, lastSyncAt: '2025-12-01T00:00:00.000Z' }
    await writeFile(join(directory, 'library-steam.json'), JSON.stringify(data))
    const app = await open()
    expect((await app.getSnapshot()).notices).toBeUndefined()
    expect(await addedAt(app)).toEqual({ 'steam:1': '2025-12-01' })
    steam.fetchLibrary.mockResolvedValue([owned('1'), owned('2')])
    await app.sync('steam')
    expect(await addedAt(app)).toEqual({ 'steam:1': '2025-12-01', 'steam:2': '2026-01-01' })
  })

  it('keeps known genres, player modes and indie when a later sync could not get them', async () => {
    steam.fetchLibrary.mockResolvedValueOnce([owned('1', { genres: ['Action'], modes: ['single'], vr: 'only', indie: false }), owned('2', { genres: ['Puzzle'], indie: false })])
    steam.fetchLibrary.mockResolvedValueOnce([owned('1'), owned('2', { genres: ['Racing'], indie: true })])
    const app = await open()
    await app.sync('steam')
    await app.sync('steam')
    expect((await app.getSnapshot()).games.map(({ genres, modes, vr, indie }) => [genres, modes, indie, ...(vr ? [vr] : [])])).toEqual([[['Action'], ['single'], false, 'only'], [['Racing'], undefined, true]])
  })

  it('adds details looked up after a sync, without saving them as the store\'s own', async () => {
    const lookup = { fill: vi.fn((games: Game[]) => games.map((game) => ({ ...game, indie: true }))), lookUp: vi.fn(async () => undefined), close: vi.fn() }
    steam.fetchLibrary.mockResolvedValue([owned('1')])
    const app = await open(lookup)
    await app.sync('steam')
    expect(lookup.lookUp).toHaveBeenCalledWith([expect.not.objectContaining({ indie: true })])
    const listener = vi.fn()
    app.onSnapshot(listener)
    app.refresh()
    expect(listener.mock.lastCall![0].games[0].indie).toBe(true)
    await app.close()
    expect(lookup.close).toHaveBeenCalled()
    expect(await readFile(join(directory, 'library-steam.json'), 'utf8')).not.toContain('indie')
  })

  it('looks up lengths with the details from Steam, again when those are complete, and when the switch goes on', async () => {
    const lookup = { fill: (games: Game[]) => games.map((game): Game => ({ ...game, modes: ['single'] })), lookUp: async () => undefined, close: vi.fn() }
    const lengths = { fill: (games: Game[]) => games.map((game) => ({ ...game, length: { low: 1, middle: 2, high: 3 } })), lookUp: vi.fn(async (_games: Game[]) => undefined), close: vi.fn() }
    steam.fetchLibrary.mockResolvedValue([owned('1')])
    const app = await open(lookup, undefined, lengths)
    await app.sync('steam')
    expect(lengths.lookUp).toHaveBeenCalledTimes(2)
    expect(lengths.lookUp).toHaveBeenCalledWith([expect.objectContaining({ modes: ['single'] })])
    expect((await app.getSnapshot()).games[0]).toMatchObject({ modes: ['single'], length: { middle: 2 } })
    await app.updateSettings({ gameLengths: false })
    expect(lengths.lookUp).toHaveBeenCalledTimes(2)
    await app.updateSettings({ gameLengths: true })
    expect(lengths.lookUp).toHaveBeenCalledTimes(3)
    await app.close()
    expect(lengths.close).toHaveBeenCalled()
    expect(await readFile(join(directory, 'library-steam.json'), 'utf8')).not.toContain('length')
  })

  it("reads Epic's list again when the launcher changes its files", async () => {
    await open()
    settled('epic')
    settled('steam')
    await vi.waitFor(() => expect(epic.fetchLibrary).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(steam.scanInstalled).toHaveBeenCalledTimes(1))
    expect(steam.fetchLibrary).not.toHaveBeenCalled()
  })

  it("opens only Steam's own key page, and syncs after a key was added", async () => {
    const app = await open()
    expect(await app.openSteamKeyPage()).toEqual({ ok: true })
    expect(openUri.mock.calls).toEqual([['https://steamcommunity.com/dev/apikey']])
    steamKey.setKey.mockResolvedValueOnce({ ok: false, error: 'No.' })
    expect(await app.setSteamApiKey('bad')).toEqual({ ok: false, error: 'No.' })
    expect(steam.fetchLibrary).not.toHaveBeenCalled()
    await app.setSteamApiKey('good')
    await vi.waitFor(() => expect(steam.fetchLibrary).toHaveBeenCalledTimes(1))
  })

  it.each([
    ['a supported region', 'SE', 'SE'],
    ['a supported region of Central America', 'GT', 'GT'],
    ['a region without Game Pass', 'AQ', 'US'],
    ['no region', undefined, 'US']
  ])('starts with %s on the first run, and never chooses again', async (_name, windows, market) => {
    region = windows
    expect((await (await open()).getSnapshot()).settings.market).toBe(market)
    region = 'DE'
    expect((await (await open()).getSnapshot()).settings.market).toBe(market)
  })

  it('takes a region without Game Pass for prices only', async () => {
    region = 'DO'
    expect((await (await open()).getSnapshot()).settings).toMatchObject({ market: 'US', deals: { market: 'DO' } })
  })

  it('leaves the region alone when an earlier version already ran', async () => {
    region = 'SE'
    await writeFile(join(directory, 'library-xbox.json'), JSON.stringify({ library: null, installed: [], launcherInstalled: true }))
    expect((await (await open()).getSnapshot()).settings.market).toBe('US')
  })

  it('puts right a region that an earlier version did not know, once', async () => {
    region = 'GT'
    await writeFile(join(directory, 'settings.json'), JSON.stringify({ market: 'US', language: 'en-us' }))
    const app = await open()
    expect((await app.getSnapshot()).settings.market).toBe('GT')
    await app.updateSettings({ market: 'US' })
    expect((await (await open()).getSnapshot()).settings.market).toBe('US')
  })

  it.each([[{ market: 'US' }, 'SE', 'US'], [{ market: 'DE' }, 'GT', 'DE'], [{ market: 'US', deals: { market: 'MX' } }, 'GT', 'US']])('keeps a region that the user could have chosen: %o', async (saved, windows, market) => {
    region = windows
    await writeFile(join(directory, 'settings.json'), JSON.stringify({ language: 'en-us', ...saved }))
    expect((await (await open()).getSnapshot()).settings.market).toBe(market)
  })

  it('tells listeners about changes until they unsubscribe', async () => {
    const app = await open()
    const seen: LibrarySnapshot[] = []
    const stop = app.onSnapshot((snapshot) => seen.push(snapshot))
    await app.updateGames(['steam:1'], { hidden: true })
    expect(seen.at(-1)?.userData).toEqual({ 'steam:1': { hidden: true } })
    stop()
    const count = seen.length
    await app.updateGames(['steam:1'], { hidden: false })
    expect(seen).toHaveLength(count)
  })
})

describe('watching launcher files', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  function watching(paths: string[]) {
    const existing = new Set(paths)
    const handlers = new Map<string, { change: () => void; gone: () => void }>()
    const settled: SyncedStore[] = []
    const watcher = new LauncherWatcher(
      (store) => settled.push(store),
      (path, change, gone) => {
        if (!existing.has(path)) throw new Error('missing')
        handlers.set(path, { change, gone })
        return { close: () => void handlers.delete(path) }
      }
    )
    return { existing, handlers, settled, watcher }
  }

  it('asks for one rescan after a burst, and not forever later when changes never stop', async () => {
    const { handlers, settled, watcher } = watching(['a'])
    const provider = fakeProvider('steam')
    provider.watchPaths.mockResolvedValue(['a'])
    await watcher.refresh(provider)
    for (let i = 0; i < 5; i++) handlers.get('a')!.change()
    expect(settled).toEqual([])
    vi.advanceTimersByTime(2_000)
    expect(settled).toEqual(['steam'])
    for (let ms = 0; ms < 11_000; ms += 500) {
      handlers.get('a')!.change()
      vi.advanceTimersByTime(500)
    }
    expect(settled).toEqual(['steam', 'steam'])
    watcher.close()
    expect(handlers.size).toBe(0)
  })

  it('skips missing paths, picks them up later, and survives a removed folder', async () => {
    const { existing, handlers, settled, watcher } = watching(['a'])
    const provider = fakeProvider('steam')
    provider.watchPaths.mockResolvedValue(['a', 'b'])
    await watcher.refresh(provider)
    expect([...handlers.keys()]).toEqual(['a'])
    handlers.get('a')!.gone()
    vi.advanceTimersByTime(2_000)
    expect(settled).toEqual(['steam'])
    existing.add('b')
    await watcher.refresh(provider)
    expect([...handlers.keys()].sort()).toEqual(['a', 'b'])
    watcher.close()
  })
})

describe('watching real files', () => {
  it('sees a file being replaced again and again, and ignores what happens deeper in a folder', async () => {
    const root = await mkdtemp(join(tmpdir(), 'game-library-'))
    const file = join(root, 'list.jsonl')
    await writeFile(file, 'a')
    await mkdir(join(root, 'games', 'One'), { recursive: true })
    const onFile = vi.fn()
    const onFolder = vi.fn()
    const watchers = [watchPath(file, onFile, onFile), watchPath(join(root, 'games'), onFolder, onFolder)]
    try {
      for (const content of ['b', 'c']) {
        onFile.mockClear()
        await writeFile(`${file}.new`, content)
        await rename(`${file}.new`, file)
        await vi.waitFor(() => expect(onFile).toHaveBeenCalled())
      }
      await writeFile(join(root, 'games', 'One', 'save.dat'), 'x')
      await new Promise((resolve) => setTimeout(resolve, 300))
      const deep = onFolder.mock.calls.filter(([, name]) => name !== 'One')
      expect(deep).toEqual([])
      await mkdir(join(root, 'games', 'Two'))
      await vi.waitFor(() => expect(onFolder.mock.calls.some(([, name]) => name === 'Two')).toBe(true))
    } finally {
      for (const watcher of watchers) watcher.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
