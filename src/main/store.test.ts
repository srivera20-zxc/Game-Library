import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_OVERLAY, layoutOf } from '../shared/overlay'
import { DEFAULT_SETTINGS, emptyStoreData, openStore, removeOldFiles, type StoreData } from './store'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'game-library-'))
})
afterEach(() => rm(directory, { recursive: true, force: true }))

const steamData: StoreData = {
  library: [{ id: 'steam:570', store: 'steam', storeGameId: '570', title: 'Dota 2', access: 'owned' }],
  installed: [{ id: 'steam:20', store: 'steam', storeGameId: '20', title: 'Quiet Harbour', neverPlayed: true, kind: 'extra' }],
  launcherInstalled: true,
  lastSyncAt: '2026-01-01T00:00:00.000Z'
}

describe('saved data', () => {
  it('deletes what the old price history left, and nothing else', async () => {
    const names = ['price-history.json', 'price-charts.json', 'sign-in-itad.bin', 'sign-in-steam.bin', 'my-price-history.json']
    await Promise.all(names.map((name) => writeFile(join(directory, name), '{}')))
    await removeOldFiles(directory)
    expect((await readdir(directory)).sort()).toEqual(['my-price-history.json', 'sign-in-steam.bin'])
    await removeOldFiles(directory)
    await removeOldFiles(join(directory, 'missing'))
  })

  it('still loads settings of a version that kept prices', async () => {
    await writeFile(join(directory, 'settings.json'), JSON.stringify({ ...DEFAULT_SETTINGS, deals: { market: 'SE', keepPrices: false } }))
    expect((await openStore(directory).settings.load()).deals).toEqual({ market: 'SE' })
  })

  it('starts empty when nothing has been saved', async () => {
    const store = openStore(directory)
    expect(await store.library.steam.load()).toEqual(emptyStoreData())
    expect(await store.userData.load()).toEqual({ games: {}, collections: [] })
    expect(await store.settings.load()).toEqual(DEFAULT_SETTINGS)
    expect(await readdir(directory)).toEqual([])
  })

  it('comes back after a restart', async () => {
    const store = openStore(join(directory, 'new', 'folder'))
    await store.library.steam.save(steamData)
    const mine = { games: { 'steam:570': { favourite: true, collections: ['MOBA'] } }, collections: [{ name: 'MOBA' }, { name: 'Empty' }] }
    await store.userData.save(mine)
    await store.settings.save({ market: 'SE', language: 'sv-se', hdrOffAfter: false, gameLengths: false, animatedArt: false, focusMode: true, focusShortcut: 'F8', focusApps: [{ file: 'discord.exe', name: 'Discord' }], focusFade: false, controller: false, theme: 'plum', accent: 'blue' })

    const reopened = openStore(join(directory, 'new', 'folder'))
    expect(await reopened.library.steam.load()).toEqual(steamData)
    expect(await reopened.userData.load()).toEqual(mine)
    expect(await reopened.settings.load()).toEqual({ market: 'SE', language: 'sv-se', hdrOffAfter: false, gameLengths: false, animatedArt: false, focusMode: true, focusShortcut: 'F8', focusApps: [{ file: 'discord.exe', name: 'Discord' }], focusFade: false, controller: false, theme: 'plum', accent: 'blue' })
  })

  it('keeps the tray switches', async () => {
    const chosen = { ...DEFAULT_SETTINGS, startInTray: false, closeToTray: false, minimiseToTray: true, overlayOn: true, checkUpdates: false, gamePassCatalogue: false, hasGamePass: true }
    await openStore(directory).settings.save(chosen)
    expect(await openStore(directory).settings.load()).toEqual(chosen)
  })

  it('keeps the cover animation, and goes back to the default for one it does not know', async () => {
    await openStore(directory).settings.save({ ...DEFAULT_SETTINGS, coverEffect: 'tilt' })
    expect(await openStore(directory).settings.load()).toEqual({ ...DEFAULT_SETTINGS, coverEffect: 'tilt' })
    await writeFile(join(directory, 'settings.json'), JSON.stringify({ ...DEFAULT_SETTINGS, coverEffect: 'foil' }))
    expect(await openStore(directory).settings.load()).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps the good layouts and the other settings when one layout is broken', async () => {
    const good = { id: 'a', name: 'A', config: layoutOf(DEFAULT_OVERLAY) }
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'settings.json'), JSON.stringify({ ...DEFAULT_SETTINGS, theme: 'plum', overlayLayouts: [{ ...good, id: 'b', config: { spot: 'moon' } }, good] }))
    expect(await openStore(directory).settings.load()).toEqual({ ...DEFAULT_SETTINGS, theme: 'plum', overlayLayouts: [good] })
  })

  it('remembers which layout is in use, and does without', async () => {
    const chosen = { ...DEFAULT_SETTINGS, overlay: DEFAULT_OVERLAY, overlayLayouts: [{ id: 'a', name: 'A', config: layoutOf(DEFAULT_OVERLAY) }] }
    const { settings } = openStore(directory)
    for (const one of [{ ...chosen, overlayLayout: 'a' }, chosen]) {
      await settings.save(one)
      expect(await openStore(directory).settings.load()).toEqual(one)
    }
    await writeFile(join(directory, 'settings.json'), JSON.stringify({ ...chosen, overlayLayout: 5 }))
    expect(await openStore(directory).settings.load()).toEqual(chosen)
  })

  it('keeps the playtime switch and the counted hours, and says so when those were damaged', async () => {
    const store = openStore(directory)
    await store.settings.save({ ...DEFAULT_SETTINGS, countPlaytime: false })
    const counted = { times: { 'xbox:A': { ms: 5, lastPlayedAt: '2026-01-01T00:00:00.000Z' } }, games: [] }
    await store.playtime.save(counted)
    expect((await openStore(directory).settings.load()).countPlaytime).toBe(false)
    expect(await openStore(directory).playtime.load()).toEqual(counted)
    await writeFile(join(directory, 'playtime.json'), '{')
    const damaged = openStore(directory)
    await damaged.playtime.load()
    expect(damaged.notices().join()).toContain('hours that this app counted')
  })

  it('keeps the last of many overlapping saves and leaves no temporary files', async () => {
    const { userData } = openStore(directory)
    const saves = Array.from({ length: 25 }, (_, i) => userData.save({ games: {}, collections: [{ name: `c${i}` }] }))
    await Promise.all(saves)
    expect(await readdir(directory)).toEqual(['user-data.json'])
    expect(await openStore(directory).userData.load()).toEqual({ games: {}, collections: [{ name: 'c24' }] })
  })

  it.each(['', ',"hdrOnPlay":true', ',"theme":"sepia","accent":7'])('reads settings from earlier versions: %s', async (more) => {
    const path = join(directory, 'settings.json')
    await writeFile(path, `{"market":"SE","language":"sv-se"${more}}`)
    const store = openStore(directory)
    expect(await store.settings.load()).toEqual({ market: 'SE', language: 'sv-se', hdrOffAfter: true, gameLengths: true })
    expect(store.notices()).toEqual([])
    expect(await readdir(directory)).toEqual(['settings.json'])
  })

  it('ignores a half-written temporary file from a crash', async () => {
    const mine = { games: { 'steam:1': { hidden: true } }, collections: [] }
    await openStore(directory).userData.save(mine)
    await writeFile(join(directory, 'user-data.json.tmp'), '{"steam:1":{"hid')
    expect(await openStore(directory).userData.load()).toEqual(mine)
  })

  it.each([
    ['cut off', '{"steam:1":{"favourite":tr'],
    ['the wrong shape', '{"steam:1":{"favourite":"yes"}}'],
    ['a list', '[]'],
    ['empty', '']
  ])('sets aside a file that is %s, then saves normally', async (_name, content) => {
    await writeFile(join(directory, 'user-data.json'), content)
    const { userData } = openStore(directory)
    expect(await userData.load()).toEqual({ games: {}, collections: [] })

    await userData.save({ games: { 'steam:2': { favourite: true } }, collections: [] })
    const files = await readdir(directory)
    const backup = files.find((name) => name.includes('.corrupt-'))
    expect(files).toHaveLength(2)
    expect(await readFile(join(directory, backup!), 'utf8')).toBe(content)
  })

  it('keeps other stores when one library file is damaged', async () => {
    const store = openStore(directory)
    await store.library.steam.save(steamData)
    await writeFile(join(directory, 'library-epic.json'), 'nonsense')
    const reopened = openStore(directory)
    expect(await reopened.library.epic.load()).toEqual(emptyStoreData())
    expect(await reopened.library.steam.load()).toEqual(steamData)
  })

  it('reports a failed save and recovers on the next one', async () => {
    const { settings } = openStore(directory)
    const blocker = join(directory, 'settings.json.tmp')
    await mkdir(blocker)
    await expect(settings.save(DEFAULT_SETTINGS)).rejects.toThrow()
    await rm(blocker, { recursive: true })
    await settings.save({ ...DEFAULT_SETTINGS, market: 'GB', language: 'en-gb' })
    expect(await openStore(directory).settings.load()).toEqual({ ...DEFAULT_SETTINGS, market: 'GB', language: 'en-gb' })
  })
})
