import { asObject } from '../providers/system'

/** Of the account, only what the app needs: the name and the email that Nexus Mods sends along are not kept. */
export interface NexusKey {
  key: string
  premium: boolean
  /** Nexus Mods turned it down. */
  expired?: true
}

/** Loose, because Nexus Mods does not say what its keys look like. It has nothing that could end a header. */
export const isNexusKey = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9+/=_.-]{20,1000}$/.test(value)

export function parseNexusKey(raw: unknown): NexusKey | undefined {
  const { key, premium, expired } = asObject(raw)
  return isNexusKey(key) ? { key, premium: premium === true, ...(expired === true && { expired }) } : undefined
}
