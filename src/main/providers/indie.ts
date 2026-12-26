import { normalise } from '../../shared/collections'
import type { SteamTag } from './genres'

const INDIE_TAG = 492
/** Well-known indie games have more than this. Rocket League and Child of Light have half of it. */
const MIN_INDIE_SHARE = 0.25

/**
 * Companies whose games nobody means by indie. Matched as whole words in the names that stores give.
 * Publishers known for indie games, such as Annapurna, Devolver or Team17, do not belong here.
 */
const LARGE = new RegExp(
  `\\b(?:${`2k|343 industries|activision|amazon games?|amazon game studios|asobo|astragon|atlus|avalanche studios|bandai namco|behaviour interactive|bethesda|blizzard
  bohemia interactive|bungie|capcom|cd projekt|cognosphere|crystal dynamics|crytek|deep silver|digital extremes|disney|double fine|ea|electronic arts|embark studios
  epic dev test account|epic games|fatshark|focus entertainment|fromsoftware|frontier developments|funcom|gaijin|game freak|gameloft|gearbox|grinding gear games
  hi rez studios|hoyoverse|inxile|io interactive|jagex|koei tecmo|kojima productions|konami|krafton|kuro games|larian|level infinite|lucasarts|lucasfilm|microsoft
  mihoyo|nacon|ncsoft|neowiz|netease|nexon|nintendo|obsidian|outright games|paradox interactive|pearl abyss|plaion|playstation|psyonix|quantic dream|rebellion
  remedy entertainment|riot games|rockstar games|saber interactive|sega|sony|square enix|studio wildcard|take two|techland|tencent|thq nordic|tripwire|ubisoft|valve
  wargaming|warner bros|wb games|xbox game studios`.split(/\||\n\s*/).join('|')})\\b`
)

export interface IndieEvidence {
  /** Votes for Steam's Indie tag, as a share of the votes for the game's top tag. 0 when it is not among the tags. */
  share?: number
  /** Developers and publishers, as the stores spell them. */
  companies?: string[]
  /** Whether the store entry, which the developer fills in, lists the game as Indie. */
  declared?: boolean
}

export function indieShare(tags: SteamTag[]): number {
  const most = Math.max(0, ...tags.map(({ weight }) => weight))
  return most > 0 ? (tags.find(({ id }) => id === INDIE_TAG)?.weight ?? 0) / most : 0
}

/**
 * Not being called indie proves nothing. Steam returns only a game's top 20 tags, and Among Us, Abiotic Factor
 * and INDIKA have neither the tag nor the genre. So "not indie" needs a large company.
 */
export function judgeIndie({ share = 0, companies = [], declared }: IndieEvidence): boolean | undefined {
  if (share >= MIN_INDIE_SHARE) return true
  if (companies.some((name) => LARGE.test(normalise(name)))) return false
  return declared || undefined
}
