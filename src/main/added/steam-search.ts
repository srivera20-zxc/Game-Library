import { normalise } from '../../shared/collections'
import type { Game, SteamOption } from '../../shared/types'
import { detailsOf, fetchSteamStoreItems, fetchSteamTagNames, mapSteamStoreItems, type SteamStoreItem } from '../providers/steam'
import { plainTitle } from '../providers/steam-lookup'
import { fetchJson, realSystem, type System } from '../providers/system'
import type { Clues } from './titles'

const GAME = 0
const MOST_SEARCHES = 4
const MOST_OPTIONS = 8

/** What an added game takes from its page on Steam. */
export type SteamDetails = Pick<Game, 'coverUrl' | 'heroUrl' | 'description' | 'genres' | 'modes' | 'vr' | 'indie' | 'released' | 'companies'>

/** Finds games in Steam's public store by their title. Sends the title and nothing else. */
export class SteamSearch {
  private readonly known = new Map<string, SteamStoreItem>()
  private tagNames: ReadonlyMap<number, string> = new Map()

  constructor(private readonly system: System = realSystem) {}

  /** The best ones first. Throws when Steam does not answer. */
  async find(title: string): Promise<SteamOption[]> {
    const input = {
      search_term: plainTitle(title),
      max_results: 10,
      filters: { type_filters: { include_games: true } },
      context: { language: 'english', country_code: 'US' },
      data_request: { include_assets: true, include_basic_info: true, include_release: true, include_tag_count: 20 }
    }
    const url = `https://api.steampowered.com/IStoreQueryService/SearchSuggestions/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`
    const items = mapSteamStoreItems(await fetchJson(this.system, url, { attempts: 2, timeoutMs: 8_000 }))
    const options = [...items].flatMap(([appId, item]) => this.option(appId, item))
    const exact = (option: SteamOption): number => Number(sameTitle(option.title, title))
    return options.sort((a, b) => exact(b) - exact(a)).slice(0, MOST_OPTIONS)
  }

  /** `sure`: the first option has exactly the number or title that was found on this PC. */
  async identify({ titles, steamAppId }: Clues): Promise<{ options: SteamOption[]; sure: boolean }> {
    if (steamAppId) {
      const item = (await fetchSteamStoreItems([steamAppId], this.system)).get(steamAppId)
      const options = item ? this.option(steamAppId, item) : []
      if (options.length > 0) return { options, sure: true }
    }
    const all = new Map<string, SteamOption>()
    for (const title of titles.slice(0, MOST_SEARCHES)) {
      const options = await this.find(title)
      const exact = options.filter((option) => sameTitle(option.title, title))
      if (exact.length > 0) return { options, sure: exact.length === 1 }
      for (const option of options) all.set(option.appId, all.get(option.appId) ?? option)
    }
    return { options: [...all.values()].slice(0, MOST_OPTIONS), sure: false }
  }

  /** undefined when Steam did not answer or does not know the game. */
  async details(appId: string): Promise<SteamDetails | undefined> {
    const [items, names] = await Promise.all([
      this.known.has(appId) ? this.known : fetchSteamStoreItems([appId], this.system),
      this.tagNames.size > 0 ? this.tagNames : fetchSteamTagNames(this.system)
    ])
    this.tagNames = names
    const item = items.get(appId)
    if (!item?.title) return undefined
    const { coverUrl, heroUrl, description, companies } = item
    return { coverUrl, heroUrl, description, companies, ...detailsOf(item, names) }
  }

  /** When these games came out. Leaves out what Steam does not say. */
  async dates(appIds: string[]): Promise<Map<string, string>> {
    const items = await fetchSteamStoreItems(appIds, this.system)
    return new Map([...items].flatMap(([appId, { released }]) => (released ? [[appId, released]] : [])))
  }

  private option(appId: string, item: SteamStoreItem): SteamOption[] {
    if (!item.title || item.type !== GAME) return []
    this.known.set(appId, item)
    return [{ appId, title: item.title, ...(item.released && { year: Number(item.released.slice(0, 4)) }), ...(item.companies?.[0] && { company: item.companies[0] }), ...(item.coverUrl && { coverUrl: item.coverUrl }) }]
  }
}

const sameTitle = (a: string, b: string): boolean => normalise(plainTitle(a)) === normalise(plainTitle(b))
