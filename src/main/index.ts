import { spawn } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { app, BrowserWindow, globalShortcut, Menu, nativeImage, nativeTheme, screen, net, session, shell, Tray, dialog, type Rectangle } from 'electron'
import trayIcon from '../../build/icon.ico?asset'
import { AddedGames } from './added/added-games'
import { AppLibrary } from './app-library'
import { Automations } from './automations/automations'
import { createHosts } from './automations/command'
import { createFinder, createStarter } from './automations/start'
import { openNexusKey, createSteamAccount, createStoreAccounts } from './auth'
import { steamIdFromActiveUser } from './auth/steam'
import { Deals } from './deals/deals'
import { Services } from './deals/service'
import { DlssManager } from './dlss-manager'
import { Emulators } from './emulators/emulators'
import { findDrives, findEmulators, usualPlaces } from './emulators/finder'
import { describeError } from './errors'
import { FocusMode } from './focus'
import { Shortcuts } from './shortcuts'
import { coverMonitor, focusScreen } from './focus-screen'
import { closeGame, sendClose } from './close-game'
import { HdrController } from './hdr/controller'
import { openHelper } from './hdr/helper'
import { findGameFiles } from './hdr/game-files'
import { createProcessSource } from './hdr/processes'
import { electronScreen } from './hdr/screen'
import { registerIpc } from './ipc'
import { openPreview } from './overlay/window'
import { gameOf, OverlayGames } from './overlay/games'
import { Overlay } from './overlay/overlay'
import { OverlaySetup } from './overlay/setup'
import { anyPad, changeProfile, listApps, openSources, watchFront, watchKeys, watchSteam } from './overlay/sources'
import { Pads } from './pads'
import { isAppUrl, isDev, PAGE_URL, registerScheme, servePage } from './page'
import { PlaytimeCounter } from './playtime/counter'
import { createProviders } from './providers'
import { readRegistry, realSystem } from './providers/system'
import { findSteamRoot } from './providers/steam'
import { SteamLength } from './providers/steam-length'
import { SteamClips } from './providers/steam-clips'
import { SteamLookup } from './providers/steam-lookup'
import { createRecycleBin } from './storage/recycle'
import { Storage } from './storage/storage'
import { ARCHIVES } from './mods/archive'
import { runsFrom } from './mods/files'
import { Mods } from './mods/mods'
import { NxmLinks, windowsLinks } from './nexus/links'
import { Nexus } from './nexus/nexus'
import { nxmIn } from './nexus/nxm'
import { Workshop } from './mods/workshop'
import { findHomes } from './saves/homes'
import { Saves } from './saves/saves'
import { findUbisoftConnect } from './providers/ubisoft'
import { FILE_KINDS } from '../shared/automations'
import { USUAL_FOLDER } from '../shared/saves'
import { openStore, removeOldFiles, type AppStore } from './store'
import { windowsRegion, windowsSystem } from './system'
import { dressPage, WindowTheme } from './theme'
import { RunningGames } from './running'
import { QUIT_FLAG, STARTUP_FLAG, TrayWindow } from './tray'
import { Updater } from './updater'
import { placeWindow } from './window-state'

let window: TrayWindow | undefined
/** Kept here, because the icon goes away with the object. */
let tray: Tray | undefined

const WINDOW_SAVE_MS = 500
/** Windows sends it to every window when a device comes or goes. */
const WM_DEVICECHANGE = 0x219

/** Must match appId in package.json, so that Windows groups the window with its Start menu shortcut. */
const APP_ID = 'com.gamelibrary.desktop'

function createWindow(library: AppLibrary, bounds: Rectangle, theme: WindowTheme): BrowserWindow {
  const created = new BrowserWindow({
    ...bounds,
    minWidth: 880,
    minHeight: 560,
    backgroundColor: theme.background,
    show: false,
    // The packaged app takes its icon from the exe.
    ...(app.isPackaged ? {} : { icon: join(app.getAppPath(), 'build/icon.ico') }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  const { webContents } = created
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-frame-navigate', (event) => {
    if (!isAppUrl(event.url)) event.preventDefault()
  })
  webContents.on('will-redirect', (event) => {
    if (!isAppUrl(event.url)) event.preventDefault()
  })
  webContents.on('will-attach-webview', (event) => event.preventDefault())

  theme.onBackground = (colour) => created.isDestroyed() || created.setBackgroundColor(colour)
  registerIpc(library, webContents, isAppUrl)
  // On a display with another scale, Windows applies the size only once the window is there.
  created.setBounds(bounds)
  return created
}

/** Also saves while the window is open, because Windows can end the app without closing it. */
function rememberWindow(watched: BrowserWindow, file: AppStore['window']): void {
  let timer: NodeJS.Timeout | undefined
  const save = (): void => {
    clearTimeout(timer)
    if (watched.isDestroyed() || watched.isMinimized()) return
    void file.save({ ...watched.getNormalBounds(), maximised: watched.isMaximized() }).catch(() => undefined)
  }
  const saveSoon = (): void => {
    clearTimeout(timer)
    timer = setTimeout(save, WINDOW_SAVE_MS)
  }
  watched.on('resize', saveSoon)
  watched.on('move', saveSoon)
  watched.on('close', save)
}

/** Only for the installed app: Windows would start a development copy without its page. */
const startup = {
  isOn: () => app.getLoginItemSettings().executableWillLaunchAtLogin,
  set: (openAtLogin: boolean) => app.setLoginItemSettings({ openAtLogin, args: [STARTUP_FLAG] })
}

/** Replaces this copy without questions, and starts the new one. If Windows refuses, this version comes back. */
function runInstaller(path: string): void {
  const child = spawn(path, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' })
  child.once('spawn', () => app.quit())
  child.once('error', () => {
    app.relaunch()
    app.quit()
  })
  child.unref()
}

/** Not the overlay, which never takes the focus. */
const mainWindow = (): BrowserWindow | undefined => BrowserWindow.getAllWindows().find((one) => one.isVisible() && one.isFocusable() && !one.getParentWindow())

/** Windows follows a shortcut to its program by itself. */
async function choose(options: Electron.OpenDialogOptions): Promise<string | undefined> {
  const parent = mainWindow()
  const { canceled, filePaths } = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options))
  return canceled ? undefined : filePaths[0]
}

async function chooseNewFile(options: Electron.SaveDialogOptions): Promise<string | undefined> {
  const parent = mainWindow()
  const { canceled, filePath } = await (parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options))
  return canceled || !filePath ? undefined : filePath
}

async function confirm(message: string, detail: string): Promise<boolean> {
  const parent = mainWindow()
  const options: Electron.MessageBoxOptions = { type: 'question', title: 'Game Library', message, detail, buttons: ['Import', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true }
  return (await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options))).response === 0
}

const chooseProgram = (): Promise<string | undefined> => choose({ title: 'Choose the game', buttonLabel: 'Choose', properties: ['openFile'], filters: [{ name: 'Programs and shortcuts', extensions: ['exe', 'lnk'] }] })

function showTray(library: AppLibrary, overlay: Overlay, toggleFocus: () => void, open: () => void): void {
  tray = new Tray(nativeImage.createFromPath(trayIcon))
  tray.setToolTip('Game Library')
  tray.on('click', open)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Game Library', click: open },
    { label: 'Sync now', click: () => void library.sync() },
    { label: 'Performance overlay on or off', click: () => overlay.toggle() },
    { label: 'Focus mode on or off', click: toggleFocus },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ]))
}

async function start(): Promise<void> {
  await app.whenReady()
  if (!isDev) Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  const directory = app.getPath('userData')
  const store = openStore(directory)
  void removeOldFiles(directory)
  const steamKey = createSteamAccount(directory)
  const accounts = createStoreAccounts(directory, mainWindow)
  const savedWindow = await store.window.load()
  const lookup = await SteamLookup.open({ cache: store.steamLookups, onChange: () => library.refresh() })
  const clips = new SteamClips()
  const lengths = await SteamLength.open({
    appIdOf: (game) => lookup.appIdOf(game),
    isOn: () => library.currentSettings.gameLengths,
    cache: store.steamLengths,
    onChange: () => library.refresh()
  })
  const playtime = await PlaytimeCounter.open({ file: store.playtime, settings: () => library.currentSettings })
  const native = app.isPackaged ? join(process.resourcesPath, 'native') : join(__dirname, '../native')
  const hdr = new HdrController({
    openHelper: () => openHelper(native),
    watchSteam: watchSteam(native),
    screen: electronScreen(screen),
    settings: () => library.currentSettings,
    file: store.hdr,
    isSeen: () => mainWindow()?.isMinimized() === false,
    isInFront: () => mainWindow()?.isFocused() === true,
    // One question about the running programs serves both.
    processes: createProcessSource(undefined, (list, full) => playtime.hear(list, full))
  })
  const homes = { home: app.getPath('home'), documents: app.getPath('documents'), roaming: app.getPath('appData'), local: process.env.LOCALAPPDATA ?? join(app.getPath('home'), 'AppData', 'Local') }
  const configurations = [{ name: 'Emulators and choices', extensions: ['json'] }]
  const emulators = await Emulators.open({
    file: store.emulators,
    folder: join(directory, 'emulators'),
    homes,
    find: async (rest) => {
      const places = usualPlaces(process.env, await findDrives())
      return findEmulators({ run: realSystem.run, places: () => places, gameFolders: () => library.installedFolders, rest })
    },
    gameOpen: () => gameOpen(),
    isOn: () => library.currentSettings.emulators !== false,
    library: () => library.games,
    chooseProgram: () => choose({ title: 'Choose an emulator', buttonLabel: 'Choose', properties: ['openFile', 'dontAddToRecent'], filters: [{ name: 'Programs', extensions: ['exe', 'lnk'] }] }),
    chooseFolder: (title) => choose({ title, buttonLabel: 'Choose', properties: ['openDirectory', 'dontAddToRecent'] }),
    chooseGame: () => choose({ title: 'Choose a game', buttonLabel: 'Choose', properties: ['openFile', 'dontAddToRecent'] }),
    chooseExport: () => chooseNewFile({ title: 'Export emulators and choices', defaultPath: 'game-library-emulators.json', filters: configurations }),
    chooseImport: () => choose({ title: 'Import emulators and choices', buttonLabel: 'Import', properties: ['openFile', 'dontAddToRecent'], filters: configurations }),
    confirm,
    openFolder: windowsSystem.openFolder,
    showFile: (path) => shell.showItemInFolder(path),
    openUri: windowsSystem.openUri,
    onChange: () => library?.refresh()
  })
  const running = new RunningGames({ games: () => library.games, onChange: () => library.refresh(), emulated: emulators })
  const shortcuts = new Shortcuts(globalShortcut, watchKeys(native))
  const overlayGames = await OverlayGames.open({
    file: store.overlayGames,
    gameOf: (path, pid) => emulators.programOf(pid) ?? gameOf(library.games, path),
    profile: changeProfile(native, () => mainWindow()?.getNativeWindowHandle()),
    openFolder: windowsSystem.openFolder,
    onChange: () => library.refresh()
  })
  const overlay = new Overlay({
    games: overlayGames,
    config: () => library.currentSettings.overlay,
    onSwitch: (overlayOn) => void library.updateSettings({ overlayOn }),
    openPreview,
    scaleAt: (front) => screen.getDisplayMatching(screen.screenToDipRect(null, front)).scaleFactor,
    shortcuts,
    // Two copies with one name would keep ending each other's recording.
    sources: openSources({ folder: native, session: app.isPackaged ? 'GameLibraryOverlay' : 'GameLibraryOverlayDev' })
  })
  const focus = new FocusMode({ watch: watchFront(native), screen: focusScreen, cover: coverMonitor, shortcuts, onToggle: () => toggleFocus(), emulated: (pid) => emulators.gameOf(pid) })
  const toggleFocus = (): void => void library.updateSettings({ focusMode: library.currentSettings.focusMode !== true })
  const added = await AddedGames.open({ file: store.added, choose: chooseProgram })
  void added.learnDates().catch(() => undefined)
  let installer: string | undefined
  // Windows would start a development copy without its page, and there is nothing installed to replace.
  const updater = app.isPackaged
    ? new Updater({
        version: app.getVersion(),
        folder: join(directory, 'updates'),
        isOn: () => library.currentSettings.checkUpdates !== false,
        install(path) {
          installer = path
          app.quit()
        }
      })
    : undefined
  const services = new Services({ system: realSystem, userAgent: `GameLibrary/${app.getVersion()}`, cache: store.deals, online: () => net.isOnline(), now: Date.now })
  const deals = await Deals.open({
    services,
    file: store.wishlist,
    settings: () => library.currentSettings,
    publicTitles: () => library.games.filter(({ access }) => access === 'gamepass').map(({ title }) => title),
    steamId: () => readRegistry(realSystem.run, 'HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser').then(steamIdFromActiveUser, () => undefined),
    open: windowsSystem.openUri,
    onChange: () => library.refresh()
  })
  const gameOpen = async (): Promise<boolean> => playtime.gameOpen || automations.starting || library.isGameOpen()
  const helper = join(native, 'overlay-helper.exe')
  const automationFiles = [{ name: 'Automations', extensions: ['json'] }]
  const automations: Automations = await Automations.open({
    file: store.automations,
    starter: createStarter(realSystem.run, helper),
    findOpen: createFinder(helper),
    findHost: createHosts(realSystem.run, homes.local),
    send: sendClose(native),
    gameFolders: () => library.games.flatMap(({ installPath }) => installPath ?? []),
    wanted: (id) => library.automationsOf(id),
    game: (id) => library.games.find((game) => game.id === id),
    following: (id) => playtime.isWatching(id),
    openGames: () => running.check(),
    chooseFile: () => choose({ title: 'Choose a program or script', buttonLabel: 'Choose', properties: ['openFile', 'dontAddToRecent'], filters: [{ name: 'Programs, scripts and shortcuts', extensions: [...Object.keys(FILE_KINDS), 'lnk'] }] }),
    chooseFolder: () => choose({ title: 'Choose the folder that it works in', buttonLabel: 'Choose', properties: ['openDirectory', 'dontAddToRecent'] }),
    chooseExport: () => chooseNewFile({ title: 'Export automations', defaultPath: 'game-library-automations.json', filters: automationFiles }),
    chooseImport: () => choose({ title: 'Import automations', buttonLabel: 'Import', properties: ['openFile', 'dontAddToRecent'], filters: automationFiles }),
    confirm,
    showFile: (path) => shell.showItemInFolder(path),
    onChange: () => library?.refresh()
  })
  const chooseArchive = (): Promise<string | undefined> => choose({ title: 'Choose a mod', buttonLabel: 'Choose', properties: ['openFile', 'dontAddToRecent'], filters: [{ name: 'Mods in an archive', extensions: ARCHIVES }] })
  const mods = await Mods.open({
    // The folder of an emulated game holds other games too.
    games: () => library.games.filter(({ store }) => store !== 'emulator'),
    folder: join(directory, 'mods'),
    file: store.mods,
    gameOpen,
    runsFrom,
    workshop: new Workshop({ steamRoot: () => findSteamRoot(), system: realSystem }),
    chooseArchive,
    chooseFolder: (from) => choose({ title: 'Choose a folder in the game', buttonLabel: 'Choose', defaultPath: from, properties: ['openDirectory', 'dontAddToRecent'] }),
    chooseExport: (name) => chooseNewFile({ title: 'Save a set of mods', defaultPath: `${name}.json`, filters: [{ name: 'Set of mods', extensions: ['json'] }] }),
    chooseImport: () => choose({ title: 'Open a set of mods', buttonLabel: 'Open', properties: ['openFile', 'dontAddToRecent'], filters: [{ name: 'Set of mods', extensions: ['json'] }] }),
    ...(process.env.LOCALAPPDATA && { localAppData: process.env.LOCALAPPDATA }),
    bin: (path) => shell.trashItem(path),
    openFolder: windowsSystem.openFolder,
    openUri: windowsSystem.openUri,
    onChange: () => library.refresh()
  })
  const nexus = await Nexus.open({
    system: realSystem,
    version: app.getVersion(),
    online: () => net.isOnline(),
    now: Date.now,
    file: openNexusKey(directory),
    saved: store.nexus,
    folder: join(directory, 'downloads'),
    games: () => library.games.filter(({ store }) => store !== 'emulator'),
    mods,
    // Windows would start a development copy without its page.
    ...(app.isPackaged && { links: new NxmLinks(windowsLinks(realSystem.run), process.execPath) }),
    chooseArchive,
    gameOpen,
    openUri: windowsSystem.openUri,
    onChange: () => library?.refresh()
  })
  takeLink = (argv) => {
    const link = nxmIn(argv)
    if (link) void nexus.receive(link)
  }
  const bin = createRecycleBin(realSystem.run, (path) => shell.trashItem(path))
  const windows = process.env.SystemRoot ?? 'C:\\Windows'
  const programs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter((path) => path !== undefined)
  const saves = await Saves.open({
    games: () => library.games,
    isAside: (game) => library.isAside(game),
    emulated: async (rest) => (library.currentSettings.emulators === false ? { games: [], shared: [] } : emulators.savePlaces(rest)),
    homes: () => findHomes({ ...homes, programData: process.env.ProgramData }, realSystem.run),
    steamRoot: () => findSteamRoot(),
    ubisoftRoot: async () => {
      const program = await findUbisoftConnect(realSystem)
      return program && dirname(program)
    },
    run: realSystem.run,
    folder: join(directory, 'saves'),
    usual: join(homes.home, USUAL_FOLDER),
    roots: programs,
    closed: [windows, directory, ...programs.map((path) => join(path, 'WindowsApps'))],
    file: store.saves,
    gameOpen,
    runsFrom,
    bin,
    chooseFolder: (title, from) => choose({ title, buttonLabel: 'Choose', ...(from && { defaultPath: from }), properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'] }),
    chooseFile: (title) => choose({ title, buttonLabel: 'Choose', properties: ['openFile', 'dontAddToRecent'] }),
    chooseBackup: () => choose({ title: 'Choose a backup from Game Library', buttonLabel: 'Add', properties: ['openFile', 'dontAddToRecent'], filters: [{ name: 'Backups of saves', extensions: ['zip'] }] }),
    openFolder: windowsSystem.openFolder,
    showFile: (path) => shell.showItemInFolder(path),
    onChange: () => library.refresh()
  })
  const storage = new Storage({
    games: () => library.games,
    folders: () => library.installedFolders,
    modsIn: (folder) => mods.modsIn(folder),
    gameOpen,
    steamRoot: () => findSteamRoot(),
    bin,
    cache: store.storageSizes,
    openFolder: windowsSystem.openFolder,
    onChange: () => library.refresh()
  })
  const pads = new Pads({ any: () => anyPad(native), isFront: () => BrowserWindow.getFocusedWindow() !== null, onChange: () => library.refresh() })
  const library: AppLibrary = await AppLibrary.open({
    store,
    providers: createProviders({
      fetchSteamGames: () => steamKey.fetchOwnedGames(),
      fetchAccountGames: (id) => accounts[id].fetchGames(),
      gamePass: store.gamePass,
      sizes: store.xboxSizes,
      onSizes: () => library.rescan('xbox'),
      gameOpen: () => playtime.gameOpen,
      onReady: () => library.rescan('xbox')
    }),
    added,
    clip: async (game) => {
      const appId = lookup.appIdOf(game)
      return appId && clips.find(appId)
    },
    steamKey,
    accounts,
    lookup,
    lengths,
    hdr,
    playtime,
    running,
    closeGame: (game, force) => closeGame(game, force, { openHelper: () => openHelper(native), send: sendClose(native), findFiles: async (one) => (game.store === 'emulator' ? emulators.filesOf(game.id) : findGameFiles(one)) }),
    pads,
    overlay,
    overlayGames,
    focus,
    deals,
    storage,
    mods,
    nexus,
    saves,
    emulators,
    automations,
    // This app shows itself no black.
    listOpenApps: async () => (await listApps(native)).filter(({ file }) => file !== basename(process.execPath).toLowerCase()),
    overlaySetup: new OverlaySetup({ run: realSystem.run, start: windowsSystem.openFolder, open: windowsSystem.openUri }),
    ...(app.isPackaged && { startup }),
    updater,
    dlssManager: await DlssManager.open({ run: realSystem.run, start: windowsSystem.openFolder }),
    system: windowsSystem,
    region: windowsRegion,
    version: app.getVersion()
  })

  const theme = new WindowTheme({ native: nativeTheme, settings: () => library.currentSettings, onSettings: (listener) => library.onSnapshot(listener) })
  servePage((html) => dressPage(html, theme.look))

  // Only now, because the displays can change before the library is open.
  overlay.onChange = () => library.refresh()
  focus.onChange = () => library.refresh()
  // Before the overlay, so that keys which it takes over from focus mode are free.
  library.onSnapshot((snapshot) => focus.update(snapshot))
  library.onSnapshot(() => overlay.update())
  overlay.update()
  void library.getSnapshot().then((snapshot) => focus.update(snapshot))
  screen.on('display-added', () => focus.refresh())
  screen.on('display-removed', () => focus.refresh())
  if (library.currentSettings.overlayOn) overlay.show(true)
  added.onChange = () => library.refresh()
  hdr.onChange = () => library.refresh()
  void hdr.start().catch(() => undefined)
  playtime.onChange = () => library.refresh()
  playtime.onClosed = (id, at) => automations.gameClosed(id, at)
  playtime.onUnseen = (id) => automations.gameUnseen(id)
  void automations.start().catch(() => undefined)
  playtime.start()
  library.onSnapshot(({ running: open = [] }) => automations.follow(open))
  deals.start()
  void mods.start()
  library.onSnapshot(({ running = [] }) => saves.follow(running, playtime.gameOpen))
  void saves.start()
  void emulators.start().catch(() => undefined)
  if (updater) {
    updater.onChange = () => library.refresh()
    updater.start()
  }

  let closed = false
  app.on('before-quit', (event) => {
    window?.quit()
    if (closed) return
    event.preventDefault()
    void Promise.all([library.close(), focus.close()]).finally(() => {
      closed = true
      // Only now, because the installer ends the app when it is still open.
      if (installer) runInstaller(installer)
      else app.quit()
    })
  })

  const main = screen.getPrimaryDisplay()
  const others = screen.getAllDisplays().filter(({ id }) => id !== main.id)
  const { maximised, ...bounds } = placeWindow(savedWindow, [main.workArea, ...others.map(({ workArea }) => workArea)])
  const created = createWindow(library, bounds, theme)
  rememberWindow(created, store.window)
  const watchGames = (): void => running.watch(created.isVisible() && !created.isMinimized())
  created.on('show', watchGames)
  created.on('restore', watchGames)
  created.on('hide', watchGames)
  // Without the window, nothing would say that the numbers are not real.
  created.on('hide', () => overlay.preview())
  created.on('minimize', watchGames)
  created.on('focus', () => void pads.look())
  // The user can change HDR in Windows too. While the window is hidden or a game is in front, nothing asks.
  const lookAtHdr = (): void => { if (created.isVisible() && !created.isMinimized()) void hdr.look() }
  created.on('show', lookAtHdr)
  created.on('restore', lookAtHdr)
  created.on('focus', lookAtHdr)
  created.hookWindowMessage(WM_DEVICECHANGE, () => pads.devicesChanged())
  created.on('closed', () => {
    running.watch(false)
    // An open overlay would keep the app from ending, and so would a black window.
    void overlay.close()
    void focus.close()
  })
  const opened = new TrayWindow(created, () => library.currentSettings, maximised)
  window = opened
  created.once('ready-to-show', () => opened.ready(process.argv))
  showTray(library, overlay, toggleFocus, () => opened.reveal())
  await created.loadURL(PAGE_URL)
  takeLink(process.argv)
  void library.sync()
}

/** Looks for a link of Nexus Mods in the words that Windows started the app with. */
let takeLink = (_argv: string[]): void => undefined

app.setAppUserModelId(APP_ID)
registerScheme()
if (app.requestSingleInstanceLock() && !process.argv.includes(QUIT_FLAG)) {
  app.on('second-instance', (_event, argv) => {
    if (argv.includes(QUIT_FLAG)) app.quit()
    else if (!argv.includes(STARTUP_FLAG)) window?.reveal()
    takeLink(argv)
  })
  app.on('window-all-closed', () => app.quit())
  start().catch((error: unknown) => {
    console.error(`Could not start: ${describeError(error)}`)
    app.exit(1)
  })
} else {
  app.quit()
}
