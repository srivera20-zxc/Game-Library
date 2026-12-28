import { TRAILER_HOST } from '../../shared/trailers'
import { asObject, fetchJson, realSystem, type System } from './system'

const FILE = /^[\w-]+(?:\/[\w-]+)*\/microtrailer\.webm$/

/** The address of a short silent loop from the game's trailer, as Steam shows when you point at a game. */
export function readClip(data: unknown): string | undefined {
  const items = asObject(asObject(data).response).store_items
  const { highlights, other_trailers: others } = asObject(asObject(Array.isArray(items) ? items[0] : undefined).trailers)
  const trailers = [highlights, others].flatMap((list) => (Array.isArray(list) ? list.map(asObject) : []))
  const files = [...trailers.filter((trailer) => trailer.all_ages === true), ...trailers]
    .flatMap(({ microtrailer }) => (Array.isArray(microtrailer) ? microtrailer.map((file) => asObject(file).filename) : []))
  const file = files.find((name): name is string => typeof name === 'string' && FILE.test(name))
  return file && `${TRAILER_HOST}/store_trailers/${file}`
}

/** Finds the clip of one game at a time, when the user opens it. Sends the game's number on Steam and nothing else. */
export class SteamClips {
  /** An empty text: Steam has none. A failed request is not kept, so it is asked again. */
  private readonly known = new Map<string, string>()

  constructor(private readonly system: System = realSystem) {}

  async find(appId: string): Promise<string | undefined> {
    const known = this.known.get(appId)
    if (known !== undefined) return known || undefined
    const input = { ids: [{ appid: Number(appId) }], context: { language: 'english', country_code: 'US' }, data_request: { include_trailers: true } }
    try {
      const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`
      const clip = readClip(await fetchJson(this.system, url, { attempts: 1, timeoutMs: 8_000 }))
      this.known.set(appId, clip ?? '')
      return clip
    } catch {
      return undefined
    }
  }
}
