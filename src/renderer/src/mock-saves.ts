import { surplusOf, USUAL_IGNORE, type Backup, type BackupInside, type RestorePlan, type SaveGame, type SavePlace, type SavesState } from '../../shared/saves'
import type { Game, LibraryApi, LibrarySnapshot, Result } from '../../shared/types'
import type { SavesApi } from './saves'

/** Sample saves for the Saves page. `?saves=`: `first`, `none`, `looking`, `waiting`, `working`, `failed`, `gone`, `old`, `over`, `off`, `stuck`, `cloud`, `refused`, `same`, `ask` or `many`. */

const KB = 1024
const MB = 1024 ** 2
const HOUR = 3_600_000
const id = (n: number): string => String(n).padStart(12, '0')
const HOME = 'C:\\Users\\Sample'
const place = (n: number, path: string, from: SavePlace['from'], files: number, bytes: number, more: Partial<SavePlace> = {}): SavePlace => ({ id: id(n), label: path.split('\\').at(-1)!, path, is: 'folder', from, on: true, files, bytes, changedAt: Date.now() - 5 * HOUR, ...more })
const FILES = ['autosave.sav', 'profile.dat', 'settings.ini', 'slot1.sav', 'slot2.sav', 'slot3.sav', 'pictures\\slot1.png', 'pictures\\slot2.png', 'pictures\\slot3.png', 'world\\harbour.dat', 'world\\island.dat', 'world\\weather.dat']

/** Only so much that the page can show both answers. The app itself checks far more. */
const looksWrong = (path: string): Result | undefined => (/^"?(?:[a-z]:[\\/]|%)/i.test(path.trim()) ? undefined : { ok: false, error: path.startsWith('\\\\') ? 'The app does not open the path of a server, because Windows can send your sign-in there. Enter a path on a drive.' : 'Enter a full path that starts with a drive, for example C:\\Games\\Saves.' })

type Api = SavesApi & Pick<LibraryApi, 'checkSaves'>

export function mockSaves(mode: string | null, get: () => LibrarySnapshot, update: (patch: Partial<LibrarySnapshot>) => void): Api {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const OK: Result = { ok: true }
  const now = Date.now()
  let state: SavesState | undefined

  const first = (): SavesState => {
    const installed = get().games.filter((game) => game.installed && game.store !== 'emulator').sort((a, b) => a.title.localeCompare(b.title))
    const emulated = get().games.filter((game) => game.installed && game.store === 'emulator')
    const some = mode !== 'none'
    const games = installed.map((game, i): SaveGame => {
      const base = { id: game.id, title: game.title, installed: true, on: i !== 5 }
      if (!some) return { ...base, places: [] }
      const roaming = `${HOME}\\AppData\\Roaming\\${game.title.replace(/[\\/:*?"<>|]/g, '')}`
      if (i === 0) return { ...base, places: [place(1, roaming, 'name', 12, 4.2 * MB), place(2, `${HOME}\\Documents\\My slots`, 'own', 3, 90 * KB, { label: 'Old slots' }), place(3, `D:\\Games\\Sample\\Screens`, 'game', 21_000, 3100 * MB, { on: false, problem: 'large' })], changed: true }
      if (i === 1) return { ...base, places: [place(4, `C:\\Program Files (x86)\\Steam\\userdata\\1\\10\\remote`, 'steam', 4, 220 * KB, { label: 'Steam Cloud' })] }
      if (i === 2) return { ...base, places: [place(5, roaming, 'known', 31, 48 * MB)], failed: 'The saves kept changing while they were copied. Try again.' }
      if (i === 3) return { ...base, places: [place(6, `${HOME}\\AppData\\Local\\Packages\\Sample\\wgs`, 'xbox', 9, 1.4 * MB, { label: 'Xbox app' })] }
      if (i === 4) return { ...base, places: [place(7, `${HOME}\\AppData\\LocalLow\\Maker\\Sample`, 'engine', 5, 60 * KB), place(8, 'HKCU\\Software\\Maker\\Sample', 'registry', 1, 2 * KB, { is: 'registry', label: 'Registry' })], changed: true }
      if (i === 6) return { ...base, places: [], online: true }
      if (i % 3 === 0) return { ...base, places: [] }
      return { ...base, places: [place(100 + i, roaming, 'name', i, i * 300 * KB)], ...(i % 5 === 0 && { changed: true as const }) }
    })
    const shared: SaveGame[] = some && emulated.length > 0 ? [{ id: 'other:saves-000000000001', title: 'PCSX2 saves', installed: true, on: true, places: [place(50, 'D:\\Emulators\\PCSX2\\memcards', 'emulator', 2, 16 * MB)], shared: { games: 4 } }] : []
    const backups: Backup[] = []
    let n = 1000
    const add = (game: Pick<Game, 'id' | 'title'>, ago: number, more: Partial<Backup> = {}): void => void backups.push({ id: id(n++), gameId: game.id, title: game.title, at: now - ago * HOUR, kind: 'auto', files: 12, bytes: 1.9 * MB, ...more })
    if (some && mode !== 'first') {
      const [a, b, , d, e] = installed
      add(a!, 6, { bytes: 2.1 * MB })
      add(a!, 27, { kind: 'before' })
      add(a!, 28, { kind: 'hand', note: 'Before the last boss, with all lanterns', pinned: true })
      add(a!, 54, { files: 11, missed: 1 })
      add(a!, 200, { online: true, bytes: 1.8 * MB, files: undefined! })
      add(a!, 400, { damaged: 'This backup is damaged or not complete.', files: undefined! })
      add(b!, 3, { files: 4, bytes: 88 * KB })
      add(d!, 30, { files: 9, bytes: 700 * KB })
      add(e!, 80, { files: 6, bytes: 24 * KB })
      installed.slice(7, 24).forEach((game, i) => { if ((i + 7) % 3 !== 0) add(game, 20 + i * 9, { bytes: (i + 1) * 210 * KB, files: i + 7 }) })
      if (mode === 'many') for (const game of [a!, b!, d!]) for (let i = 1; i < 12; i++) add(game, 24 * i + 9, { bytes: (20 - i) * 10 * MB })
      if (shared[0]) add(shared[0], 50, { files: 2, bytes: 5 * MB })
      add({ id: 'gog:gone', title: 'Paper Lighthouse' }, 900, { files: 3, bytes: 40 * KB })
      for (const one of backups) if (one.files === undefined) delete one.files
    }
    return {
      seen: mode !== 'first', on: mode !== 'off', keep: mode === 'many' ? 25 : 10, limitGb: mode === 'over' ? 1 : 10, emulated: true, ignore: [...USUAL_IGNORE],
      folder: { path: mode === 'cloud' ? 'D:\\OneDrive\\Game Library Saves' : mode === 'gone' ? 'E:\\Backups\\Game Library Saves' : `${HOME}\\Game Library Saves`, usual: mode !== 'cloud' && mode !== 'gone', standing: mode === 'gone' ? 'gone' : mode === 'first' ? 'new' : 'ready', freeBytes: 212 * 1024 * MB, ...(mode === 'cloud' && { cloud: 'OneDrive' }) },
      ...(mode === 'old' && { old: { path: `${HOME}\\Game Library Saves`, backups: 34 } }),
      games: [...shared, ...games], backups: mode === 'gone' ? [] : backups.sort((x, y) => y.at - x.at), bytes: 0, ...(mode === 'over' && { over: true as const }),
      ...((mode === 'looking' || mode === 'waiting') && { looking: { left: 21, ...(mode === 'waiting' && { waiting: true as const }) } }),
      ...(mode === 'working' && { work: { for: 'backup' as const, title: installed[0]!.title, done: 5, total: 12, stops: true as const } }),
      ...(mode === 'stuck' && { stuck: { gameId: installed[0]!.id, title: installed[0]!.title, text: 'The app could not put back what was there, because another program uses the files. Close it and try again.' } })
    }
  }
  const show = (next: Partial<SavesState>): void => {
    state = { ...(state ?? first()), ...next }
    state.bytes = mode === 'over' ? 1300 * MB : state.backups.reduce((sum, { bytes }) => sum + bytes, 0)
    update({ saves: state })
  }
  const patchGame = (gameId: string, change: (game: SaveGame) => SaveGame): void => show({ games: state!.games.map((game) => (game.id === gameId ? change(game) : game)) })
  const placesOf = (gameId: string) => (state!.games.find((game) => game.id === gameId)?.places ?? []).filter(({ on, files }) => on && files > 0).map(({ label, is, from, files, bytes, path }) => ({ label, is, from, files, bytes, was: path.replace(`${HOME}\\AppData\\Roaming`, '%AppData%').replace(`${HOME}\\Documents`, '%Documents%').replace(`${HOME}\\AppData\\LocalLow`, '%LocalLow%'), to: path }))
  const plan = (backup: Backup, picked = false): RestorePlan => {
    const places = placesOf(backup.gameId).map(({ to, ...one }, i) => (one.from === 'xbox' || one.is === 'registry' ? { ...one, state: 'never' as const } : mode === 'ask' && i === 0 && !picked ? { ...one, state: 'ask' as const } : { ...one, state: 'ready' as const, to }))
    const files: RestorePlan['files'] = mode === 'same' || !places.some((one) => one.state === 'ready') ? [] : FILES.slice(0, 7).map((path, i) => ({ place: 0, path, state: i === 6 ? 'new' : i === 5 ? 'extra' : 'replace' }))
    const count = (wanted: string): number => files.filter((one) => one.state === wanted).length
    return { token: id(1), backup: backup.id, gameId: backup.gameId, title: backup.title, at: backup.at, places, files, count: { new: count('new'), replace: count('replace'), extra: count('extra'), same: 6 }, changedAt: now - 5 * HOUR, missed: backup.missed ?? 0, ...(backup.gameId.startsWith('steam:') && { steam: true as const }), ...(backup.gameId.startsWith('other:saves-') && { shared: true as const }) }
  }
  const work = async (title: string, what: NonNullable<SavesState['work']>['for'], total = 12): Promise<void> => {
    for (let done = 0; done < total; done += 3) {
      show({ work: { for: what, title, done, total, ...(what === 'backup' && { stops: true as const }) } })
      await wait(120)
    }
    delete state!.work
  }

  return {
    async checkSaves() {
      await wait(150)
      if (mode === 'failed') return { ok: false, error: 'This is not available on this PC.' }
      show({})
      return OK
    },
    async backUpSaves(gameIds, note) {
      if (mode === 'refused') return { ok: false, error: 'A game is open. Close it first.' }
      const games = state!.games.filter((game) => (gameIds ? gameIds.includes(game.id) : game.on) && game.places.some(({ on, files }) => on && files > 0))
      for (const game of games) {
        await work(game.title, 'backup', gameIds?.length === 1 ? 12 : 3)
        show({ seen: true, games: state!.games.map(({ changed: _, failed: _f, ...one }) => (one.id === game.id ? one : { ...one, ...(_ && { changed: _ }), ...(_f && { failed: _f }) })), backups: [{ id: id(Math.floor(Math.random() * 1e11)), gameId: game.id, title: game.title, at: Date.now(), kind: 'hand', files: 12, bytes: 2 * MB, ...(note && { note }) }, ...state!.backups] })
      }
      return { ok: true, note: games.length === 1 ? `The saves of ${games[0]!.title} are backed up.` : `The saves of ${games.length} games are backed up.` }
    },
    stopSaves: async () => OK,
    async changeSaves(change) {
      if (change.do === 'seen') show({ seen: true })
      else if (change.do === 'on') show({ on: change.on, seen: true })
      else if (change.do === 'emulated') show({ emulated: change.on })
      else if (change.do === 'keep' || change.do === 'limit') {
        const { keep, limitGb } = state!
        const choice = change.do === 'keep' ? { keep: change.to, limitGb } : { keep, limitGb: change.to }
        const going = new Set(surplusOf(state!.backups, choice))
        show({ ...choice, backups: state!.backups.filter((one) => !going.has(one)) })
      }
      else if (change.do === 'ignore') show({ ignore: change.patterns })
      else if (change.do === 'usualFolder') show({ folder: { ...state!.folder, path: `${HOME}\\Game Library Saves`, usual: true } })
      else if (change.do === 'game') patchGame(change.id, (game) => ({ ...game, on: change.on }))
      else if (change.do === 'place') patchGame(change.id, (game) => ({ ...game, places: game.places.map((one) => (one.id === change.place ? { ...one, on: change.on } : one)) }))
      else if (change.do === 'label') patchGame(change.id, (game) => ({ ...game, places: game.places.map((one) => (one.id === change.place ? { ...one, label: change.label || one.path.split('\\').at(-1)! } : one)) }))
      else if (change.do === 'dropPlace') patchGame(change.id, (game) => ({ ...game, places: game.places.filter((one) => one.id !== change.place) }))
      else if (change.do === 'note') show({ backups: state!.backups.map(({ note, ...one }) => (one.id === change.backup ? { ...one, ...(change.note && { note: change.note }) } : { ...one, ...(note && { note }) })) })
      else if (change.do === 'pin') show({ backups: state!.backups.map(({ pinned: _, ...one }) => (one.id === change.backup ? { ...one, ...(change.on && { pinned: true as const }) } : { ...one, ..._ && { pinned: _ } })) })
      else {
        delete state!.stuck
        delete state!.old
        show({})
      }
      return OK
    },
    async pickSavePlace(gameId, choice) {
      const wrong = typeof choice === 'object' && looksWrong(choice.path)
      if (wrong) return wrong
      const is = typeof choice === 'object' ? 'folder' : choice
      patchGame(gameId, (game) => ({ ...game, places: [place(Math.floor(Math.random() * 1e11), `${HOME}\\Documents\\${is === 'file' ? 'progress.sav' : 'More slots'}`, 'own', is === 'file' ? 1 : 4, 40 * KB, { is }), ...game.places] }))
      return { ok: true, note: 'Added.' }
    },
    async pickSavesFolder(typed) {
      const wrong = typed !== undefined && looksWrong(typed)
      if (wrong) return wrong
      if (mode === 'refused') return { ok: false, error: 'This folder belongs to a game. Choose another one.' }
      show({ folder: { path: 'D:\\OneDrive\\Game Library Saves', usual: false, standing: 'ready', freeBytes: 800 * 1024 * MB, cloud: 'OneDrive' } })
      return { ok: true, note: 'Backups go to this folder now.' }
    },
    addBackupFile: async () => ({ ok: false, error: 'This file is not a backup from Game Library.' }),
    async removeBackups(ids) {
      show({ backups: state!.backups.filter((one) => !ids.includes(one.id)) })
      return OK
    },
    async readBackup(backupId) {
      const backup = state!.backups.find((one) => one.id === backupId)!
      await wait(backup.online ? 3000 : 150)
      if (backup.online) return { ok: false, error: 'The backup did not arrive from the cloud. Check that its app is open and you are online, then try again.' }
      const inside: BackupInside = { id: backupId, ...(backup.note && { note: backup.note }), places: placesOf(backup.gameId), files: FILES.map((path, i) => ({ place: 0, path, bytes: (i + 1) * 130 * KB })), total: 12, missed: backup.missed ? ['world\\harbour.dat'] : [], left: 7 }
      return { ok: true, inside }
    },
    async planRestore(backupId) {
      const backup = state!.backups.find((one) => one.id === backupId)!
      await wait(backup.online ? 3000 : 150)
      if (backup.online) return { ok: false, error: 'The backup did not arrive from the cloud. Check that its app is open and you are online, then try again.' }
      return mode === 'refused' ? { ok: false, error: 'A game is open. Close it first.' } : { ok: true, plan: plan(backup) }
    },
    pickRestorePlace: async (_token, _place, typed) => {
      const wrong = typed !== undefined && looksWrong(typed)
      return wrong && !wrong.ok ? wrong : { ok: true, plan: plan(state!.backups[0]!, true) }
    },
    async restoreSaves() {
      await work(state!.backups[0]!.title, 'restore')
      show({})
      return { ok: true, note: 'The saves are back. What was there before is in a backup.' }
    },
    openSavesLink: async () => OK
  }
}
