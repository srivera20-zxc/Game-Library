import { readFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { InstalledGame, LibraryGame, Provider } from '../../shared/types'
import { isLocalProgram } from '../added/folder'
import { readKeys } from './programs'
import { asArray, asObject, asText, exists, existing, readRegistry, realSystem, type System } from './system'

const ROOT = 'HKLM\\SOFTWARE\\WOW6432Node\\GOG.com'
export const GOG_ID = /^\d{1,20}$/

/** Where GOG's own launcher is. Its games also start without it. */
export async function findGalaxy(system: System): Promise<string | undefined> {
  const folder = await readRegistry(system.run, `${ROOT}\\GalaxyClient\\paths`, 'client')
  const path = folder && win32.join(folder, 'GalaxyClient.exe')
  return path && (await exists(path)) ? path : undefined
}

/** `goggame-<id>.info`, which every GOG installer leaves with the game. */
export function parseGogInfo(text: string, folder: string): { title?: string; exe?: string; args?: string; folder?: string; extra: boolean } {
  const info = asObject(JSON.parse(text.replace(/^\uFEFF/, '')))
  const root = asText(info.rootGameId)
  const task = asArray(info.playTasks).map(asObject).find(({ isPrimary, type }) => isPrimary === true && type !== 'URLTask')
  const file = asText(task?.path)
  const exe = file && win32.join(folder, file)
  const inside = exe !== undefined && exe.toLowerCase().startsWith(`${win32.normalize(folder).toLowerCase().replace(/\\+$/, '')}\\`)
  return {
    title: asText(info.name),
    ...(inside && isLocalProgram(exe) && { exe, ...(asText(task?.arguments) && { args: asText(task?.arguments) }), ...(asText(task?.workingDir) && { folder: win32.join(folder, asText(task?.workingDir)!) }) }),
    // An add-on has an entry of its own, and no program.
    extra: (root !== undefined && root !== asText(info.gameId)) || task === undefined
  }
}

export interface GogOptions {
  system?: System
  /** null without a sign-in. */
  fetchOwned(): Promise<LibraryGame[] | null>
}

export function createGogProvider({ system = realSystem, fetchOwned }: GogOptions): Provider {
  /** Where games are, because Windows does not say when its list changes. */
  let folders: string[] = []
  return {
    store: 'gog',
    isLauncherInstalled: async () => (await findGalaxy(system)) !== undefined,
    launcherPath: () => findGalaxy(system),
    async scanInstalled() {
      const entries = await readKeys(system.run, `${ROOT}\\Games`)
      const games = await Promise.all(
        entries.map(async ({ key, values }): Promise<InstalledGame[]> => {
          const id = values.get('gameID') ?? key
          const folder = values.get('path')
          if (!GOG_ID.test(id) || !folder || values.get('dependsOn') || !(await exists(folder))) return []
          const info = await readFile(win32.join(folder, `goggame-${id}.info`), 'utf8').then((text) => parseGogInfo(text, folder)).catch(() => undefined)
          if (info?.extra) return []
          const exe = info?.exe ?? values.get('exe')
          return [{
            id: `gog:${id}`, store: 'gog', storeGameId: id, title: info?.title ?? values.get('gameName') ?? win32.basename(folder), installPath: folder,
            ...(isLocalProgram(exe) && { launch: { exe, ...(info?.args && { args: info.args }), ...(info?.folder && { folder: info.folder }) } })
          }]
        })
      )
      folders = [...new Set(games.flat().map(({ installPath }) => win32.dirname(installPath!)))]
      return games.flat()
    },
    fetchLibrary: fetchOwned,
    watchPaths: async () => existing(folders)
  }
}
