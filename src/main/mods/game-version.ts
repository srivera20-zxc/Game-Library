import { readdir } from 'node:fs/promises'
import { win32 } from 'node:path'
import { titleKey } from '../../shared/titles'
import { readExeInfo } from '../added/exe-info'
import type { Learned } from './record'

/** Which version of a game is installed, and whether a mod was made for an older one. Says nothing where that is not sure. */

const OTHERS = /^(?:unins|setup|crash|unitycrash|vc_?redist|dxsetup|.*(?:launcher|settings|config|server|editor|crashhandler|modding))/i

/** From the program that has the name of the game, or the only one that there is. */
export async function versionOfGame(root: string, title: string): Promise<string | undefined> {
  const programs = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isFile() && /\.exe$/i.test(entry.name)).map(({ name }) => name)
  const names = new Set([title, win32.basename(root)].map((name) => titleKey(name).replace(/ /g, '')))
  const likely = programs.filter((name) => !OTHERS.test(name))
  const program = programs.find((name) => names.has(titleKey(name.slice(0, -4)).replace(/ /g, ''))) ?? (likely.length === 1 ? likely[0] : undefined)
  const version = program && (await readExeInfo(win32.join(root, program))).version?.trim()
  return version && /^\d{1,4}(?:\.\d{1,9}){1,3}$/.test(version) ? version : undefined
}

const WORDS = /^(broken in )?version (\d{1,4}(?:\.\d{1,6}){1,3})\b(?!.*android)/i
/** What the tags of a mod say about versions of the game, such as `Version 1.6 Compatible`. */
export function versionsIn(tags: string[]): Pick<Learned, 'made' | 'broken'> {
  const found = tags.flatMap((tag) => { const [, broken, version] = WORDS.exec(tag) ?? []; return version && (broken || /compatible/i.test(tag)) ? [{ broken: broken !== undefined, version }] : [] })
  const list = (wanted: boolean): string[] => [...new Set(found.filter(({ broken }) => broken === wanted).map(({ version }) => version))]
  const [made, broken] = [list(false), list(true)]
  return { ...(made.length > 0 && { made }), ...(broken.length > 0 && { broken }) }
}

const parts = (version: string): number[] => version.split('.').map(Number)
/** Compares as many numbers as the shorter one has. */
function compare(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}

/** The newest version that a mod is made for, when the game is newer. Some programs carry the number of their engine, so the first number has to be the same. */
export function olderThan(now: string | undefined, { made = [], broken = [] }: Learned): string | undefined {
  if (!now) return undefined
  const mine = made.filter((version) => parts(version)[0] === parts(now)[0])
  if (mine.some((version) => compare(version, now) === 0)) return undefined
  if (broken.some((version) => parts(version)[0] === parts(now)[0] && compare(version, now) === 0)) return mine.sort(compare).at(-1) ?? 'an older version'
  const newest = mine.sort(compare).at(-1)
  return newest && compare(newest, now) < 0 ? newest : undefined
}
