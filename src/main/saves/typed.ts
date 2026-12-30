import { win32 } from 'node:path'
import { CannotChange } from '../mods/files'
import { checkPath } from '../mods/names'
import type { HomeName, Homes } from './homes'

/**
 * Reads a path that the user typed or pasted.
 * Windows sends the user's sign-in to any server that a path names, so nothing opens a typed path before it has passed here.
 */

/** As much as the app can save. */
const LONGEST = 400
/** Explorer puts quotes around it, and some windows of Windows copy signs along that nobody can see. */
const AROUND = /^[\s"\u200e\u200f\u202a-\u202e\u2066-\u2069]+|[\s"\u200e\u200f\u202a-\u202e\u2066-\u2069]+$/g
const EXAMPLE = 'for example C:\\Games\\Saves'

/** The names that wikis use, and those that the app shows itself. */
const NAMES = new Map<string, HomeName>([
  ['appdata', 'AppData'], ['localappdata', 'LocalAppData'], ['locallow', 'LocalLow'], ['localappdatalow', 'LocalLow'], ['userprofile', 'UserProfile'], ['programdata', 'ProgramData'], ['allusersprofile', 'ProgramData'],
  ['documents', 'Documents'], ['mydocuments', 'Documents'], ['my documents', 'Documents'], ['savedgames', 'Saved Games'], ['saved games', 'Saved Games']
])

/** `path`: from that folder of the user. Without one, from the drive. */
export interface Typed {
  home?: HomeName
  path: string
}

/** Looks only at the words. */
export function readTyped(text: string): Typed {
  const words = text.replace(AROUND, '')
  if (!words) throw new CannotChange('Enter a path.')
  if (words.length > LONGEST) throw new CannotChange('This path is too long for the app.')
  if (/[\x00-\x1f\x7f]/.test(words)) throw new CannotChange('This is not a path. Copy it again, on one line.')
  const path = words.replaceAll('/', '\\')
    .replace(/^[a-z]:\\users\\%username%(?=\\|$)/i, '%UserProfile%')
    .replace(/^%localappdata%low(?=\\|$)/i, '%LocalLow%')
  if (/^\\\\?[?.]/.test(path)) throw new CannotChange(`Enter the path as Explorer shows it, ${EXAMPLE}.`)
  if (path.startsWith('\\\\')) throw new CannotChange('The app does not open the path of a server, because Windows can send your sign-in there. Enter a path on a drive.')
  const [, name, inner = ''] = /^%([^%\\]+)%(?:\\(.*))?$/.exec(path) ?? []
  if (name !== undefined) {
    const home = NAMES.get(name.toLowerCase())
    if (!home) throw unknown(name)
    return { home, path: checked(inner) }
  }
  const [, drive, rest = ''] = /^([a-z]:)(?:\\(.*))?$/i.exec(path) ?? []
  if (!drive) throw new CannotChange(`Enter a full path that starts with a drive, ${EXAMPLE}.`)
  return { path: `${drive.toUpperCase()}\\${checked(rest)}` }
}

function checked(rest: string): string {
  const path = rest.replace(/^\\+|\\+$/g, '')
  if (!path) return ''
  if (path.split('\\').includes('..')) throw new CannotChange('Enter the path without “..”.')
  const [, name] = /%(\w+)%/.exec(path) ?? []
  if (name) throw unknown(name)
  const result = checkPath(path)
  if ('problem' in result) throw new CannotChange(result.problem)
  return result.path
}

const unknown = (name: string): CannotChange => new CannotChange(`The app does not know %${name.slice(0, 40)}%. Enter the folder that it stands for.`)

/** The names stand for the folders that the app has found itself, whatever the settings of Windows say now. */
export function pathOf({ home, path }: Typed, homes: Homes): string {
  if (!home) return path
  const folder = homes[home]
  if (!folder) throw new CannotChange(`This PC does not have the folder ${home}.`)
  const full = win32.join(folder, path)
  if (full.length > LONGEST) throw new CannotChange('This path is too long for the app.')
  return full
}
