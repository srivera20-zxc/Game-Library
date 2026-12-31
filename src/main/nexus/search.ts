import type { CollectionQuery, NexusMod, NexusQuery, NexusSort } from '../../shared/nexus'

/** Turns what the user chose into a question for Nexus Mods, and answers the same question for mods that the app keeps. */

type Op = 'EQUALS' | 'NOT_EQUALS' | 'WILDCARD' | 'GTE' | 'LTE'
const is = <T>(value: T, op: Op = 'EQUALS'): { value: T; op: Op }[] => [{ value, op }]
const each = <T>(values: T[], op: Op = 'EQUALS'): { value: T; op: Op }[] => values.map((value) => ({ value, op }))

/** The site finds nothing at all when there are brackets, colons or quotes among the words. */
export const plainWords = (text: string): string => text.replace(/[^\p{L}\p{N}'’.&-]+/gu, ' ').replace(/(^|\s)-+/g, '$1').trim()

const DAY = 24 * 60 * 60
const KB_IN_MB = 1024
/** The most mods that are left out by their number. */
const MOST_HIDDEN = 300

const FIELDS: Record<Exclude<NexusSort, 'random' | 'trending'>, { by: string; up?: true }> = {
  relevance: { by: 'relevance' }, likes: { by: 'endorsements' }, downloads: { by: 'downloads' }, added: { by: 'createdAt' }, updated: { by: 'updatedAt' }, name: { by: 'name', up: true }, size: { by: 'size' }
}

export interface Around {
  gameId: number
  adult: boolean
  now: number
  /** The mods of this game that the app has. */
  mine: number[]
  /** Only these. */
  only?: number[]
}

/** `postFilter` has the categories, because the site counts how many mods each category has before it uses that one. */
export function askFor(query: NexusQuery, { gameId, adult, now, mine, only }: Around): { filter: object; postFilter?: object; sort: object[] } {
  const { author, categories, tags, noTags, languages, period, size, downloads, likes, direct, hideMine, sort, turned, seed } = query
  const search = plainWords(query.search)
  const by = plainWords(author)
  const inner = [
    ...(by ? [{ op: 'OR', author: is(by, 'WILDCARD'), uploader: is(by, 'WILDCARD') }] : []),
    ...(tags.length + noTags.length > 0 ? [{ op: 'AND', tag: [...each(tags), ...each(noTags, 'NOT_EQUALS')] }] : []),
    ...(languages.length > 0 ? [{ op: 'OR', languageName: each(languages) }] : []),
    ...(only ? [{ op: 'OR', modId: each(only.map(String)) }] : []),
    ...(size.min && size.max ? [{ op: 'AND', fileSize: is(size.max * KB_IN_MB, 'LTE') }] : [])
  ]
  // Times are in seconds, and rounded so that the same question can use the last answer.
  const since = period && String(Math.floor(now / 1000 / 3600) * 3600 - period.days * DAY)
  const filter = {
    op: 'AND', gameId: is(String(gameId)), status: is('published'), ...(!adult && { adultContent: is(false) }), ...(search && { name: is(search, 'WILDCARD') }),
    ...(since && { [period!.of === 'added' ? 'createdAt' : 'updatedAt']: is(since, 'GTE') }), ...(sort === 'updated' && !turned && { hasUpdated: is(true) }),
    ...(size.min ? { fileSize: is(size.min * KB_IN_MB, 'GTE') } : size.max && { fileSize: is(size.max * KB_IN_MB, 'LTE') }),
    ...(downloads && { downloads: is(downloads, 'GTE') }), ...(likes && { endorsements: is(likes, 'GTE') }), ...(direct && { directDownloadEnabled: is(true) }),
    ...(hideMine && mine.length > 0 && { modId: each(mine.slice(0, MOST_HIDDEN).map(String), 'NOT_EQUALS') }), ...(inner.length > 0 && { filter: inner })
  }
  const field = FIELDS[sort === 'random' || sort === 'trending' ? 'likes' : sort === 'relevance' && !search ? 'likes' : sort]
  const direction = Boolean(field.up) !== Boolean(turned) ? 'ASC' : 'DESC'
  return { filter, ...(categories.length > 0 && { postFilter: { op: 'OR', categoryName: each(categories) } }), sort: [sort === 'random' ? { random: { seed: seed ?? 1 } } : { [field.by]: { direction } }] }
}

const has = (list: string[] | undefined, wanted: string): boolean => list?.some((one) => one.toLowerCase() === wanted.toLowerCase()) ?? false
/** The same filters for mods that were saved. What was not saved with them does not count against them. */
export function sift(mods: NexusMod[], query: NexusQuery, { adult, now, mine }: Pick<Around, 'adult' | 'now' | 'mine'>): NexusMod[] {
  const words = (text: string): string[] => plainWords(text).toLowerCase().split(' ').filter(Boolean)
  const holds = (text: string, wanted: string[]): boolean => wanted.every((word) => text.toLowerCase().includes(word))
  const [search, author] = [words(query.search), words(query.author)]
  const { categories, tags, noTags, period, size, downloads = 0, likes = 0, hideMine, sort, turned, seed = 1 } = query
  const kept = mods.filter((mod) => (adult || !mod.adult) && holds(mod.name, search) && holds(`${mod.author} ${mod.uploader ?? ''}`, author)
    && (categories.length === 0 || has(categories, mod.category ?? '')) && tags.every((tag) => has(mod.tags, tag)) && !noTags.some((tag) => has(mod.tags, tag))
    && (!period || Date.parse((period.of === 'added' ? mod.createdAt : mod.updatedAt) ?? '') >= now - period.days * DAY * 1000)
    && (!size.min || (mod.bytes ?? 0) >= size.min * 1024 ** 2) && (!size.max || mod.bytes === undefined || mod.bytes <= size.max * 1024 ** 2)
    && mod.downloads >= downloads && mod.endorsements >= likes && !(hideMine && mine.includes(mod.modId)))
  const by: Partial<Record<NexusSort, (a: NexusMod, b: NexusMod) => number>> = {
    likes: (a, b) => b.endorsements - a.endorsements, downloads: (a, b) => b.downloads - a.downloads, added: (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
    updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt), name: (a, b) => a.name.localeCompare(b.name), size: (a, b) => (b.bytes ?? 0) - (a.bytes ?? 0),
    random: (a, b) => mix(a.modId, seed) - mix(b.modId, seed)
  }
  const order = by[sort]
  if (!order) return kept
  return turned ? kept.toSorted((a, b) => order(b, a)) : kept.toSorted(order)
}
const mix = (id: number, seed: number): number => Math.imul(id ^ seed, 0x9e3779b1) >>> 0

const COLLECTIONS = { likes: 'endorsements', downloads: 'downloads', rating: 'rating', updated: 'updatedAt', added: 'createdAt' }
export function askForCollections({ search, sort }: CollectionQuery, domain: string, adult: boolean): { filter: object; sort: object[] } {
  const words = plainWords(search)
  return {
    filter: { op: 'AND', gameDomain: is(domain), collectionStatus: is('listed'), ...(!adult && { adultContent: is(false) }), ...(words && { name: is(words, 'WILDCARD') }) },
    sort: [{ [COLLECTIONS[sort]]: { direction: 'DESC' } }]
  }
}
