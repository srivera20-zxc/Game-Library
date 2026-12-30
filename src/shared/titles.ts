import { normalise } from './collections'

/** What Microsoft adds to a title to name the version for Windows. It says nothing about which game it is. */
const VERSION =
  /[\s:–-]*(?:\((?:pc|windows(?: 10)?|game preview)\)|\b(?:for windows(?: 10)?|windows(?: 10)?(?: edition)?|pc(?: edition)?|(?:digital )?standard edition))\s*$/i

export function plainTitle(title: string): string {
  let plain = title.replace(/[™®©]/g, '').trim()
  while (VERSION.test(plain)) plain = plain.replace(VERSION, '')
  return plain || title
}

/** Equal for two stores' names of one game. */
export const titleKey = (title: string): string => normalise(plainTitle(title).replaceAll('&', ' and '))
