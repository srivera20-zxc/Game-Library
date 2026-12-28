import { readdir, readFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { InstalledGame, LibraryGame, Provider } from '../../shared/types'
import type { Program } from './programs'
import { exists, existing, readRegistry, realSystem, type System } from './system'

export const EA_OFFER = /^[A-Za-z0-9][\w.:@-]{0,63}$/
const EA_UNINSTALLER = /\\EAInstaller\\.+\\Cleanup\.exe"?\s+uninstall_game/i

export async function findEaApp(system: System): Promise<string | undefined> {
  const path = await readRegistry(system.run, 'HKLM\\SOFTWARE\\Electronic Arts\\EA Desktop', 'ClientPath')
  return path && (await exists(path)) ? path : undefined
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** `__Installer\installerdata.xml`, which every EA game has in its folder. */
export function parseInstallerData(xml: string): { title?: string; contentId?: string } {
  // Older games write the title in another place.
  const title = (/<gameTitle locale="en_US">([^<]+)</.exec(xml) ?? /<localeInfo locale="en_US">\s*<title>([^<]+)</.exec(xml))?.[1]
  return {
    title: title?.replace(/&(\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole).replace(/[™®©]/g, '').trim(),
    contentId: /<contentID>([^<]+)</i.exec(xml)?.[1]?.trim()
  }
}

export interface EaOptions {
  system?: System
  programs(): Promise<Program[]>
  fetchOwned(): Promise<LibraryGame[] | null>
  /** Holds a folder for each game, with its offer id in the name of an empty file. */
  installData?: string
}

export function createEaProvider({ system = realSystem, programs, fetchOwned, installData }: EaOptions): Provider {
  const records = installData ?? win32.join(process.env.ProgramData ?? 'C:\\ProgramData', 'EA Desktop', 'InstallData')

  return {
    store: 'ea',
    isLauncherInstalled: async () => (await findEaApp(system)) !== undefined,
    launcherPath: () => findEaApp(system),
    async scanInstalled() {
      const found = (await programs()).filter(({ uninstall }) => EA_UNINSTALLER.test(uninstall))
      const games = await Promise.all(
        found.map(async ({ name, location, sizeBytes }): Promise<InstalledGame[]> => {
          const folder = win32.normalize(location).replace(/\\+$/, '')
          if (!(await exists(folder))) return []
          const { title, contentId } = await readFile(win32.join(folder, '__Installer', 'installerdata.xml'), 'utf8').then(parseInstallerData).catch((): ReturnType<typeof parseInstallerData> => ({}))
          const files = await readdir(win32.join(records, win32.basename(folder))).catch(() => [])
          const id = files.map((file) => /^base-(.+)$/.exec(file)?.[1]).find((offer) => offer && EA_OFFER.test(offer)) ?? contentId
          if (!id || !EA_OFFER.test(id)) return []
          return [{ id: `ea:${id}`, store: 'ea', storeGameId: id, title: title ?? name, installPath: folder, sizeBytes }]
        })
      )
      return games.flat()
    },
    fetchLibrary: fetchOwned,
    watchPaths: () => existing([records])
  }
}
