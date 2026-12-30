import { readdir } from 'node:fs/promises'
import { win32 } from 'node:path'
import { titleKey } from '../../shared/titles'
import type { Block } from '../../shared/mods'
import type { Game } from '../../shared/types'
import { isShared } from '../added/folder'

/** Recognises games that a mod could get somebody banned from. Only lists names: nothing of an anti-cheat is opened, changed or asked. */

const SIGNS: [name: string, files: RegExp][] = [
  ['Easy Anti-Cheat', /^(?:easy ?anti-?cheat.*|start_protected_game\.exe|eac_launcher.*|eac(?:32|64)?(?:\.(?:dll|sys|exe))?)$/],
  ['BattlEye', /^(?:battleye.*|be(?:service|client|launcher|daisy).*|.+_be\.exe)$/],
  ['EA anticheat', /^ea ?anti-?cheat.*$/],
  ['Riot Vanguard', /^(?:vgk\.sys|vgc\.exe|riot vanguard)$/],
  ['Ricochet', /^randgrid\.sys$/],
  ['nProtect GameGuard', /^(?:gameguard.*|gamemon(?:64)?\.des|npggnt.*)$/],
  ['XIGNCODE3', /^(?:xigncode.*|x3\.xem|xhunter1\.sys)$/],
  ['PunkBuster', /^(?:punkbuster.*|pnkbstr.*|pbsvc.*|pbcl\.dll|pbsv\.dll)$/],
  ['Anti-Cheat Expert', /^(?:anticheatexpert.*|ace-(?:base|drv|safe|gdp|tips|setup|service|helper|core|boot).*|sguard(?:64|svc.*)?\.exe)$/],
  ['The anti-cheat of HoYoverse', /^(?:mhyprot.*|hoyokprotect.*)\.sys$/],
  ['EQU8', /^equ8.*$/],
  ['FACEIT Anti-Cheat', /^faceit(?:[ _-]?ac.*|client.*|service.*|\.exe|\.sys)$/],
  ['The anti-cheat of NetEase', /^neac(?:safe|protect|client|interface).*$/],
  ['Denuvo Anti-Cheat', /^denuvo-?anti-?cheat.*$/],
  ['An anti-cheat', /anti[ _-]?cheat/]
]

/** The anti-cheat that a file or folder of this name belongs to. */
export function antiCheatIn(name: string): string | undefined {
  const plain = name.toLowerCase()
  return SIGNS.find(([, files]) => files.test(plain))?.[0]
}

/** Online games that check players on their own servers, such as those with Valve's VAC. Names as `titleKey` gives them; a longer title that starts with one counts too. */
const ONLINE = [
  'counter strike', 'team fortress 2', 'team fortress classic', 'dota 2', 'left 4 dead', 'left 4 dead 2', 'garrys mod', 'day of defeat', 'deadlock', 'half life 2 deathmatch',
  'call of duty', 'overwatch', 'world of warcraft', 'diablo iii', 'diablo iv', 'diablo immortal', 'starcraft ii', 'hearthstone', 'heroes of the storm', 'warcraft iii', 'warcraft rumble',
  'league of legends', 'teamfight tactics', 'valorant', 'roblox', 'fortnite', 'rocket league', 'fall guys', 'pubg', 'apex legends', 'destiny 2', 'the finals', 'marvel rivals', 'rust', 'dayz', 'escape from tarkov',
  'path of exile', 'warframe', 'final fantasy xiv', 'final fantasy xi', 'black desert', 'lost ark', 'new world', 'the elder scrolls online', 'eve online', 'guild wars 2', 'throne and liberty', 'albion online', 'old school runescape', 'runescape',
  'war thunder', 'world of tanks', 'world of warships', 'halo infinite', 'sea of thieves', 'hunt showdown', 'tom clancys rainbow six siege', 'the first descendant',
  'genshin impact', 'honkai star rail', 'zenless zone zero', 'wuthering waves'
]
const ONLINE_STEAM = new Set(['10', '20', '30', '80', '240', '300', '320', '440', '500', '550', '570', '730', '4000', '1422450', '252490', '1938090', '578080', '1172470', '1085660'])
/** Their programs, for when the user added one under another name. */
const ONLINE_PROGRAM = /^(?:cs2|csgo|dota2|cod|overwatch|wow(?:classic)?|diablo (?:iii|iv)(?:64)?|sc2(?:_x64)?|hearthstone|league of legends|leagueclient|valorant.*|robloxplayerbeta|fortniteclient.*|rocketleague|destiny2|ffxiv_dx11|pathofexile.*|warframe(?:\.x64)?|exefile|gw2-64)\.exe$/

/** Whether the name or number of a game says that it watches its players. `folder`: the name of its folder, which the user cannot have changed here. */
export function isOnline(game: Pick<Game, 'store' | 'storeGameId' | 'title' | 'launch'>, folder: string): boolean {
  const steam = game.store === 'steam' ? game.storeGameId : game.launch?.steamAppId
  if (steam && ONLINE_STEAM.has(steam)) return true
  return [game.title, folder].map(titleKey).some((title) => ONLINE.some((name) => title === name || title.startsWith(`${name} `)))
}

export interface Look {
  block?: Block
  /** Another mod manager that puts files here. */
  manager?: string
}

const MOST_FOLDERS = 60_000
const MOST_DEPTH = 30
/** Folders read before a short rest. */
const PER_STEP = 40
const MANAGER = /^(?:vortex\.deployment.*\.json|__folder_managed_by_vortex)$/

/** Goes through the folder of a game and the names in it. `rest` can wait or end the look. */
export async function lookForAntiCheat(root: string, rest: () => Promise<void> = async () => undefined): Promise<Look> {
  const found = (name: string, path: string): Look | undefined => {
    const sign = antiCheatIn(name)
    if (sign) return { block: { why: 'antiCheat', name: sign, file: path } }
    return ONLINE_PROGRAM.test(name.toLowerCase()) ? { block: { why: 'online' } } : undefined
  }
  // The program can be in a folder inside the one with the anti-cheat.
  const above = win32.dirname(root)
  if (!isShared(above)) for (const name of await readdir(above).catch(() => [])) {
    const look = found(name, `..\\${name}`)
    if (look) return look
  }
  let manager: string | undefined
  let seen = 0
  let level = ['']
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > MOST_DEPTH) return { block: { why: 'tooLarge' } }
    const next: string[] = []
    for (const folder of level) {
      if (++seen > MOST_FOLDERS) return { block: { why: 'tooLarge' } }
      if (seen % PER_STEP === 0) await rest()
      let entries
      try {
        entries = await readdir(win32.join(root, folder), { withFileTypes: true })
      } catch {
        // What the app cannot look into could be an anti-cheat.
        return { block: { why: 'unreadable' } }
      }
      for (const entry of entries) {
        const path = win32.join(folder, entry.name)
        const look = found(entry.name, path)
        if (look) return look
        if (MANAGER.test(entry.name.toLowerCase())) manager = 'Vortex'
        if (entry.isDirectory()) next.push(path)
      }
    }
    level = next
  }
  return manager ? { manager } : {}
}
