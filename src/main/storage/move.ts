import { win32 } from 'node:path'
import type { Provider, Result, StoreId } from '../../shared/types'
import type { ActionSystem } from '../actions'
import { describeError } from '../errors'

/** The page that Steam itself opens as Settings, Storage. */
const STEAM_STORAGE = 'steam://open/settings/storage'
const XBOX_APP = 'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App'

/** Opens the place in a store where the user moves a game, or installs it again on another drive. Nothing is moved here. */
export async function openMover(store: StoreId, provider: Provider | undefined, system: Pick<ActionSystem, 'openUri' | 'startXboxApp' | 'runProgram'>): Promise<Result> {
  const missing: Result = { ok: false, error: 'The app of this store is not installed on this PC.' }
  try {
    if (store === 'xbox') await system.startXboxApp(XBOX_APP)
    else if (store === 'steam' || store === 'epic') {
      if (!(await provider?.isLauncherInstalled())) return missing
      await system.openUri(store === 'steam' ? STEAM_STORAGE : 'com.epicgames.launcher://store/library')
    } else {
      const path = await provider?.launcherPath?.()
      if (!path) return missing
      await system.runProgram(path, [], win32.dirname(path))
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: `Windows could not open this. ${describeError(error)}` }
  }
}
