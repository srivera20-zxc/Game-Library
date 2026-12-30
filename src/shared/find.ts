import { normalise } from './collections'
import { titleKey } from './titles'

/** Finds games by names as people type them: with typing errors, in another order, with words missing or in short. */

/** Short forms, by what people type. A number after one stays a number, so "re4" works too. */
const SHORT: Record<string, string> = {
  ac: 'assassins creed', aoe: 'age of empires', aow: 'age of wonders', bf: 'battlefield', bg: 'baldurs gate', bl: 'borderlands', botw: 'breath of the wild',
  civ: 'civilization', cod: 'call of duty', coh: 'company of heroes', cp: 'cyberpunk', cs: 'counter strike', csgo: 'counter strike', ck: 'crusader kings', dbd: 'dead by daylight',
  dl: 'dying light', dmc: 'devil may cry', dos: 'divinity original sin', drg: 'deep rock galactic', dst: 'dont starve together', er: 'elden ring', ets: 'euro truck simulator', eu: 'europa universalis',
  ff: 'final fantasy', fh: 'forza horizon', fm: 'football manager', fo: 'fallout', gow: 'god of war', gta: 'grand theft auto', gtasa: 'grand theft auto san andreas', hl: 'half life',
  hoi: 'hearts of iron', hots: 'heroes of the storm', hzd: 'horizon zero dawn', kcd: 'kingdom come deliverance', ksp: 'kerbal space program', kotor: 'knights of the old republic',
  lotr: 'lord of the rings', me: 'mass effect', mgs: 'metal gear solid', mh: 'monster hunter', mhw: 'monster hunter world', mk: 'mortal kombat', msfs: 'microsoft flight simulator',
  nfs: 'need for speed', nms: 'no mans sky', poe: 'path of exile', pubg: 'playerunknowns battlegrounds', rdr: 'red dead redemption', re: 'resident evil', ror: 'risk of rain', rtw: 'rome total war',
  sf: 'street fighter', sh: 'silent hill', sts: 'slay the spire', swtor: 'star wars the old republic', tes: 'the elder scrolls', tf: 'team fortress', tlou: 'the last of us', tw: 'the witcher', twd: 'the walking dead',
  wow: 'world of warcraft', wh: 'warhammer', xcom: 'xcom', goty: 'game of the year', dlc: ''
}
/** These have their number in the middle or mean something else with it. */
const WHOLE: Record<string, string> = { l4d: 'left 4 dead', l4d2: 'left 4 dead 2', '40k': '40000', d4: 'diablo 4', d3: 'diablo 3', ds3: 'dark souls 3', ds2: 'dark souls 2', p5r: 'persona 5 royal', p4g: 'persona 4 golden', w40k: 'warhammer 40000', '7dtd': '7 days to die', bg3: 'baldurs gate 3' }

const ROMAN = new Map(['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi'].map((word, index) => [word, String(index + 1)]))
/** They say little about which game it is, so nothing is lost without them. */
const SMALL = new Set(['the', 'a', 'an', 'of', 'and'])
const EDITION = new Set(['edition', 'game', 'year', 'complete', 'definitive', 'deluxe', 'ultimate', 'gold', 'premium', 'enhanced', 'remastered', 'remaster', 'hd', 'standard', 'collection', 'bundle', 'digital', 'directors', 'cut', 'anniversary', 'special', 'redux', 'classic'])
/** Belongs to a game, but is not one. */
const ADDED = new Set(['soundtrack', 'dlc', 'pack', 'upgrade', 'skin', 'pass', 'artbook', 'costume', 'costumes', 'ost', 'season', 'currency', 'bonus'])
const isNumber = (word: string): boolean => /^\d+$/.test(word)

/** Writes short forms out. The rest stays as typed. */
export function spellOut(text: string): string {
  const words = text.split(/\s+/)
  return words
    .flatMap((word) => {
      const plain = normalise(word)
      if (Object.hasOwn(WHOLE, plain)) return WHOLE[plain]!
      const [, letters = '', number = ''] = /^([a-z]+)(\d*)$/.exec(plain) ?? []
      // Two letters alone can be a word, such as "me".
      const isShort = Object.hasOwn(SHORT, letters) && (letters.length > 2 || number !== '' || words.length > 1 && letters !== 'me')
      return isShort ? [SHORT[letters]!, number].filter(Boolean) : letters.length > 2 && number ? [letters, number] : word
    })
    .join(' ')
    .trim() || text
}

function wordsOf(text: string): string[] {
  const all = titleKey(text).split(' ').map((word, index) => (index > 0 && ROMAN.get(word)) || word)
  const telling = all.filter((word) => !SMALL.has(word))
  return telling.length > 0 ? telling : all
}

/** The same for a game and its editions. */
export const baseKey = (title: string): string => {
  const words = wordsOf(title)
  return words.filter((word) => !EDITION.has(word)).join(' ') || words.join(' ')
}

/** How many letters to change, add, leave out or swap. Stops counting above `most`. */
function distance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1
  let [before, last] = [[] as number[], Array.from({ length: b.length + 1 }, (_, i) => i)]
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1]
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (same ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1)
    }
    if (Math.min(...row) > most) return most + 1
    ;[before, last] = [last, row]
  }
  return last[b.length]!
}

/** From 0 to 1. Numbers have to be right, because Hades 2 is not Hades 3. */
function likeness(typed: string, word: string): number {
  if (typed === word) return 1
  if (isNumber(typed) || isNumber(word)) return 0
  if (typed.length >= 3 && word.startsWith(typed)) return 0.9
  const allowed = typed.length >= 7 ? 2 : typed.length >= 4 ? 1 : 0
  const off = allowed > 0 ? distance(typed, word, allowed) : 1
  return off > allowed ? 0 : off === 1 ? 0.75 : 0.6
}

interface Fit {
  /** Up to 100, for the same name. */
  score: number
  /** Every word was found without a typing error. */
  exact: boolean
  /** Which words of the title were found. */
  found: Set<string>
}

/** From this on, every word is there. */
export const GOOD_FIT = 70

/** undefined when a title has too little to do with what was typed. Give it text with short forms written out. */
export function fitOf(typed: string, title: string): Fit | undefined {
  const [query, words] = [wordsOf(typed), wordsOf(title)]
  if (!query[0]) return undefined
  if (titleKey(typed) === titleKey(title)) return { score: 100, exact: true, found: new Set(words) }
  if (query.join(' ') === words.join(' ')) return { score: 97, exact: true, found: new Set(words) }
  const [joined, whole] = [query.join(''), words.join('')]
  if (joined === whole) return { score: 95, exact: true, found: new Set(words) }
  if (query.length === 1 && joined.length >= 3 && joined === titleKey(title).split(' ').map((word) => word[0]).join('')) return { score: 85, exact: true, found: new Set(words) }

  const left = [...words]
  const places: number[] = []
  const found = new Set<string>()
  let [got, all, exact, named] = [0, 0, true, false]
  for (const word of query) {
    const weight = EDITION.has(word) ? 1 : isNumber(word) ? 4 : Math.min(word.length, 8)
    all += weight
    const like = left.map((other) => likeness(word, other))
    const best = Math.max(0, ...like)
    const at = like.indexOf(best)
    if (best === 0 || at < 0) { exact &&= EDITION.has(word); continue }
    got += weight * best
    exact &&= best >= 0.9
    named ||= !isNumber(word) && !EDITION.has(word)
    found.add(left[at]!)
    places.push(words.indexOf(left[at]!))
    left.splice(at, 1)
  }
  // "starwars" and "star wars"
  if (!exact && joined.length >= 6 && whole.startsWith(joined)) return { score: 88, exact: true, found }
  const share = got / all
  if (share < 0.6 || (!named && query.some((word) => !isNumber(word) && !EDITION.has(word)))) return undefined
  const rest = left.filter((word) => !EDITION.has(word))
  const inOrder = places.every((place, index) => index === 0 || place > places[index - 1]!)
  const extra = rest.some((word) => ADDED.has(word)) && !query.some((word) => ADDED.has(word)) ? 8 : 0
  return { score: share * 72 + (inOrder ? 4 : 0) + 12 * (1 - rest.length / Math.max(1, words.length)) + (places[0] === 0 ? 3 : 0) + (left.length === rest.length ? 1 : 0) - extra, exact, found }
}

/** The best fit first. The same fit keeps its order. Nothing typed keeps all. */
export function rankTitles<T extends { title: string }>(typed: string, items: T[]): { item: T; fit: Fit }[] {
  const text = spellOut(typed)
  return items.flatMap((item) => { const fit = fitOf(text, item.title); return fit ? [{ item, fit }] : [] }).sort((a, b) => b.fit.score - a.fit.score)
}

/** For a list that the user narrows down while typing. A word that fits as typed counts more than a guess. */
export function searchTitles<T extends { title: string }>(typed: string, items: T[]): T[] {
  const text = normalise(typed)
  if (!text) return items
  const plain = items.filter(({ title }) => normalise(title).includes(text))
  if (plain.length > 0) return plain
  return rankTitles(typed, items).map(({ item }) => item)
}

/** What was typed, in the words of a title that is known. undefined when none is close, or nothing would change. */
export function correct(typed: string, titles: Iterable<string>): string | undefined {
  const text = spellOut(typed)
  let best: { title: string; fit: Fit } | undefined
  for (const title of titles) {
    const fit = fitOf(text, title)
    if (fit && fit.score > (best?.fit.score ?? 0)) best = { title, fit }
  }
  // A word that no title explains may be the one that matters.
  if (!best || best.fit.found.size < wordsOf(text).filter((word) => !EDITION.has(word)).length) return undefined
  const { found } = best.fit
  const words = best.title.replace(/[™®©]/g, '').split(/\s+/).filter((word, index) => { const plain = normalise(word); return found.has(plain) || (index > 0 && found.has(ROMAN.get(plain) ?? '')) })
  const corrected = words.map((word) => word.replace(/[:,–—-]+$/, '')).join(' ')
  return corrected && normalise(corrected) !== normalise(text) ? corrected : undefined
}

/** The one word that says most, to look for when all of them find nothing. */
export function tellingWord(typed: string): string | undefined {
  const words = wordsOf(spellOut(typed)).filter((word) => !isNumber(word) && !EDITION.has(word) && word.length >= 3)
  return words.sort((a, b) => b.length - a.length)[0]
}
