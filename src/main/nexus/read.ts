import type { NexusCategory, NexusDetails, NexusFile, NexusGame, NexusMod, NexusNeed, NexusPage, NexusUpdate } from '../../shared/nexus'
import { isDomain, isNumber } from '../mods/record'
import { asArray, asCount, asObject } from '../providers/system'
import { line, toBlocks } from './text'

/** What Nexus Mods answers, as the app uses it. Anything that does not fit is left out. */

const numberOf = (value: unknown): number | undefined => {
  const number = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value
  return isNumber(number) ? number : undefined
}
const dateOf = (value: unknown): string | undefined => {
  const time = typeof value === 'number' ? value * 1000 : Date.parse(typeof value === 'string' ? value : '')
  return Number.isFinite(time) && Math.abs(time) < 8e15 ? new Date(time).toISOString() : undefined
}
/** Pictures come only from the site's own places. */
const PICTURES = /^https:\/\/(?:staticdelivery|images)\.nexusmods\.com\//
const pictureOf = (...values: unknown[]): string | undefined => values.find((value): value is string => typeof value === 'string' && value.length < 1000 && PICTURES.test(value) && URL.canParse(value))

export function readGame(raw: unknown): NexusGame | undefined {
  const { id, name, domainName, modCount } = asObject(raw)
  const number = numberOf(id)
  return number && isDomain(domainName) && line(name) ? { id: number, domain: domainName, name: line(name, 200), mods: asCount(modCount) ?? 0 } : undefined
}

export const MOD_FIELDS = 'modId name summary version author adultContent downloads endorsements updatedAt createdAt pictureUrl thumbnailUrl thumbnailLargeUrl status category'
export function readMod(raw: unknown): NexusMod | undefined {
  const mod = asObject(raw)
  const modId = numberOf(mod.modId)
  const name = line(mod.name, 200)
  if (!modId || !name) return undefined
  const pictureUrl = pictureOf(mod.thumbnailUrl, mod.thumbnailLargeUrl, mod.pictureUrl)
  const category = line(mod.category, 80)
  return {
    modId, name, author: line(mod.author, 100), summary: line(mod.summary, 400), version: line(mod.version, 50), downloads: asCount(mod.downloads) ?? 0, endorsements: asCount(mod.endorsements) ?? 0,
    updatedAt: dateOf(mod.updatedAt) ?? dateOf(mod.createdAt) ?? new Date(0).toISOString(), ...(category && { category }), ...(pictureUrl && { pictureUrl }), ...(mod.adultContent === true && { adult: true as const })
  }
}

/** Trending mods come from version 1, with other names for the same things. */
export function readOldMod(raw: unknown): NexusMod | undefined {
  const mod = asObject(raw)
  if (mod.available === false || (mod.status !== undefined && mod.status !== 'published')) return undefined
  return readMod({ modId: mod.mod_id, name: mod.name, summary: mod.summary, version: mod.version, author: mod.author, adultContent: mod.contains_adult_content, downloads: mod.mod_downloads, endorsements: mod.endorsement_count, updatedAt: mod.updated_timestamp, createdAt: mod.created_timestamp, pictureUrl: mod.picture_url })
}

export function readPage(raw: unknown, page: number, size: number): NexusPage {
  const { nodes, totalCount } = asObject(raw)
  const total = asCount(totalCount)
  const all = asArray(nodes)
  return { mods: all.flatMap((one) => readMod(one) ?? []), ...(total !== undefined && { total }), ...(all.length === size && (total === undefined || (page + 1) * size < total) && { next: page + 1 }) }
}

const CATEGORIES: Record<string, NexusCategory> = { MAIN: 'main', UPDATE: 'update', OPTIONAL: 'optional', OLD_VERSION: 'old', MISCELLANEOUS: 'other', ARCHIVED: 'archived' }
export const FILE_FIELDS = 'fileId name version category groupId date sizeInBytes size uri description changelogText'
export interface ReadFile extends NexusFile {
  /** Versions of one file have the same. */
  group?: number
  /** The name of the archive. */
  archive: string
}
export function readFiles(raw: unknown): ReadFile[] {
  return asArray(raw).flatMap((one): ReadFile[] => {
    const file = asObject(one)
    const fileId = numberOf(file.fileId)
    const category = CATEGORIES[String(file.category)]
    const at = dateOf(file.date)
    if (!fileId || !category || !at) return []
    const archive = line(file.uri, 250).split(/[\\/]/).at(-1)!
    // The round number in thousands is not exact, so it only stands in.
    const bytes = numberOf(file.sizeInBytes)
    const group = numberOf(file.groupId)
    return [{
      fileId, name: line(file.name, 200) || archive || `File ${fileId}`, version: line(file.version, 50), category, at, archive, ...(bytes && { bytes }), ...(group && { group }),
      description: toBlocks(file.description), changes: asArray(file.changelogText).map((text) => line(text, 500)).filter(Boolean).slice(0, 100),
      ...(/\.\w+$/.test(archive) && !/\.(?:zip|7z|rar)$/i.test(archive) && { unsupported: true as const })
    }]
  }).sort((a, b) => b.at.localeCompare(a.at) || b.fileId - a.fileId)
}
export const plainFile = ({ group: _, archive: __, ...file }: ReadFile): NexusFile => file

export function readNeeds(raw: unknown, gameId: number): { needs: NexusNeed[]; expansions: string[] } {
  const { nexusRequirements, dlcRequirements } = asObject(raw)
  return {
    needs: asArray(asObject(nexusRequirements).nodes).flatMap((one): NexusNeed[] => {
      const { modId, modName, notes, externalRequirement, gameId: game } = asObject(one)
      const name = line(modName, 200)
      const number = numberOf(modId)
      const isHere = number !== undefined && externalRequirement !== true && numberOf(game) === gameId
      return name ? [{ name, ...(line(notes) && { notes: line(notes) }), ...(isHere ? { modId: number } : { elsewhere: true as const }) }] : []
    }),
    expansions: asArray(dlcRequirements).map((one) => line(asObject(asObject(one).gameExpansion).name, 200)).filter(Boolean)
  }
}

export function readDetails(raw: unknown, files: ReadFile[], gameId: number): Omit<NexusDetails, 'changes'> | undefined {
  const mod = readMod(raw)
  const { description, createdAt, status, modRequirements, directDownloadEnabled, pictureUrl, thumbnailLargeUrl } = asObject(raw)
  if (!mod) return undefined
  const largeUrl = pictureOf(thumbnailLargeUrl, pictureUrl)
  return { ...mod, ...(largeUrl && { largeUrl }), createdAt: dateOf(createdAt) ?? mod.updatedAt, description: toBlocks(description), ...readNeeds(modRequirements, gameId), files: files.map(plainFile), ...(directDownloadEnabled === true && { direct: true as const }), ...(status !== 'published' && { closed: true as const }) }
}

/** By version, with the newest first as far as their numbers tell. */
export function readChanges(raw: unknown): NexusDetails['changes'] {
  return Object.entries(asObject(raw))
    .map(([version, lines]) => ({ version: line(version, 50), lines: asArray(lines).map((text) => line(text, 500)).filter(Boolean).slice(0, 100) }))
    .filter(({ version, lines }) => version && lines.length > 0)
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))
    .slice(0, 40)
}

/** The newest file that takes the place of this one. Authors keep versions of one file together, and only those count. */
export function newerFile(files: ReadFile[], fileId: number): NexusUpdate | undefined {
  const mine = files.find((file) => file.fileId === fileId)
  if (!mine?.group) return undefined
  // An old version is not an update, even if it was uploaded later than this one.
  const newest = files.find(({ group, category, at }) => group === mine.group && category !== 'old' && category !== 'archived' && at > mine.at)
  if (!newest) return undefined
  const changes = files.filter(({ group, at }) => group === mine.group && at > mine.at && at <= newest.at).flatMap((file) => file.changes)
  return { fileId: newest.fileId, version: newest.version, file: newest.name, at: newest.at, changes: [...new Set(changes)].slice(0, 60) }
}
