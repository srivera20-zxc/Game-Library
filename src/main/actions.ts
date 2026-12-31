import { stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { Game, GameAction, Result, StoreId } from '../shared/types'
import { isLocalProgram } from './added/folder'
import { describeError } from './errors'
import { BATTLENET_CODE } from './providers/battlenet'
import { EA_OFFER } from './providers/ea'
import { GOG_ID } from './providers/gog'

export type ActionTarget =
  /** needsLauncher: only the store's own launcher can answer this link. */
  | { kind: 'uri'; uri: string; needsLauncher: boolean; /** Opened when the launcher is not on this PC. */ website?: string; note?: string }
  | { kind: 'xboxApp'; appId: string }
  | { kind: 'folder'; path: string }
  | { kind: 'program'; path: string }
  /** The store's launcher itself, started with these. `otherwise`: when it is not on this PC. */
  | { kind: 'launcher'; args: string[]; otherwise?: ActionTarget; note?: string }
  /** A GOG game without its launcher. `args` is one text, as Windows takes it. */
  | { kind: 'game'; path: string; args: string; folder: string }

export type TargetResult = { ok: true; target: ActionTarget } | { ok: false; error: string }

const STEAM_APP_ID = /^[1-9]\d{0,9}$/
const EPIC_ID = /^[A-Za-z0-9_-]{1,64}$/
const EPIC_APP_NAME = /^[A-Za-z0-9._-]{1,128}$/
const PACKAGE_FAMILY_NAME = /^[A-Za-z0-9.-]{3,50}_[a-z0-9]{13}$/i
const EPIC_PAGE = /^[a-z0-9][a-z0-9-]{0,127}$/i
const APPLICATION_ID = /^[A-Za-z][A-Za-z0-9.]{0,63}$/
const STORE_PRODUCT_ID = /^[A-Z0-9]{12}$/i

const EPIC_LIBRARY = 'com.epicgames.launcher://store/library'

const fail = (error: string): TargetResult => ({ ok: false, error })
const launcherLink = (uri: string): TargetResult => ({ ok: true, target: { kind: 'uri', uri, needsLauncher: true } })
const storePage = (uri: string, website: string): TargetResult => ({ ok: true, target: { kind: 'uri', uri, needsLauncher: true, website } })
const link = (uri: string): TargetResult => ({ ok: true, target: { kind: 'uri', uri, needsLauncher: false } })

type LinkAction = Exclude<GameAction, 'openFolder'>

/** Decides what an action opens. Every id is checked before it becomes part of a link. `epicPage`: see ActionSystem. */
export function buildTarget(game: Game, action: GameAction, epicPage?: string): TargetResult {
  if ((action === 'play' || action === 'uninstall' || action === 'openFolder') && !game.installed) {
    return fail(`${game.title} is not installed.`)
  }
  if (action === 'install' && game.installed) return fail(`${game.title} is already installed.`)
  if (action === 'openFolder') return folderTarget(game)
  return LINKS[game.store](game, action, epicPage)
}

function folderTarget({ installPath, title }: Game): TargetResult {
  // Local drives only: a network path could send Windows credentials to another machine.
  return installPath && /^[a-z]:[\\/]/i.test(installPath)
    ? { ok: true, target: { kind: 'folder', path: win32.normalize(installPath) } }
    : fail(`The install folder for ${title} is not known.`)
}

const LINKS: Record<StoreId, (game: Game, action: LinkAction, epicPage?: string) => TargetResult> = {
  steam: ({ storeGameId: id }, action) => {
    if (!STEAM_APP_ID.test(id)) return fail('This Steam game has an id that cannot be used.')
    switch (action) {
      case 'play':
        return launcherLink(`steam://rungameid/${id}`)
      case 'install':
        return launcherLink(`steam://install/${id}`)
      case 'uninstall':
        return launcherLink(`steam://uninstall/${id}`)
      case 'openStorePage':
        return storePage(`steam://store/${id}`, `https://store.steampowered.com/app/${id}`)
    }
  },

  epic: ({ storeGameId: appName, title, launch }, action, page = '') => {
    // Epic has no uninstall link that works reliably, so its library is opened instead.
    if (action === 'uninstall') return launcherLink(EPIC_LIBRARY)
    if (action === 'openStorePage') {
      if (EPIC_PAGE.test(page)) return storePage(`com.epicgames.launcher://store/product/${page}`, `https://store.epicgames.com/p/${page}`)
      // The launcher opens its front page for a search link, so only the website can search.
      const uri = `https://store.epicgames.com/browse?q=${encodeURIComponent(title)}`
      return { ok: true, target: { kind: 'uri', uri, needsLauncher: false, note: `Epic's launcher does not list a page for ${title}, so a search opened in your browser.` } }
    }
    const namespace = launch?.epicNamespace ?? ''
    const catalogItemId = launch?.epicCatalogItemId ?? ''
    if (!EPIC_ID.test(namespace) || !EPIC_ID.test(catalogItemId) || !EPIC_APP_NAME.test(appName)) {
      return fail(`Epic details for ${title} are missing. Sync Epic and try again.`)
    }
    const query = action === 'play' ? 'action=launch&silent=true' : 'action=install'
    return launcherLink(`com.epicgames.launcher://apps/${namespace}%3A${catalogItemId}%3A${appName}?${query}`)
  },

  xbox: ({ storeGameId, title, launch }, action) => {
    const packageName = launch?.packageFamilyName ?? ''
    const packageOk = PACKAGE_FAMILY_NAME.test(packageName)
    switch (action) {
      case 'play': {
        const applicationId = launch?.applicationId ?? ''
        return packageOk && APPLICATION_ID.test(applicationId)
          ? { ok: true, target: { kind: 'xboxApp', appId: `${packageName}!${applicationId}` } }
          : fail(`Windows did not say how to start ${title}. Start it from the Xbox app.`)
      }
      case 'uninstall':
        return link('ms-settings:appsfeatures')
      case 'install':
      case 'openStorePage':
        if (STORE_PRODUCT_ID.test(storeGameId)) return link(`ms-windows-store://pdp/?ProductId=${storeGameId}`)
        if (packageOk) return link(`ms-windows-store://pdp/?PFN=${packageName}`)
        return fail(`The Microsoft Store page for ${title} is not known.`)
    }
  },

  gog: ({ storeGameId: id, title, installPath, launch }, action) => {
    if (!GOG_ID.test(id)) return fail('This GOG game has an id that cannot be used.')
    switch (action) {
      case 'play': {
        const exe = launch?.exe
        const folder = launch?.folder ?? (exe && win32.dirname(exe))
        const otherwise: ActionTarget | undefined = isLocalProgram(exe) && folder ? { kind: 'game', path: exe, args: launch?.args ?? '', folder } : undefined
        return { ok: true, target: { kind: 'launcher', args: ['/command=runGame', `/gameId=${id}`, `/path=${installPath}`], ...(otherwise && { otherwise }) } }
      }
      case 'install':
        return storePage(`goggalaxy://openGameView/${id}`, 'https://www.gog.com/account')
      case 'uninstall':
        return link('ms-settings:appsfeatures')
      case 'openStorePage':
        return link(`https://www.gog.com/en/games?query=${encodeURIComponent(title)}`)
    }
  },

  ubisoft: ({ title, launch }, action) => {
    switch (action) {
      case 'play':
        return /^\d{1,10}$/.test(launch?.ubisoftId ?? '') ? launcherLink(`uplay://launch/${launch?.ubisoftId}/0`) : fail(`Ubisoft did not say how to start ${title}. Start it from Ubisoft Connect.`)
      case 'install':
        // The website does not give the number that an install link needs.
        return { ok: true, target: { kind: 'launcher', args: [], note: `Ubisoft Connect is opening. Choose ${title} there to install it.` } }
      case 'uninstall':
        return link('ms-settings:appsfeatures')
      case 'openStorePage':
        return link(`https://store.ubisoft.com/us/search?q=${encodeURIComponent(title)}`)
    }
  },

  ea: ({ storeGameId: id }, action) => {
    if (action === 'uninstall') return link('ms-settings:appsfeatures')
    if (action === 'openStorePage') return link('https://www.ea.com/games')
    if (!EA_OFFER.test(id)) return fail('This EA game has an id that cannot be used.')
    return launcherLink(`origin2://game/launch?offerIds=${encodeURIComponent(id)}${action === 'install' ? '&autoDownload=1' : ''}`)
  },

  battlenet: ({ storeGameId: code, title }, action) => {
    if (action === 'uninstall') return link('ms-settings:appsfeatures')
    if (action === 'openStorePage') return link('https://shop.battle.net/')
    if (!BATTLENET_CODE.has(code)) return { ok: true, target: { kind: 'launcher', args: [], note: `Battle.net is opening. Choose ${title} there.` } }
    return action === 'install' ? launcherLink(`battlenet://${code}`) : { ok: true, target: { kind: 'launcher', args: [`--exec=launch ${code}`] } }
  },

  other: ({ title, launch }, action) => {
    if (action === 'play') return isLocalProgram(launch?.exe) ? { ok: true, target: { kind: 'program', path: launch.exe } } : fail(`The program for ${title} is not known.`)
    if (action === 'openStorePage') return STEAM_APP_ID.test(launch?.steamAppId ?? '') ? link(`https://store.steampowered.com/app/${launch?.steamAppId}`) : fail(`${title} has no store page.`)
    return fail(`You added ${title} yourself, so no store can do this.`)
  },

  // Emulators.play starts it.
  emulator: ({ title }) => fail(`${title} is a file of your own, so no store can do this.`)
}

/** The parts that touch Windows. Injected so tests never start anything. */
export interface ActionSystem {
  openUri(uri: string): Promise<void>
  startXboxApp(appId: string): Promise<void>
  openFolder(path: string): Promise<void>
  /** Starts a program as if the user had opened it in Explorer. */
  startProgram(path: string): Promise<void>
  isLauncherInstalled(store: StoreId): Promise<boolean>
  launcherPath?(store: StoreId): Promise<string | undefined>
  /** Starts a program with arguments. One text is passed on as it is, and a list is quoted where needed. */
  runProgram(path: string, args: string | string[], folder: string): Promise<void>
  /** The name of a game's page in Epic's store, for example `borderlands-3`. */
  epicPage?(namespace: string): Promise<string | undefined>
  /** Runs last before a game is opened. `cancel` undoes it when opening fails. `stop`: the game must not open, and this is the answer. */
  beforePlay?(game: Game): Promise<{ note?: string; stop?: Result; cancel(): Promise<void> }>
}

const LAUNCHER_NAME: Record<StoreId, string> = {
  steam: 'Steam',
  epic: 'The Epic Games Launcher',
  xbox: 'The Xbox app',
  gog: 'GOG Galaxy',
  ubisoft: 'Ubisoft Connect',
  ea: 'The EA app',
  battlenet: 'Battle.net',
  other: 'The program',
  emulator: 'The emulator'
}

/** Leaves `runAction` before anything is opened. */
class Stopped extends Error {
  constructor(readonly answer: Result) {
    super('Stopped before the start.')
  }
}

export async function runAction(game: Game, action: GameAction, system: ActionSystem): Promise<Result> {
  const namespace = game.store === 'epic' && action === 'openStorePage' ? game.launch?.epicNamespace : undefined
  const built = buildTarget(game, action, namespace && (await system.epicPage?.(namespace).catch(() => undefined)))
  if (!built.ok) return built
  const path = built.target.kind === 'launcher' ? await system.launcherPath?.(game.store).catch(() => undefined) : undefined
  const target = built.target.kind === 'launcher' && !path && built.target.otherwise ? built.target.otherwise : built.target
  let launch: Awaited<ReturnType<NonNullable<ActionSystem['beforePlay']>>> | undefined
  const prepare = async (): Promise<void> => {
    // Whatever goes wrong here, the game still opens, unless the user wants it otherwise.
    if (action === 'play') launch = await system.beforePlay?.(game).catch(() => undefined)
    if (launch?.stop) throw new Stopped(launch.stop)
  }
  try {
    switch (target.kind) {
      case 'uri':
        if (target.needsLauncher && !(await system.isLauncherInstalled(game.store))) {
          if (target.website) {
            await system.openUri(target.website)
            break
          }
          return { ok: false, error: `${LAUNCHER_NAME[game.store]} is not installed on this PC.` }
        }
        await prepare()
        await system.openUri(target.uri)
        break
      case 'xboxApp':
        await prepare()
        await system.startXboxApp(target.appId)
        break
      case 'launcher':
        if (!path) return { ok: false, error: `${LAUNCHER_NAME[game.store]} is not installed on this PC.` }
        await prepare()
        await system.runProgram(path, target.args, win32.dirname(path))
        break
      case 'game':
        if (!(await isFile(target.path))) return { ok: false, error: `The program for ${game.title} is no longer there. Repair the game, or install it again.` }
        await prepare()
        // Windows asks for administrator rights only when it starts the program this way.
        await (target.args ? system.runProgram(target.path, target.args, target.folder) : system.startProgram(target.path))
        break
      case 'program':
        if (!(await isFile(target.path))) return { ok: false, error: `The program for ${game.title} is no longer there. Open its details and choose Find the program.` }
        await prepare()
        await system.startProgram(target.path)
        break
      case 'folder':
        if (!(await isDirectory(target.path))) {
          return { ok: false, error: `The install folder for ${game.title} no longer exists.` }
        }
        await system.openFolder(target.path)
        break
    }
    const note = launch?.note ?? (target.kind === 'uri' || target.kind === 'launcher' ? target.note : undefined)
    return { ok: true, ...(note && { note }) }
  } catch (error) {
    if (error instanceof Stopped) return error.answer
    // Not awaited, so the message does not wait for the display.
    void launch?.cancel().catch(() => undefined)
    return { ok: false, error: `Windows could not open this. ${describeError(error)}` }
  }
}

/** Opens a store page in the store's own app. false: there is no app on this PC, no page for it, or it did not open. */
export async function openInStoreApp(game: Game, system: Pick<ActionSystem, 'openUri' | 'isLauncherInstalled'>): Promise<boolean> {
  const built = buildTarget(game, 'openStorePage')
  if (!built.ok || built.target.kind !== 'uri' || !built.target.needsLauncher) return false
  const { uri } = built.target
  return system.isLauncherInstalled(game.store).then(async (installed) => installed && (await system.openUri(uri), true)).catch(() => false)
}

const isFile = (path: string): Promise<boolean> => stat(path).then((info) => info.isFile(), () => false)

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}
