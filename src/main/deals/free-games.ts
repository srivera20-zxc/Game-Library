import { isPageName, type FreeGame } from '../../shared/deals'
import { asArray, asObject, asText, httpsUrl } from '../providers/system'

/** https://www.gamerpower.com/api-read: free without a key, with a link back to them. */
export const GIVEAWAYS_URL = 'https://www.gamerpower.com/api/giveaways?platform=pc&type=game'

const DAY_MS = 24 * 60 * 60 * 1000
/** The well-known shops, in the order in which their games show. */
const SHOPS: [platform: string, name: string][] = [['epic games store', 'Epic Games'], ['steam', 'Steam'], ['gog', 'GOG'], ['ubisoft', 'Ubisoft Store']]
/** "Some Game (Epic Games) Giveaway" and "Some Game (Steam) Key Giveaway" */
const TITLE = /^(.+?)\s*(?:\(([^()]+)\))?\s*(?:(?:steam |pc )?key\s+)?giveaway$/i
const PAGE = /^https:\/\/www\.gamerpower\.com\/open\/([^/?#]+)$/

/** Full games for PC that can be claimed now. The well-known shops come first, and then what ends first. */
export function readGiveaways(body: unknown, now: number): FreeGame[] {
  const games = asArray(body).flatMap((raw): FreeGame[] => {
    const { type, status, platforms, title, worth, end_date: end, image, open_giveaway_url: open } = asObject(raw)
    const page = PAGE.exec(asText(open) ?? '')?.[1]
    const on = (asText(platforms) ?? '').toLowerCase().split(/\s*,\s*/)
    const [, name = asText(title), from] = TITLE.exec(asText(title) ?? '') ?? []
    if (type !== 'Game' || status !== 'Active' || !on.includes('pc') || !name || !isPageName(page) || /\b(?:beta|alpha|playtest|demo)\b/i.test(name)) return []
    const known = SHOPS.find(([platform]) => on.includes(platform))?.[1]
    const shop = known ?? (/^itch\.?io$/i.test(from ?? '') ? 'itch.io' : from) ?? 'Another store'
    const price = /^\$(\d{1,4}\.\d\d)$/.exec(asText(worth) ?? '')?.[1]
    // The time zone is not given, so only the day is of use, and it lasts a little longer somewhere.
    const until = /^\d{4}-\d\d-\d\d(?=[ T])/.exec(asText(end) ?? '')?.[0]
    if (until && !(Date.parse(until) + 1.5 * DAY_MS > now)) return []
    const pictureUrl = httpsUrl(image)
    return [{ page, title: name.slice(0, 200), shop: shop.slice(0, 40), big: known !== undefined, ...(price && { worth: Math.round(Number(price) * 100) }), ...(until && { until }), ...(pictureUrl && { pictureUrl }) }]
  })
  return games.sort((a, b) => Number(b.big) - Number(a.big) || (a.until ?? '9').localeCompare(b.until ?? '9') || a.title.localeCompare(b.title))
}
