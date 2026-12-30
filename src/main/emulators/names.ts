import { MIXED, SYSTEM_IDS, SYSTEMS, typesOf, type KnownSystem, type OwnSystem, type SystemId } from '../../shared/emulators'

/** Reads titles, regions and discs from file names, and systems from the names of folders. Parts come from GameIndex: see THIRD_PARTY_NOTICES.md. */

export interface NameParts {
  title: string
  region?: string
  languages?: string[]
  /** For example `Rev 1`. */
  revision?: string
  disc?: number
  /** Not a game by itself: a BIOS, an update or extra content. */
  extra?: true
}

const REGIONS: Record<string, string> = Object.fromEntries([
  ...['USA', 'Europe', 'Japan', 'World', 'Asia', 'Australia', 'Korea', 'Brazil', 'China', 'Taiwan', 'Hong Kong', 'Russia', 'France', 'Germany', 'Spain', 'Italy', 'Netherlands', 'Sweden', 'Norway', 'Denmark', 'Finland', 'Poland', 'Portugal', 'Mexico', 'Canada', 'India', 'New Zealand', 'UK', 'Scandinavia', 'Latin America', 'PAL', 'NTSC'].map((name) => [name.toLowerCase(), name]),
  ['us', 'USA'], ['u', 'USA'], ['eu', 'Europe'], ['eur', 'Europe'], ['e', 'Europe'], ['jp', 'Japan'], ['jpn', 'Japan'], ['j', 'Japan'], ['w', 'World'], ['ntsc-u', 'USA'], ['ntsc-j', 'Japan'], ['pal-e', 'Europe'], ['united kingdom', 'UK']
])
const LANGUAGES = new Set(['en', 'fr', 'de', 'es', 'it', 'ja', 'ko', 'zh', 'pt', 'ru', 'nl', 'pl', 'sv', 'no', 'da', 'fi', 'tr', 'cs', 'hu', 'el', 'ar', 'he', 'th', 'vi', 'id', 'sk', 'ro', 'bg', 'uk', 'ca', 'hr'])
/** They stay in the title, because the game is not the same as without them. */
const VERSIONS = /^(?:beta|proto(?:type)?|demo|sample|kiosk|promo|unl|pirate|hack|homebrew|alpha|preview)(?:[ -]?[\d.]+)?$/i
const DISC = /^(?:disc|disk|cd|dvd|side)[ _.-]*(\d{1,2}|[a-h])(?:\s*of\s*\d+)?$/i
const LOOSE_DISC = /[\s_.-]+(?:disc|disk|cd|dvd)[ _.-]*(\d{1,2})(?:\s*of\s*\d+)?$/i
const REVISION = /^(?:rev(?:ision)?[ .]?[\w.]+|v\d[\w.]*)$/i
const EXTRA = /^(?:bios|firmware|update|upd|dlc|add-?on|patch)$/i
const SYSTEM_FILE = /^(?:scph[-_ ]?\d+\w*|bios\w*|dc_(?:boot|flash)|sega_\d+\w?|mpr-\d+\w*|neogeo|gba?_bios|gbc_bios|disksys|syscard\d?|firmware|mcpx[\w.]*|\[bios\].*)$/i
/** What some managers for the PlayStation 2 put in front of the name. */
const SERIAL = /^[A-Z]{4}[-_ ]?\d{3}[._]?\d{2}[-_. ]+(?=\S)/
const ARTICLE = /^(.+), (The|A|An|Le|La|Les|Der|Die|Das|El|Los|Las|Il)(?=$| - )(.*)$/

const TAGS = /\(([^()]*)\)|\[([^[\]]*)\]/g

const discNumber = (text: string): number => (/^\d+$/.test(text) ? Number(text) : text.toLowerCase().charCodeAt(0) - 96)

/** `name`: without its ending. */
export function readName(name: string): NameParts {
  const parts: NameParts = { title: '' }
  const versions: string[] = []
  const languages: string[] = []
  const plain = name.replace(TAGS, (_, round?: string, square?: string) => {
    const tag = (round ?? square ?? '').trim()
    const words = tag.split(/\s*,\s*/)
    const disc = DISC.exec(tag)
    if (disc) parts.disc ??= discNumber(disc[1]!)
    else if (EXTRA.test(tag)) parts.extra = true
    else if (words.every((word) => Object.hasOwn(REGIONS, word.toLowerCase()))) parts.region ??= [...new Set(words.map((word) => REGIONS[word.toLowerCase()]!))].join(', ')
    else if (words.every((word) => word.split('+').every((one) => LANGUAGES.has(one.slice(0, 2).toLowerCase()) && /^[a-z]{2}(?:-[a-z]+)?$/i.test(one)))) languages.push(...words.flatMap((word) => word.split('+')))
    else if (REVISION.test(tag)) parts.revision ??= tag
    else if (VERSIONS.test(tag)) versions.push(tag)
    return ' '
  })
  if (languages.length > 0) parts.languages = [...new Set(languages.map((one) => `${one[0]!.toUpperCase()}${one.slice(1).toLowerCase()}`))]
  if (SYSTEM_FILE.test(name.trim())) parts.extra = true
  let title = plain.replace(SERIAL, '').trim()
  // Without any space, dots, lines and dashes stand for them.
  if (!/\s/.test(name.replace(TAGS, '').trim())) title = title.replace(/[._]+|(?<=\D)-(?=\D)/g, ' ')
  title = title.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
  const loose = LOOSE_DISC.exec(title)
  if (loose && loose.index > 0) {
    parts.disc ??= Number(loose[1])
    title = title.slice(0, loose.index)
  }
  title = title.replace(/\s+(?:rev[ .]?[\d.]+|v\d+(?:[ .]\d+)*)$/i, '').replace(/[\s-]+$/, '').replace(ARTICLE, '$2 $1$3').trim()
  parts.title = [title || name.trim(), ...versions.map((one) => `(${one})`)].join(' ').slice(0, 120)
  return parts
}

/** What stays the same when a file gets another ending or moves. Each disc of a game gives the same. */
export const nameKey = (name: string): string =>
  name
    .replace(/[([]\s*(?:disc|disk|cd|dvd|side)[ _.-]*(?:\d{1,2}|[a-h])(?:\s*of\s*\d+)?\s*[)\]]/gi, ' ')
    .replace(LOOSE_DISC, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

/** For comparing titles: without accents, signs and case. */
export const titleKey = (title: string): string =>
  title.replace(/[™®©]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const HINTS: [RegExp, KnownSystem][] = [
  [/\b(?:ps ?vita|psvita|playstation ?vita|vita)\b/, 'vita'],
  [/\b(?:psp|playstation portable)\b/, 'psp'],
  [/\b(?:ps ?4|playstation ?4)\b/, 'ps4'],
  [/\b(?:ps ?3|playstation ?3)\b/, 'ps3'],
  [/\b(?:ps ?2|playstation ?2)\b/, 'ps2'],
  [/\b(?:ps ?1|psx|playstation(?: ?1)?)\b/, 'ps1'],
  [/\b(?:wii ?u)\b/, 'wiiu'],
  [/\bwii\b/, 'wii'],
  [/\b(?:game ?cube|gcn?|ngc)\b/, 'gamecube'],
  [/\b(?:snes|sfc|super (?:nintendo|nes|famicom)\w*|super nintendo entertainment system)\b/, 'snes'],
  [/\b(?:nes|famicom|fds|nintendo entertainment system)\b/, 'nes'],
  [/\b(?:n64|nintendo ?64)\b/, 'n64'],
  [/\b(?:gba|game ?boy advance)\b/, 'gba'],
  [/\b(?:gbc|game ?boy colou?r)\b/, 'gbc'],
  [/\b(?:gb|game ?boy)\b/, 'gb'],
  [/\b(?:n?3ds|nintendo ?3ds)\b/, '3ds'],
  [/\b(?:nds|nintendo ?ds|ds)\b/, 'ds'],
  [/\b(?:switch|nintendo ?switch|nsw)\b/, 'switch'],
  [/\b(?:genesis|mega ?drive)\b/, 'genesis'],
  [/\bsaturn\b/, 'saturn'],
  [/\b(?:dreamcast|dc)\b/, 'dreamcast'],
  [/\b(?:xbox ?360|x360)\b/, 'xbox360'],
  [/\bxbox\b/, 'xbox'],
  [/\b(?:atari ?2600|2600|vcs)\b/, 'atari2600'],
  [/\b(?:pc ?engine|turbografx\w*|tg ?16|pce(?:ngine)?(?:cd)?)\b/, 'pcengine'],
  [/\b(?:neo ?geo)\b/, 'neogeo'],
  [/\b(?:arcade|mame|fbneo|fba|cps\d?)\b/, 'arcade']
]

/** The system that a folder with this name is for. */
export function hintOf(folder: string, own: readonly OwnSystem[] = []): SystemId | undefined {
  const name = folder.toLowerCase().replace(/[_.()[\]-]+/g, ' ')
  return own.find((one) => one.name.toLowerCase() === name.trim())?.id ?? HINTS.find(([pattern]) => pattern.test(name))?.[1]
}

/** Types of files that only one system has. */
const ONLY = new Map<string, KnownSystem>()
for (const type of new Set(SYSTEM_IDS.flatMap((id) => [...SYSTEMS[id][1]]))) {
  const systems = SYSTEM_IDS.filter((id) => (SYSTEMS[id][1] as readonly string[]).includes(type))
  if (systems.length === 1) ONLY.set(type, systems[0]!)
}
// Both can be other things.
ONLY.delete('app')
ONLY.delete('elf')
ONLY.delete('gz')

export const systemOfType = (type: string, own: readonly OwnSystem[] = []): SystemId | undefined => ONLY.get(type) ?? own.find(({ types }) => types.includes(type))?.id
/** Whether any system has files of this type. Archives count only where a folder says for which system they are. */
export const isGameType = (type: string, system: SystemId, own: readonly OwnSystem[] = []): boolean =>
  system === MIXED ? SYSTEM_IDS.some((id) => typesOf(id).includes(type)) || own.some(({ types }) => types.includes(type)) || ARCHIVE.has(type) : typesOf(system, own).includes(type) || ARCHIVE.has(type)
export function groupBy<T, K>(list: readonly T[], keyOf: (one: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const one of list) groups.set(keyOf(one), [...(groups.get(keyOf(one)) ?? []), one])
  return groups
}
export const ARCHIVE: ReadonlySet<string> = new Set(['zip', '7z'])
