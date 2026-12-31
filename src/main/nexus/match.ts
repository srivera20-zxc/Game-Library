import { normalise } from '../../shared/collections'
import { baseKey, rankTitles } from '../../shared/find'
import type { NexusGame } from '../../shared/nexus'
import { plainTitle, titleKey } from '../../shared/titles'

const EDITION = /[\s:–-]*\b(?:game of the year|goty|complete|definitive|deluxe|ultimate|gold|premium|enhanced|anniversary|digital|standard|legendary|director'?s cut)(?:\s+(?:deluxe|digital))*(?:\s+edition)?\s*$/i
const partsOf = (title: string): string[] => plainTitle(title).split(/\s*:\s+|\s+[–-]\s+/).map((part) => part.trim()).filter((part) => part.length > 2)

/** What to look for, because the site finds only names with exactly these words in them. */
export function guesses(title: string): string[] {
  const plain = plainTitle(title)
  const short = plain.replace(EDITION, '')
  return [...new Set([plain, short, ...partsOf(short), ...partsOf(plain), short.replace(/^the\s+/i, '')])].filter((one) => one.length > 1).slice(0, 8)
}

/** The game that this is for sure, and what else it could be. */
export function matchGame(title: string, found: NexusGame[]): { game?: NexusGame; others: NexusGame[] } {
  const ranked = [...new Set([...rankTitles(title, found.map((game) => ({ title: game.name, game }))).map(({ item }) => item.game), ...found])]
  const whole = titleKey(title)
  // "The Elder Scrolls V: Skyrim Special Edition" is only "Skyrim Special Edition" there. One word alone could be another game.
  const last = titleKey(partsOf(title).at(-1) ?? '')
  const game = found.find(({ name }) => titleKey(name) === whole)
    ?? found.find(({ name }) => normalise(name).split(' ').length > 1 && titleKey(name) === last)
    ?? found.find(({ name }) => baseKey(name) === baseKey(title))
  return { ...(game && { game }), others: ranked.filter((one) => one !== game).slice(0, 8) }
}
