import { win32 } from 'node:path'
import { isLicenceFile, isProgram, nameOf } from '../mods/names'
import { isInside, samePath } from '../storage/steam-leftovers'

/** What never goes into a backup and never comes out of one. The user can add to this and cannot take from it. */

/** Folders that games and browsers fill again by themselves, and those where a browser inside a game keeps what it knows about its user. */
const FOLDERS = /^(?:(?:.*[ _-])?caches?|.*cache|cache[ _-]?(?:data|storage)|cache2|blob_storage|.*crash(?:es|pad|reports?|[ _-]?dumps?|[ _-]?logs?)|dumps|logs?|te?mp|cookies|local storage|session storage|indexeddb|databases|service worker|web applications|ebwebview|webview2?|.*\.webview2|webcache.*|shaders?(?:[ _-]?cache)?|sentry|\.sentry-native|backtrace|telemetry|analytics|\.git)$/i
/** Sign-ins and what is written beside them. Steam's own files are here too, although no place of a game should have them. */
const SECRETS = /^(?:.*\.ssf|ssfn\w*|(?:loginusers|config|localconfig|sharedconfig|remotecache|steam_autocloud)\.vdf|cookies(?:\..*|-journal)?|login data.*|web data.*|trust tokens.*|local state|(?:secure )?preferences|logins\.json|key[34]\.db|.*\.(?:pem|pfx|p12|ppk|kdbx)|id_(?:rsa|ed25519|ecdsa)(?:\.pub)?|\.env|\.netrc)$/i
const SIGN_IN = /(?:^|[ ._-])(?:(?:auth|access|refresh|login|session|bearer|user|account)[ ._-]?tokens?|tokens?|credentials?|passwords?|authentication|oauth\d?|session(?:id|key))(?:[ ._-]|$)/i
const TEXT_TYPE = /^\.?(?:json|xml|txt|ini|cfg|dat|bin|db|sqlite|yaml|yml|toml|plist)?$/i
const RUBBISH = /(?:^(?:thumbs\.db|desktop\.ini|\.ds_store)|\.(?:log(?:\.\d+)?|dmp|mdmp|etl|shadercache|upipelinecache|ushaderprecache|game-library-part))$/i

/** Why a file stays out, or undefined when it can go in. `path`: from the place of the saves. */
export function isNeverCopied(path: string): boolean {
  const name = nameOf(path)
  const folders = path.split('\\').slice(0, -1)
  return folders.some((folder) => FOLDERS.test(folder)) || SECRETS.test(name) || (SIGN_IN.test(name) && TEXT_TYPE.test(win32.extname(name))) || RUBBISH.test(name) || isProgram(name) || isLicenceFile(name)
}
export const isSkippedFolder = (name: string): boolean => FOLDERS.test(name)

/** `*` stands for any letters and `?` for one. Never slow, whatever the pattern is. */
function fits(text: string, pattern: string): boolean {
  let [at, to, star, mark] = [0, 0, -1, 0]
  while (at < text.length) {
    if (to < pattern.length && (pattern[to] === '?' || pattern[to] === text[at]) && pattern[to] !== '*') {
      at++
      to++
    } else if (pattern[to] === '*') {
      star = to++
      mark = at
    } else if (star >= 0) {
      to = star + 1
      at = ++mark
    } else return false
  }
  while (pattern[to] === '*') to++
  return to === pattern.length
}

/** A pattern without a folder counts for every file and folder of that name. */
export function ignores(patterns: string[]): (path: string) => boolean {
  const plain = patterns.map((pattern) => pattern.trim().toLowerCase().replaceAll('/', '\\').replace(/^\\+|\\+$/g, '')).filter(Boolean)
  return (path) => {
    const low = path.toLowerCase()
    const parts = low.split('\\')
    return plain.some((pattern) => (pattern.includes('\\') ? fits(low, pattern) || fits(low, `${pattern}\\*`) : parts.some((part) => fits(part, pattern))))
  }
}

/** Folders under the user's data that belong to Windows, stores, browsers and other programs. */
const PROGRAMS = new Set([
  'microsoft', 'windows', 'packages', 'temp', 'google', 'mozilla', 'bravesoftware', 'opera software', 'vivaldi', 'chromium', 'connecteddevicesplatform', 'comms', 'publishers', 'package cache', 'programs', 'virtualstore',
  'steam', 'valve', 'epic games', 'epicgameslauncher', 'gog.com', 'galaxy', 'ubisoft game launcher', 'ubisoft', 'electronic arts desktop', 'ea desktop', 'ea', 'origin', 'battle.net', 'blizzard entertainment', 'riot games', 'rockstar games launcher', 'amazon games',
  'nvidia', 'nvidia corporation', 'amd', 'intel', 'razer', 'logitech', 'lghub', 'corsair', 'steelseries', 'discord', 'slack', 'zoom', 'spotify', 'teams', 'code', 'jetbrains', 'github', 'git', 'npm', 'npm-cache', 'node', 'python', 'pip', 'docker', 'adobe', 'apple', 'apple computer', 'oracle', 'java', 'sun', 'dropbox', 'onedrive', 'obs-studio', 'vlc', '7-zip', 'notepad++', 'crashdumps', 'd3dscache', 'squirreltemp', 'electron', 'cache', 'game library', 'vortex', 'nexus mods', 'modorganizer'
])
export const isOfProgram = (folder: string): boolean => PROGRAMS.has(folder.toLowerCase())

/** The folders that no place for saves can be, because they hold everything or the wrong things. */
export interface Guarded {
  /** Not these themselves. Something in them can be fine. */
  roots: string[]
  /** Neither these nor anything in them. */
  closed: string[]
}

/** Why a folder that the user chose cannot be a place for saves. */
export function whyNotPlace(path: string, { roots, closed }: Guarded): string | undefined {
  if (!/^[a-z]:\\/i.test(path)) return 'Choose a folder on a drive of this PC.'
  if (samePath(win32.dirname(path), path)) return 'That is a whole drive. Choose the folder that has only the saves.'
  if (closed.some((folder) => isInside(path, folder))) return 'The app does not use this folder, because it belongs to Windows, a store or Game Library. Choose the folder that has only the saves.'
  if ([...roots, ...closed].some((folder) => isInside(folder, path))) return 'This folder holds far more than the saves of a game. Choose the folder that has only the saves.'
  const data = roots.find((folder) => isInside(path, folder) && /\\appdata\\/i.test(`${folder}\\`))
  if (data && isOfProgram(win32.relative(data, path).split('\\')[0]!)) return 'This folder belongs to another program and can hold sign-ins, so the app does not use it.'
  return undefined
}
