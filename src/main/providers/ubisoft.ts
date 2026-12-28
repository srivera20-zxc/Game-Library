import { win32 } from 'node:path'
import { normalise } from '../../shared/collections'
import type { InstalledGame, LibraryGame, Provider } from '../../shared/types'
import { readKeys } from './programs'
import { exists, existing, readRegistry, realSystem, type System } from './system'

const ROOT = 'HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher'

export async function findUbisoftConnect(system: System): Promise<string | undefined> {
  const folder = await readRegistry(system.run, ROOT, 'InstallDir')
  if (!folder) return undefined
  // The second name is from before 2020.
  for (const file of ['UbisoftConnect.exe', 'upc.exe']) if (await exists(win32.join(folder, file))) return win32.join(folder, file)
  return undefined
}

/** Games have a number on this PC and another id online, so only the title can bring the two together. */
export const ubisoftId = (title: string): string => normalise(title).replace(/ /g, '-').slice(0, 120)

export interface UbisoftOptions {
  system?: System
  fetchOwned(): Promise<LibraryGame[] | null>
}

/**
 * The launcher's own list of owned games is encrypted, so only an account gives the rest.
 */
export function createUbisoftProvider({ system = realSystem, fetchOwned }: UbisoftOptions): Provider {
  /** Where games are, because Windows does not say when its list changes. */
  let folders: string[] = []
  return {
    store: 'ubisoft',
    isLauncherInstalled: async () => (await findUbisoftConnect(system)) !== undefined,
    launcherPath: () => findUbisoftConnect(system),
    async scanInstalled() {
      const entries = await readKeys(system.run, `${ROOT}\\Installs`)
      const games = await Promise.all(
        entries.map(async ({ key, values }): Promise<InstalledGame[]> => {
          const folder = values.get('InstallDir') && win32.normalize(values.get('InstallDir')!).replace(/\\+$/, '')
          // Entries stay behind when a game is removed, without a folder.
          if (!/^\d{1,10}$/.test(key) || !folder || !(await exists(folder))) return []
          const title = win32.basename(folder)
          const id = ubisoftId(title)
          if (!id) return []
          return [{ id: `ubisoft:${id}`, store: 'ubisoft', storeGameId: id, title, installPath: folder, launch: { ubisoftId: key } }]
        })
      )
      folders = games.flat().map(({ installPath }) => win32.dirname(installPath!))
      return games.flat()
    },
    fetchLibrary: fetchOwned,
    async watchPaths() {
      const launcher = await findUbisoftConnect(system)
      return existing([...new Set([...folders, ...(launcher ? [win32.join(win32.dirname(launcher), 'games')] : [])])])
    }
  }
}
