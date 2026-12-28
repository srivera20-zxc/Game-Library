import { BrowserWindow, session, type Session, type WebContents } from 'electron'
import { askWith, type SavedCookie, type SavedSignIn, type StoreBrowser, type StoreSession, type StoreSite } from './store-account'

/** Without the app's own name, some sign-in pages refuse to show. */
const plainAgent = (agent: string): string => agent.replace(/ (?:Electron|game-library|Game Library)\/\S+/gi, '')

const SAFE = /^https:\/\//i

/** A name without `persist:` keeps everything in memory, apart from the app's own pages. */
async function openSession(name: string): Promise<Session> {
  const opened = session.fromPartition(name)
  await opened.clearStorageData()
  opened.setUserAgent(plainAgent(opened.getUserAgent()))
  opened.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  opened.setPermissionCheckHandler(() => false)
  opened.removeAllListeners('will-download')
  opened.on('will-download', (event) => event.preventDefault())
  return opened
}

const belongs = (domain: string, wanted: string[]): boolean => {
  const plain = domain.replace(/^\./, '').toLowerCase()
  return wanted.some((one) => plain === one || plain.endsWith(`.${one}`))
}

async function readCookies(from: Session, domains: string[]): Promise<SavedCookie[]> {
  return (await from.cookies.get({})).flatMap(({ name, value, domain = '', path = '/', secure = false, httpOnly = false, hostOnly = false, sameSite, expirationDate }) =>
    belongs(domain, domains) ? [{ name, value, domain, path, secure, httpOnly, hostOnly, sameSite, ...(expirationDate !== undefined && { expirationDate }) }] : []
  )
}

/** Only on the store's own pages, which put these values there themselves. */
async function readStorage(contents: WebContents, names: string[]): Promise<Record<string, string>> {
  const values: unknown = await contents.executeJavaScript(`Object.fromEntries(${JSON.stringify(names)}.map((name) => [name, localStorage.getItem(name)]))`)
  return Object.fromEntries(Object.entries(typeof values === 'object' && values ? values : {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

function guard(window: BrowserWindow, name: string): void {
  const contents = window.webContents
  // Pages of a store can try to start its launcher or other programs.
  const onlySafe = (event: Electron.Event<{ url: string }>): void => {
    if (!SAFE.test(event.url) && event.url !== 'about:blank') event.preventDefault()
  }
  contents.on('will-frame-navigate', onlySafe)
  contents.on('will-redirect', onlySafe)
  contents.on('will-attach-webview', (event) => event.preventDefault())
  const title = (): void => {
    // Which site asks for the password must be in plain sight.
    if (URL.canParse(contents.getURL())) window.setTitle(`Sign in to ${name} · ${new URL(contents.getURL()).hostname}`)
  }
  window.on('page-title-updated', (event) => event.preventDefault())
  contents.on('did-navigate', title)
  contents.setWindowOpenHandler(({ url }) =>
    SAFE.test(url) ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } } : { action: 'deny' }
  )
  contents.on('did-create-window', (child) => guard(child, name))
}

async function signIn(site: StoreSite, signal: AbortSignal, parent: BrowserWindow | undefined): Promise<SavedSignIn | undefined> {
  const own = await openSession(`sign-in-${site.store}`)
  if (signal.aborted) return undefined
  const window = new BrowserWindow({
    width: 520,
    height: 760,
    title: `Sign in to ${site.name}`,
    autoHideMenuBar: true,
    ...(parent && { parent }),
    // No preload: these pages get nothing of the app.
    webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  const { webContents } = window
  guard(window, site.name)
  const ask = askWith((url, init) => own.fetch(url, init), undefined, signal)

  try {
    return await new Promise<SavedSignIn | undefined>((resolve, reject) => {
      let checking = false
      let again = false
      const look = async (): Promise<void> => {
        if (checking) return void (again = true)
        checking = true
        do {
          again = false
          try {
            const url = webContents.isDestroyed() ? '' : webContents.getURL()
            if (!URL.canParse(url) || !site.mayBeDone(new URL(url))) continue
            const done = await site.check(ask, (names) => readStorage(webContents, names))
            if (done) resolve({ cookies: await readCookies(own, site.cookieDomains), ...done })
          } catch {
            // The next page tries again.
          }
        } while (again)
        checking = false
      }
      webContents.on('did-finish-load', () => void look())
      webContents.on('did-navigate-in-page', () => void look())
      window.once('closed', () => resolve(undefined))
      signal.addEventListener('abort', () => resolve(undefined), { once: true })
      webContents.loadURL(site.signInUrl).catch((error: NodeJS.ErrnoException) => {
        // -3: the page went on to another by itself.
        if (error.code !== 'ERR_ABORTED' && !window.isDestroyed()) reject(new Error('Its page could not be opened. Check your internet connection.'))
      })
    })
  } finally {
    if (!window.isDestroyed()) window.destroy()
    await own.clearStorageData().catch(() => undefined)
  }
}

export function createStoreBrowser(parent: () => BrowserWindow | undefined): StoreBrowser {
  return {
    signIn: (site, signal) => signIn(site, signal, parent()),
    async open(store, cookies): Promise<StoreSession> {
      const own = await openSession(`sync-${store}`)
      await Promise.all(
        cookies.map(({ domain, hostOnly, path, ...cookie }) =>
          // One that is not taken only means that the store asks for a new sign-in.
          own.cookies.set({ ...cookie, path, url: `https://${domain.replace(/^\./, '')}${path}`, ...(!hostOnly && { domain }) }).catch(() => undefined)
        )
      )
      return {
        fetch: (url, init) => own.fetch(url, init),
        cookies: (domains) => readCookies(own, domains),
        close: () => own.clearStorageData()
      }
    }
  }
}
