import { win32 } from 'node:path'
import type { InstalledGame, LibraryGame, Provider } from '../../shared/types'
import type { Program } from './programs'
import { exists, existing, readRegistry, realSystem, type System } from './system'

/** `uid`: in Windows' list of programs. `code`: what the launcher starts it by. `title`: its number in an account. */
interface Product {
  uid: string
  code: string
  title: number
  name: string
}
const product = (uid: string, code: string, title: number, name: string): Product => ({ uid, code, title, name })

const PRODUCTS = [
  product('wow', 'WoW', 5730135, 'World of Warcraft'),
  product('diablo3', 'D3', 17459, 'Diablo III'),
  product('fenris', 'Fen', 4613486, 'Diablo IV'),
  product('osi', 'OSI', 5198665, 'Diablo II: Resurrected'),
  product('anbs', 'ANBS', 1095647827, 'Diablo Immortal'),
  product('d1', 'D1', 1146246220, 'Diablo'),
  product('s2', 'S2', 21298, 'StarCraft II'),
  product('s1', 'S1', 21297, 'StarCraft'),
  product('hs_beta', 'WTCG', 1465140039, 'Hearthstone'),
  product('heroes', 'Hero', 1214607983, 'Heroes of the Storm'),
  product('prometheus', 'Pro', 5272175, 'Overwatch 2'),
  product('w3', 'W3', 22323, 'Warcraft III: Reforged'),
  product('w1r', 'W1R', 5714258, 'Warcraft: Remastered'),
  product('w2r', 'W2R', 5714514, 'Warcraft II: Remastered'),
  product('w1', 'W1', 1463898673, 'Warcraft: Orcs & Humans'),
  product('w2', 'W2', 1462911566, 'Warcraft II: Battle.net Edition'),
  product('gryphon', 'GRY', 4674137, 'Warcraft Rumble'),
  product('rtro', 'RTRO', 1381257807, 'Blizzard Arcade Collection'),
  product('viper', 'VIPR', 1447645266, 'Call of Duty: Black Ops 4'),
  product('odin', 'ODIN', 1329875278, 'Call of Duty: Modern Warfare'),
  product('lazarus', 'LAZR', 1279351378, 'Call of Duty: Modern Warfare 2 Campaign Remastered'),
  product('zeus', 'ZEUS', 1514493267, 'Call of Duty: Black Ops Cold War'),
  product('fore', 'FORE', 1179603525, 'Call of Duty: Vanguard'),
  product('auks', 'AUKS', 1096108883, 'Call of Duty'),
  product('wlby', 'WLBY', 1464615513, "Crash Bandicoot 4: It's About Time"),
  product('aris', 'ARIS', 1095911763, 'DOOM: The Dark Ages'),
  product('scorpio', 'SCOR', 1396920146, 'Sea of Thieves'),
  product('arkansas', 'ARK', 4280907, 'The Outer Worlds 2')
]

export const BATTLENET_CODE = new Set(PRODUCTS.map(({ code }) => code))
export const battleNetTitle = (title: number): Product | undefined => PRODUCTS.find((known) => known.title === title)

export async function findBattleNet(system: System): Promise<string | undefined> {
  const folder = await readRegistry(system.run, 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Battle.net', 'InstallLocation')
  const path = folder && win32.join(folder, 'Battle.net.exe')
  return path && (await exists(path)) ? path : undefined
}

export interface BattleNetOptions {
  system?: System
  programs(): Promise<Program[]>
  fetchOwned(): Promise<LibraryGame[] | null>
}

export function createBattleNetProvider({ system = realSystem, programs, fetchOwned }: BattleNetOptions): Provider {
  return {
    store: 'battlenet',
    isLauncherInstalled: async () => (await findBattleNet(system)) !== undefined,
    launcherPath: () => findBattleNet(system),
    async scanInstalled() {
      const games = await Promise.all(
        (await programs()).map(async ({ name, location, uninstall }): Promise<InstalledGame[]> => {
          const uid = /Blizzard Uninstaller\.exe"?.*\s--uid=([\w.-]{1,40})/i.exec(uninstall)?.[1]
          if (!uid || uid === 'battle.net' || !(await exists(location))) return []
          const known = PRODUCTS.find((one) => [one.uid, one.code.toLowerCase()].includes(uid.toLowerCase()))
          // A game that came out after this version still shows, and its launcher opens for it.
          const id = known?.code ?? uid
          return [{ id: `battlenet:${id}`, store: 'battlenet', storeGameId: id, title: known?.name ?? name, installPath: win32.normalize(location) }]
        })
      )
      return games.flat()
    },
    fetchLibrary: fetchOwned,
    watchPaths: () => existing([win32.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Battle.net', 'Agent', 'product.db')])
  }
}
