import type { NexusEvery, NexusGame, NexusMod, NexusUpdate } from '../../shared/nexus'
import { isDomain, isNumber } from '../mods/record'
import { asArray, asCount, asObject, asText } from '../providers/system'
import { isPicture } from './text'

/** What the app remembers about Nexus Mods. The key is not here. */
export interface SavedNexus {
  adult: boolean
  /** Which game there is which here, by the id of the game in the library. */
  games: Record<string, NexusGame & { chosen?: true }>
  /** When a game was looked at last, and the newer files that were found, by the id of the mod. `from`: the file that it is newer than. */
  checked: Record<string, { at: number; found: Record<string, NexusUpdate & { from: number }> }>
  every: NexusEvery
  /** Mods for later and those that were looked at, by game. The newest first. */
  later: Record<string, NexusMod[]>
  recent: Record<string, NexusMod[]>
}
export const MOST_LATER = 500
export const MOST_RECENT = 60

export const NO_NEXUS = (): SavedNexus => ({ adult: false, games: {}, checked: {}, every: 'day', later: {}, recent: {} })

function readCard(raw: unknown): NexusMod | undefined {
  const { modId, name, author, summary, version, downloads, endorsements, updatedAt, createdAt, category, pictureUrl, adult, tags, bytes, uploader } = asObject(raw)
  const words = [name, author, summary, version, updatedAt]
  if (!isNumber(modId) || !words.every((one) => typeof one === 'string' && one.length <= 1000) || !name) return undefined
  return {
    modId, name: name as string, author: author as string, summary: summary as string, version: version as string, updatedAt: updatedAt as string, downloads: asCount(downloads) ?? 0, endorsements: asCount(endorsements) ?? 0,
    ...(asText(category) && { category: asText(category) }), ...(typeof pictureUrl === 'string' && isPicture(pictureUrl) && { pictureUrl }), ...(adult === true && { adult }), ...(asCount(bytes) !== undefined && { bytes: bytes as number }),
    ...(asText(uploader) && { uploader: asText(uploader) }), ...(asText(createdAt) && { createdAt: asText(createdAt) }), ...(Array.isArray(tags) && { tags: tags.filter((one) => typeof one === 'string').slice(0, 60) })
  }
}
const cards = (value: unknown, most: number): Record<string, NexusMod[]> => Object.fromEntries(Object.entries(asObject(value)).map(([id, list]) => [id, asArray(list).flatMap((one) => readCard(one) ?? []).slice(0, most)]))

const entries = <T>(value: unknown, read: (one: Record<string, unknown>) => T | undefined): Record<string, T> =>
  Object.fromEntries(Object.entries(asObject(value)).flatMap(([id, one]) => {
    const known = read(asObject(one))
    return known === undefined ? [] : [[id, known]]
  }))

export function parseSavedNexus(raw: unknown): SavedNexus | undefined {
  if (raw !== asObject(raw)) return undefined
  const { adult, games, checked, every, later, recent } = asObject(raw)
  return {
    adult: adult === true, every: every === 'week' || every === 'never' ? every : 'day', later: cards(later, MOST_LATER), recent: cards(recent, MOST_RECENT),
    games: entries(games, ({ id, domain, name, mods, chosen }) => (isNumber(id) && isDomain(domain) && asText(name) ? { id, domain, name: asText(name)!.slice(0, 200), mods: asCount(mods) ?? 0, ...(chosen === true && { chosen }) } : undefined)),
    checked: entries(checked, ({ at, found }) => (asCount(at) === undefined ? undefined : {
      at: at as number,
      found: entries(found, ({ from, fileId, version, file, at: when, changes }) => (isNumber(from) && isNumber(fileId) && typeof version === 'string' && typeof file === 'string' && typeof when === 'string'
        ? { from, fileId, version, file, at: when, changes: asArray(changes).filter((one) => typeof one === 'string') } : undefined))
    }))
  }
}
