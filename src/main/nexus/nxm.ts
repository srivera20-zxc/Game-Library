import { isDomain, isNumber } from '../mods/record'

/** The link that the site gives to a mod manager, for one file and for a short time. */
export interface NxmLink {
  domain: string
  modId: number
  fileId: number
  /** Proves the click on the site. Members with Premium get links without it. */
  key?: string
  expires?: number
}

/** Anything on the internet can open such a link, so only what fits exactly is one. */
export function parseNxm(raw: unknown): NxmLink | undefined {
  if (typeof raw !== 'string' || raw.length > 1000 || !/^nxm:\/\//i.test(raw) || /[\s\x00-\x1f\\]/.test(raw)) return undefined
  const url = URL.parse(raw)
  if (!url || url.protocol !== 'nxm:' || url.username || url.password || url.port) return undefined
  const domain = url.hostname.toLowerCase()
  const [, mod, file] = /^\/mods\/([1-9]\d{0,9})\/files\/([1-9]\d{0,11})\/?$/.exec(url.pathname) ?? []
  const [modId, fileId] = [Number(mod), Number(file)]
  if (!isDomain(domain) || !isNumber(modId) || !isNumber(fileId)) return undefined
  const key = url.searchParams.get('key') ?? undefined
  const expires = url.searchParams.get('expires') ?? undefined
  if (key === undefined && expires === undefined) return { domain, modId, fileId }
  if (key === undefined || expires === undefined || !/^[A-Za-z0-9_-]{4,200}$/.test(key) || !/^[1-9]\d{8,11}$/.test(expires)) return undefined
  return { domain, modId, fileId, key, expires: Number(expires) }
}

/** The link among the words that Windows starts a program with. */
export const nxmIn = (argv: string[]): string | undefined => argv.find((word) => /^nxm:/i.test(word))
