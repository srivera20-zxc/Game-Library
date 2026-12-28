import { readdir, readFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import { normalise } from '../../shared/collections'
import { asObject, asText } from '../providers/system'
import { readExeInfo } from './exe-info'
import { gameFolder, isShared } from './folder'

export interface Clues {
  /** The most likely title first. Never empty. */
  titles: string[]
  /** The game's number on Steam, when a file beside the program gives it. */
  steamAppId?: string
}

/** Names of engines, tools and installers, which many programs carry instead of their own. */
const GENERIC =
  /^(?:unity(?: player)?|unreal ?engine|ue[45]?(?: ?game)?|bootstrap ?packaged ?game|electron|godot(?: engine)?|game ?maker.*|nw ?js|ren ?py|python|java.*|openjdk.*|rpg ?maker.*|adobe.*|microsoft.*|windows.*|setup|install(?:er)?|launcher|start(?:er)?|run|main|play|game|the game|app(?:lication)?|client|project|my ?(?:project|game)|default ?company|todo.*|product ?name|shipping)$/i
/** Steam's own test game. Many programs use its number while they are being made. */
const TEST_APP = '480'

const BUILD = /[\s._-]+(?:win(?:32|64|gdk|dows)?|x(?:64|86)|32 ?bit|64 ?bit|shipping|release|retail|final|dx(?:9|1[12])|d3d1[12]|vulkan|launcher)$/i

/** `HollowKnight-Win64-Shipping.exe` reads `Hollow Knight`. */
export function spellOut(name: string): string {
  let plain = name.replace(/\.exe$/i, '')
  while (BUILD.test(plain)) plain = plain.replace(BUILD, '')
  plain = plain.replace(/[_.]+/g, ' ').trim()
  if (!plain.includes(' ')) {
    plain = plain
      .replace(/-/g, ' ')
      .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
      .replace(/(\p{L}{4})(\d)/gu, '$1 $2')
  }
  return plain.replace(/\s+/g, ' ').trim()
}

/** `Hades II [v1.2.3] (GOG)` reads `Hades II`. */
export function tidyFolder(name: string): string {
  const plain = name
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/[\s._-]+(?:v(?:er(?:sion)?)?\.? ?\d[\w.]*|build[\s._-]?\d+|\d+(?:\.\d+){2,}|gog|portable).*$/i, '')
    .trim()
  return spellOut(plain || name)
}

export async function findClues(exe: string): Promise<Clues> {
  const beside = win32.dirname(exe)
  const root = gameFolder(exe)
  const folders = [...new Set([beside, root])]
  const own = !isShared(root)
  const file = win32.basename(exe)
  const [info, gog, unity, appId] = await Promise.all([
    readExeInfo(exe),
    own ? firstOf(folders, readGog) : undefined,
    readUnity(win32.join(beside, `${file.slice(0, -4)}_Data`, 'app.info')),
    // In a folder that many games share, the file can belong to another one.
    own ? firstOf(folders, readAppId) : undefined
  ])
  const named = [gog, info.product && spellOut(info.product), own ? tidyFolder(win32.basename(root)) : undefined, unity, info.description && spellOut(info.description), spellOut(file)]
  const seen = new Set<string>()
  const titles = named.flatMap((title) => {
    const plain = title?.replace(/[™®©]/g, '').trim()
    if (!plain || plain.length > 100 || GENERIC.test(plain) || seen.has(normalise(plain))) return []
    seen.add(normalise(plain))
    return [plain]
  })
  return { titles: titles.length > 0 ? titles : [spellOut(file) || file], ...(appId && appId !== TEST_APP && { steamAppId: appId }) }
}

async function firstOf(folders: string[], read: (folder: string) => Promise<string | undefined>): Promise<string | undefined> {
  for (const folder of folders) {
    const found = await read(folder).catch(() => undefined)
    if (found) return found
  }
  return undefined
}

/** GOG leaves a small file with the title. Extra content has one too, which names the game it belongs to. */
async function readGog(folder: string): Promise<string | undefined> {
  for (const file of (await readdir(folder)).filter((name) => /^goggame-\d+\.info$/i.test(name)).slice(0, 20)) {
    const { gameId, rootGameId, name } = asObject(JSON.parse(await readFile(win32.join(folder, file), 'utf8')))
    if (gameId === rootGameId && asText(name)) return asText(name)
  }
  return undefined
}

/** The company on the first line, and the name on the second. */
const readUnity = (path: string): Promise<string | undefined> => readFile(path, 'utf8').then((text) => asText(text.split(/\r?\n/)[1]), () => undefined)

const readAppId = async (folder: string): Promise<string | undefined> => /^\s*([1-9]\d{0,9})\s*$/.exec(await readFile(win32.join(folder, 'steam_appid.txt'), 'utf8'))?.[1]
