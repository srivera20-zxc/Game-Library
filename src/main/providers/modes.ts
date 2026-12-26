import { PLAY_MODES } from '../../shared/collections'
import type { PlayMode, VrSupport } from '../../shared/types'

/** In a fixed order, without repeats. undefined when nothing is left. */
export function tidyModes(found: Iterable<PlayMode>): PlayMode[] | undefined {
  const modes = new Set(found)
  if (modes.has('coop') || modes.has('couch')) modes.add('multiplayer')
  return modes.size > 0 ? PLAY_MODES.filter((mode) => modes.has(mode)) : undefined
}

/** From IStoreBrowseService/GetStoreCategories, Steam's own list of what its category numbers mean. */
const STEAM_MODES = new Map<unknown, PlayMode[]>([
  [2, ['single']],
  [1, ['multiplayer']],
  [20, ['multiplayer']], // MMO
  [27, ['multiplayer']], // Cross-platform multiplayer
  [49, ['multiplayer']], // PvP
  [36, ['multiplayer']], // Online PvP
  [47, ['multiplayer']], // LAN PvP
  [37, ['couch']], // Shared or split screen PvP
  [24, ['couch']], // Shared or split screen
  [9, ['coop']],
  [38, ['coop']], // Online co-op
  [48, ['coop']], // LAN co-op
  [39, ['coop', 'couch']] // Shared or split screen co-op
])

export const steamModes = (categoryIds: unknown[]): PlayMode[] | undefined => tidyModes(categoryIds.flatMap((id) => STEAM_MODES.get(id) ?? []))

/** 54 is VR Only, 53 is VR Supported, and 31 is the older VR Support. Without any category, Steam says nothing. */
export function steamVr(categoryIds: unknown[]): VrSupport | undefined {
  if (categoryIds.length === 0) return undefined
  return categoryIds.includes(54) ? 'only' : categoryIds.includes(53) || categoryIds.includes(31) ? 'supported' : 'none'
}

/** The names of attributes in Microsoft's catalogue, such as XblOnlineCoop, CoopSupportLocal or SharedSplitScreen. */
export function xboxModes(attributes: string[]): PlayMode[] | undefined {
  return tidyModes(
    attributes.flatMap((name): PlayMode[] => {
      if (/^SinglePlayer$/i.test(name)) return ['single']
      if (/^SharedSplitScreen$/i.test(name)) return ['couch']
      const mode = /co-?op/i.test(name) ? 'coop' : /multiplayer/i.test(name) ? 'multiplayer' : undefined
      if (!mode) return []
      return /local/i.test(name) ? [mode, 'couch'] : [mode]
    })
  )
}

/** Epic also has a Competitive tag, but it is on single-player games such as God of War. */
const EPIC_MODES: Record<string, PlayMode[]> = {
  'Single Player': ['single'],
  Multiplayer: ['multiplayer'],
  'Online Multiplayer': ['multiplayer'],
  MMO: ['multiplayer'],
  'Co-op': ['coop'],
  'Local Multiplayer': ['couch']
}

export const epicModes = (features: string[]): PlayMode[] | undefined => tidyModes(features.flatMap((name) => EPIC_MODES[name] ?? []))
