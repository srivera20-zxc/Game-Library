import { readFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { FoundMod } from '../../shared/mods'
import { asArray, asObject, asText, chunk, isMissing, type System } from '../providers/system'
import { parseVdf, vdfObject, vdfText } from '../providers/vdf'
import { readLibraryList } from '../storage/steam-leftovers'
import { idOf } from './places'

/** Mods from the Steam Workshop. Steam looks after them, so the app only reads its list, and asks Steam's public service for their names. */

const NAMES_URL = 'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/'
const AT_ONCE = 100
const MOST_NAMES = 1000

export const isItem = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)

/** The items in one of Steam's `appworkshop` files, with their sizes. */
export function readWorkshop(text: string): Map<string, number> {
  const installed = vdfObject(vdfObject(parseVdf(text).appworkshop).workshopitemsinstalled)
  return new Map(Object.entries(installed).filter(([id]) => isItem(id)).map(([id, item]) => [id, Number(vdfText(vdfObject(item).size)) || 0]))
}

/** By game, in every library. A library that is not there has none. */
export class Workshop {
  private readonly names = new Map<string, string>()

  constructor(private readonly options: { steamRoot(): Promise<string | undefined>; system: Pick<System, 'fetch'> }) {}

  async libraries(): Promise<string[]> {
    const root = await this.options.steamRoot().catch(() => undefined)
    if (!root) return []
    const listed = await readFile(win32.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8').then(readLibraryList).catch(() => [])
    return [...new Map([root, ...listed.map((one) => one.root)].map((path) => [win32.normalize(path).toLowerCase().replace(/\\+$/, ''), path])).values()]
  }

  async items(appId: string, libraries: string[]): Promise<FoundMod[]> {
    const items = new Map<string, number>()
    for (const library of libraries) {
      const text = await readFile(win32.join(library, 'steamapps', 'workshop', `appworkshop_${appId}.acf`), 'utf8').catch((error: unknown) => {
        if (!isMissing(error)) console.error('A list of the Steam Workshop could not be read.')
      })
      try {
        for (const [id, bytes] of text ? readWorkshop(text) : []) items.set(id, bytes)
      } catch {
        // Steam may be writing it. The next look finds it complete.
      }
    }
    return [...items].map(([item, bytes]) => ({ id: idOf(`workshop ${item}`), name: this.names.get(item) ?? `Workshop item ${item}`, from: 'Steam Workshop', item, ...(bytes > 0 && { bytes }) }))
  }

  /** Whether any new name was found. Without the internet, the numbers stay. */
  async learnNames(items: string[]): Promise<boolean> {
    let news = false
    for (const some of chunk(items.filter((item) => !this.names.has(item)).slice(0, MOST_NAMES), AT_ONCE)) {
      const body = new URLSearchParams([['itemcount', String(some.length)], ...some.map((id, i): [string, string] => [`publishedfileids[${i}]`, id])])
      try {
        const response = await this.options.system.fetch(NAMES_URL, { method: 'POST', body, signal: AbortSignal.timeout(15_000) })
        if (!response.ok) return news
        for (const one of asArray(asObject(asObject(await response.json()).response).publishedfiledetails)) {
          const { publishedfileid, title } = asObject(one)
          const name = asText(title)?.replace(/[\x00-\x1f]+/g, ' ').slice(0, 120)
          if (!isItem(publishedfileid) || !name) continue
          this.names.set(publishedfileid, name)
          news = true
        }
      } catch {
        return news
      }
    }
    return news
  }
}
