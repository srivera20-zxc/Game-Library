import { join } from 'node:path'
import { app, BrowserWindow, Menu, nativeTheme, screen, session } from 'electron'
import { AppLibrary } from './app-library'
import { createSteamAccount } from './auth'
import { describeError } from './errors'
import { HdrController } from './hdr/controller'
import { createProcessSource } from './hdr/processes'
import { electronScreen } from './hdr/screen'
import { registerIpc } from './ipc'
import { isAppUrl, isDev, PAGE_URL, registerScheme, servePage } from './page'
import { PlaytimeCounter } from './playtime/counter'
import { createProviders } from './providers'
import { SteamLength } from './providers/steam-length'
import { SteamLookup } from './providers/steam-lookup'
import { openStore, type AppStore } from './store'
import { windowsRegion, windowsSystem } from './system'
import { dressPage, WindowTheme } from './theme'
import { placeWindow, type WindowState } from './window-state'

let window: BrowserWindow | undefined

const WINDOW_SAVE_MS = 500

/** Must match appId in package.json, so that Windows groups the window with its Start menu shortcut. */
const APP_ID = 'com.gamelibrary.desktop'

function createWindow(library: AppLibrary, { maximised, ...bounds }: WindowState, theme: WindowTheme): BrowserWindow {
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
  created.once('ready-to-show', () => {
    if (maximised) created.maximize()
    created.show()
  })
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

async function start(): Promise<void> {
  await app.whenReady()
  if (!isDev) Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  const directory = app.getPath('userData')
  const store = openStore(directory)
  const steamKey = createSteamAccount(directory)
  const savedWindow = await store.window.load()
  const lookup = await SteamLookup.open({ cache: store.steamLookups, onChange: () => library.refresh() })
  const lengths = await SteamLength.open({
    appIdOf: (game) => lookup.appIdOf(game),
    isOn: () => library.currentSettings.gameLengths,
    cache: store.steamLengths,
    onChange: () => library.refresh()
  })
  const playtime = await PlaytimeCounter.open({ file: store.playtime, settings: () => library.currentSettings })
  const hdr = new HdrController({
    screen: electronScreen(screen),
    settings: () => library.currentSettings,
    file: store.hdr,
    // One question about the running programs serves both.
    processes: createProcessSource(undefined, (list, full) => playtime.hear(list, full))
  })
  const library: AppLibrary = await AppLibrary.open({
    store,
    providers: createProviders({
      fetchSteamGames: () => steamKey.fetchOwnedGames(),
      gamePass: store.gamePass,
      sizes: store.xboxSizes,
      onSizes: () => library.rescan('xbox'),
      gameOpen: () => playtime.gameOpen,
      onReady: () => library.rescan('xbox')
    }),
    steamKey,
    lookup,
    lengths,
    hdr,
    playtime,
    system: windowsSystem,
    region: windowsRegion,
    version: app.getVersion()
  })

  const theme = new WindowTheme({ native: nativeTheme, settings: () => library.currentSettings, onSettings: (listener) => library.onSnapshot(listener) })
  servePage((html) => dressPage(html, theme.look))

  // Only now, because the displays can change before the library is open.
  hdr.onChange = () => library.refresh()
  void hdr.start().catch(() => undefined)
  playtime.onChange = () => library.refresh()
  playtime.start()

  let closed = false
  app.on('before-quit', (event) => {
    if (closed) return
    event.preventDefault()
    void library.close().finally(() => {
      closed = true
      app.quit()
    })
  })

  const main = screen.getPrimaryDisplay()
  const others = screen.getAllDisplays().filter(({ id }) => id !== main.id)
  window = createWindow(library, placeWindow(savedWindow, [main.workArea, ...others.map(({ workArea }) => workArea)]), theme)
  rememberWindow(window, store.window)
  await window.loadURL(PAGE_URL)
  void library.sync()
}

app.setAppUserModelId(APP_ID)
registerScheme()
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.on('window-all-closed', () => app.quit())
  start().catch((error: unknown) => {
    console.error(`Could not start: ${describeError(error)}`)
    app.exit(1)
  })
} else {
  app.quit()
}
