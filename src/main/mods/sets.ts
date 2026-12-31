import type { ImportedSet } from '../../shared/mods'
import { MOST_MOD_NOTE } from '../../shared/mods'
import { asArray, asObject } from '../providers/system'
import { isDomain, isNumber, type SavedGame, type SavedMod, type SavedSet } from './record'

/** Sets of mods as files, for other people or another PC. They hold names, versions, numbers on Nexus Mods, notes and the order, and nothing about this PC. */

const FORMAT = 'game-library-mods'
export const MOST_SET_BYTES = 2 * 1024 * 1024
const MOST_MODS = 5000

export interface SetFile {
  name: string
  game: string
  domain?: string
  mods: { name: string; version?: string; on: boolean; notes?: string; nexus?: { modId: number; fileId: number } }[]
}

/** `set`: without one, the mods as they are now. */
export function writeSet(game: SavedGame, set: SavedSet | undefined, mods: SavedMod[]): string {
  const known = new Map(mods.map((mod) => [mod.id, mod]))
  const chosen = set ? set.mods.flatMap(({ id, on }) => { const mod = known.get(id); return mod ? [{ mod, on }] : [] }) : mods.map((mod) => ({ mod, on: mod.on }))
  const domain = chosen.find(({ mod }) => mod.nexus)?.mod.nexus?.domain
  return JSON.stringify({
    format: FORMAT, version: 1, name: set?.name ?? 'Mods', game: game.title, ...(domain && { nexusGame: domain }),
    // The last one wins.
    mods: chosen.map(({ mod: { name, nexus, notes }, on }) => ({ name, on, ...(nexus?.version && { version: nexus.version }), ...(nexus && nexus.domain === domain && { nexusMod: nexus.modId, nexusFile: nexus.fileId }), ...(notes && { notes }) }))
  }, undefined, 2)
}

/** The words of somebody else, as one line. */
const line = (value: unknown, most: number): string => (typeof value === 'string' ? value.slice(0, most * 4).replace(/[\s\x00-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, most) : '')
const lines = (value: unknown, most: number): string => (typeof value === 'string' ? value.slice(0, most * 2).replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, most) : '')

/** Takes only what it knows. Anything else in the file is left out, and a file of another kind is none. */
export function readSet(text: string): SetFile | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return undefined
  }
  const { format, version, name, game, nexusGame, mods } = asObject(raw)
  if (format !== FORMAT || version !== 1 || !Array.isArray(mods) || mods.length > MOST_MODS) return undefined
  const list = asArray(mods).flatMap((one): SetFile['mods'] => {
    const mod = asObject(one)
    const title = line(mod.name, 80)
    if (!title) return []
    const [kind, notes] = [line(mod.version, 50), lines(mod.notes, MOST_MOD_NOTE)]
    const hasPage = isDomain(nexusGame) && isNumber(mod.nexusMod) && isNumber(mod.nexusFile)
    return [{ name: title, on: mod.on === true, ...(kind && { version: kind }), ...(notes && { notes }), ...(hasPage && { nexus: { modId: mod.nexusMod as number, fileId: mod.nexusFile as number } }) }]
  })
  return list.length === 0 ? undefined : { name: line(name, 80) || 'Imported', game: line(game, 200), ...(isDomain(nexusGame) && { domain: nexusGame }), mods: list }
}

/** What of a set is here already: the same page on Nexus Mods, or else the same name. */
export function compareSet(file: SetFile, mods: SavedMod[], title: string): Omit<ImportedSet, 'token'> {
  const taken = new Set<string>()
  const find = (one: SetFile['mods'][number]): SavedMod | undefined => {
    const free = mods.filter(({ id }) => !taken.has(id))
    const same = one.nexus && free.filter(({ nexus }) => nexus?.modId === one.nexus!.modId && nexus.domain === file.domain)
    return same?.find(({ nexus }) => nexus!.fileId === one.nexus!.fileId) ?? same?.[0] ?? free.find(({ name }) => name.toLowerCase() === one.name.toLowerCase())
  }
  const domain = mods.find(({ nexus }) => nexus)?.nexus?.domain
  const other = file.domain && domain ? file.domain !== domain : file.game.toLowerCase() !== title.toLowerCase()
  return {
    name: file.name, game: file.game, ...(other && { other: true as const }),
    mods: file.mods.map((one) => {
      const mod = find(one)
      if (mod) taken.add(mod.id)
      return { ...one, ...(mod && { have: { id: mod.id, name: mod.name, ...(mod.nexus?.version && { version: mod.nexus.version }) } }) }
    })
  }
}

/** The set as it is saved. What is not here yet waits for its file from Nexus Mods. */
export function toSaved(id: string, name: string, { mods }: Pick<ImportedSet, 'mods'>): SavedSet {
  const wants = mods.flatMap((one, at) => (!one.have && one.nexus ? [{ at, on: one.on, name: one.name, ...one.nexus }] : []))
  return { id, name, mods: mods.flatMap(({ have, on }) => (have ? [{ id: have.id, on }] : [])), ...(wants.length > 0 && { wants }) }
}

/** Puts a new mod in its place in the sets that wait for it. */
export function fillSets(sets: SavedSet[], mod: SavedMod): SavedSet[] {
  if (!mod.nexus) return sets
  const { modId } = mod.nexus
  return sets.map((set) => {
    const want = set.wants?.find((one) => one.modId === modId)
    if (!want) return set
    const wants = set.wants!.filter((one) => one !== want)
    // Those before it that are still missing have no place yet.
    const place = want.at - wants.filter(({ at }) => at < want.at).length
    const { wants: _, ...rest } = set
    return { ...rest, mods: set.mods.toSpliced(place, 0, { id: mod.id, on: want.on }), ...(wants.length > 0 && { wants }) }
  })
}
