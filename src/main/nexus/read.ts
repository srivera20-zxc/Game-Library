import type { CollectionDetails, NexusCategory, NexusCollection, NexusDetails, NexusFacets, NexusFile, NexusGame, NexusMod, NexusNeed, NexusPage, NexusUpdate } from '../../shared/nexus'
import { versionsIn } from '../mods/game-version'
import type { Learned } from '../mods/record'
import { isSlug } from '../../shared/nexus'
import { isDomain, isNumber } from '../mods/record'
import { asArray, asCount, asObject } from '../providers/system'
import { isPicture, line, toBlocks } from './text'

/** What Nexus Mods answers, as the app uses it. Anything that does not fit is left out. */

const numberOf = (value: unknown): number | undefined => {
  const number = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value
  return isNumber(number) ? number : undefined
}
const dateOf = (value: unknown): string | undefined => {
  const time = typeof value === 'number' ? value * 1000 : Date.parse(typeof value === 'string' ? value : '')
  return Number.isFinite(time) && Math.abs(time) < 8e15 ? new Date(time).toISOString() : undefined
}
const pictureOf = (...values: unknown[]): string | undefined => values.find(isPicture)

export function readGame(raw: unknown): NexusGame | undefined {
  const { id, name, domainName, modCount } = asObject(raw)
  const number = numberOf(id)
  return number && isDomain(domainName) && line(name) ? { id: number, domain: domainName, name: line(name, 200), mods: asCount(modCount) ?? 0 } : undefined
}

export const MOD_FIELDS = 'modId name summary version author adultContent downloads endorsements updatedAt createdAt pictureUrl thumbnailUrl thumbnailLargeUrl status category fileSize tags { name } modCategory { name } uploader { name }'
const tagsOf = (raw: unknown): string[] => [...new Set(asArray(raw).map((one) => line(asObject(one).name, 100)).filter(Boolean))].slice(0, 60)
export function readMod(raw: unknown): NexusMod | undefined {
  const mod = asObject(raw)
  const modId = numberOf(mod.modId)
  const name = line(mod.name, 200)
  if (!modId || !name) return undefined
  const pictureUrl = pictureOf(mod.thumbnailUrl, mod.thumbnailLargeUrl, mod.pictureUrl)
  const category = line(asObject(mod.modCategory).name, 80) || line(mod.category, 80)
  const author = line(mod.author, 100)
  const uploader = line(asObject(mod.uploader).name, 100)
  const tags = tagsOf(mod.tags)
  const size = asCount(mod.fileSize)
  const createdAt = dateOf(mod.createdAt)
  return {
    modId, name, author, summary: line(mod.summary, 400), version: line(mod.version, 50), downloads: asCount(mod.downloads) ?? 0, endorsements: asCount(mod.endorsements) ?? 0,
    updatedAt: dateOf(mod.updatedAt) ?? dateOf(mod.createdAt) ?? new Date(0).toISOString(), ...(category && { category }), ...(pictureUrl && { pictureUrl }), ...(mod.adultContent === true && { adult: true as const }),
    ...(tags.length > 0 && { tags }), ...(size && { bytes: size * 1024 }), ...(uploader && uploader !== author && { uploader }), ...(createdAt && { createdAt })
  }
}

/** Trending mods in version 1, only by their number. */
export const readTrending = (raw: unknown): number[] => asArray(raw).flatMap((one) => { const { mod_id: id, available } = asObject(one); return available !== false && isNumber(id) ? [id] : [] })

export function readFacets(raw: unknown): NexusFacets | undefined {
  const { categoryName, tag, languageName } = asObject(raw)
  const list = (value: unknown): NexusFacets['tags'] => Object.entries(asObject(value)).flatMap(([name, count]) => (line(name, 100) && line(name, 100) === name && (asCount(count) ?? 0) > 0 ? [{ name, count: count as number }] : [])).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 500)
  const facets = { categories: list(categoryName).sort((a, b) => a.name.localeCompare(b.name, 'en')), tags: list(tag), languages: list(languageName) }
  return Object.values(facets).some((one) => one.length > 0) ? facets : undefined
}

const nextOf = (raw: unknown, page: number, size: number): { total?: number; next?: number } => {
  const { nodes, totalCount } = asObject(raw)
  const total = asCount(totalCount)
  return { ...(total !== undefined && { total }), ...(asArray(nodes).length === size && (total === undefined || (page + 1) * size < total) && { next: page + 1 }) }
}
export function readPage(raw: unknown, page: number, size: number): NexusPage {
  const { nodes, facetsData } = asObject(raw)
  const facets = page === 0 ? readFacets(facetsData) : undefined
  return { mods: asArray(nodes).flatMap((one) => readMod(one) ?? []), ...nextOf(raw, page, size), ...(facets && { facets }) }
}

/** What the app keeps with a mod: its category, what it needs, and the versions of the game that its tags name. */
export function readLearned(raw: unknown, gameId: number): Learned {
  const { modCategory, tags, modRequirements } = asObject(raw)
  const category = line(asObject(modCategory).name, 80)
  const needs = readNeeds(modRequirements, gameId).needs.flatMap(({ modId, name }) => (modId ? [{ modId, name }] : []))
  return { ...(category && { category }), ...(needs.length > 0 && { needs }), ...versionsIn(tagsOf(tags)) }
}

export const COLLECTION_FIELDS = 'slug name summary endorsements totalDownloads overallRating overallRatingCount updatedAt category { name } user { name } tileImage { url thumbnailUrl(size: med) } latestPublishedRevision { modCount totalSize adultContent }'
export function readCollections(raw: unknown, page: number, size: number): { collections: NexusCollection[]; total?: number; next?: number } {
  const collections = asArray(asObject(raw).nodes).flatMap((one): NexusCollection[] => {
    const { slug, name, summary, endorsements, totalDownloads, overallRating, overallRatingCount, updatedAt, category, user, tileImage, latestPublishedRevision } = asObject(one)
    const last = asObject(latestPublishedRevision)
    const title = line(name, 200)
    if (!isSlug(slug) || !title) return []
    const [value, count] = [Number(overallRating), asCount(overallRatingCount) ?? 0]
    const kind = line(asObject(category).name, 80)
    const pictureUrl = pictureOf(asObject(tileImage).thumbnailUrl, asObject(tileImage).url)
    const bytes = numberOf(last.totalSize)
    return [{
      slug, name: title, author: line(asObject(user).name, 100), summary: line(summary, 400), endorsements: asCount(endorsements) ?? 0, downloads: asCount(totalDownloads) ?? 0, mods: asCount(last.modCount) ?? 0, updatedAt: dateOf(updatedAt) ?? new Date(0).toISOString(),
      ...(count > 0 && value > 0 && value <= 100 && { rating: { value: Math.round(value), count } }), ...(kind && { category: kind }), ...(pictureUrl && { pictureUrl }), ...(bytes && { bytes }), ...(last.adultContent === true && { adult: true as const })
    }]
  })
  return { collections, ...nextOf(raw, page, size) }
}
/** What is in one. Only mods of this game count, because a collection can name others. */
export function readCollection(raw: unknown, gameId: number): CollectionDetails | undefined {
  const { revisionNumber, totalSize, installationInfo, gameVersions, externalResources, modFiles } = asObject(raw)
  const revision = numberOf(revisionNumber)
  if (!revision) return undefined
  const bytes = numberOf(totalSize)
  return {
    revision, words: toBlocks(installationInfo).map(({ text }) => text).join('\n').slice(0, 2000), gameVersions: asArray(gameVersions).map((one) => line(asObject(one).reference, 50)).filter(Boolean).slice(0, 20), ...(bytes && { bytes }),
    mods: asArray(modFiles).flatMap((one) => {
      const { optional, version, file: rawFile, fileId: id } = asObject(one)
      const file = asObject(rawFile)
      const mod = asObject(file.mod)
      const [modId, fileId] = [numberOf(mod.modId) ?? numberOf(file.modId), numberOf(file.fileId) ?? numberOf(id)]
      const name = line(mod.name, 200) || line(file.name, 200)
      if (!modId || !fileId || !name || numberOf(asObject(file.game).id) !== gameId) return []
      const [size, category, pictureUrl] = [numberOf(file.sizeInBytes), line(asObject(mod.modCategory).name, 80), pictureOf(mod.thumbnailUrl)]
      return [{
        modId, fileId, name, file: line(file.name, 200), version: line(version, 50) || line(file.version, 50), author: line(mod.author, 100), ...(size && { bytes: size }), ...(category && { category }), ...(pictureUrl && { pictureUrl }),
        ...(optional === true && { optional: true as const }), ...(((mod.status !== undefined && mod.status !== 'published') || file.category === 'REMOVED') && { gone: true as const })
      }]
    }).slice(0, 5000),
    elsewhere: asArray(externalResources).flatMap((one) => { const { name, optional } = asObject(one); const title = line(name, 200); return title ? [{ name: title, ...(optional === true && { optional: true as const }) }] : [] }).slice(0, 500)
  }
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
