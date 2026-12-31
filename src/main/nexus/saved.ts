import type { NexusGame, NexusUpdate } from '../../shared/nexus'
import { isDomain, isNumber } from '../mods/record'
import { asArray, asCount, asObject, asText } from '../providers/system'

/** What the app remembers about Nexus Mods. The key is not here. */
export interface SavedNexus {
  adult: boolean
  /** Which game there is which here, by the id of the game in the library. */
  games: Record<string, NexusGame & { chosen?: true }>
  /** When a game was looked at last, and the newer files that were found, by the id of the mod. `from`: the file that it is newer than. */
  checked: Record<string, { at: number; found: Record<string, NexusUpdate & { from: number }> }>
}

export const NO_NEXUS = (): SavedNexus => ({ adult: false, games: {}, checked: {} })

const entries = <T>(value: unknown, read: (one: Record<string, unknown>) => T | undefined): Record<string, T> =>
  Object.fromEntries(Object.entries(asObject(value)).flatMap(([id, one]) => {
    const known = read(asObject(one))
    return known === undefined ? [] : [[id, known]]
  }))

export function parseSavedNexus(raw: unknown): SavedNexus | undefined {
  if (raw !== asObject(raw)) return undefined
  const { adult, games, checked } = asObject(raw)
  return {
    adult: adult === true,
    games: entries(games, ({ id, domain, name, mods, chosen }) => (isNumber(id) && isDomain(domain) && asText(name) ? { id, domain, name: asText(name)!.slice(0, 200), mods: asCount(mods) ?? 0, ...(chosen === true && { chosen }) } : undefined)),
    checked: entries(checked, ({ at, found }) => (asCount(at) === undefined ? undefined : {
      at: at as number,
      found: entries(found, ({ from, fileId, version, file, at: when, changes }) => (isNumber(from) && isNumber(fileId) && typeof version === 'string' && typeof file === 'string' && typeof when === 'string'
        ? { from, fileId, version, file, at: when, changes: asArray(changes).filter((one) => typeof one === 'string') } : undefined))
    }))
  }
}
