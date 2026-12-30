import { realpath } from 'node:fs/promises'
import { win32 } from 'node:path'
import { readRegistry, type Run } from '../providers/system'
import { isInside, samePath } from '../storage/steam-leftovers'

/** The user's own folders, as they really are. A folder that Windows does not have is missing. */
export type Homes = Partial<Record<HomeName, string>>
/** The order matters: the first one that fits names a place. */
const NAMES = ['Documents', 'Saved Games', 'LocalLow', 'LocalAppData', 'AppData', 'ProgramData', 'UserProfile'] as const
export type HomeName = (typeof NAMES)[number]

const SAVED_GAMES = '{4C5C32FF-BB9D-43B0-B5B4-2D72E54EAAA4}'
const SHELL_FOLDERS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'

export async function findHomes(from: { home: string; documents: string; roaming: string; local: string; programData?: string | undefined }, run: Run): Promise<Homes> {
  // The user can move this one to another drive.
  const moved = await readRegistry(run, SHELL_FOLDERS, SAVED_GAMES).catch(() => undefined)
  const saved = moved?.replace(/%userprofile%/i, () => from.home)
  const wanted: Record<HomeName, string | undefined> = {
    Documents: from.documents,
    'Saved Games': saved && /^[a-z]:\\[^%]+$/i.test(saved) ? saved : win32.join(from.home, 'Saved Games'),
    LocalLow: win32.join(win32.dirname(from.local), 'LocalLow'),
    LocalAppData: from.local,
    AppData: from.roaming,
    ProgramData: from.programData,
    UserProfile: from.home
  }
  const found = await Promise.all(NAMES.map(async (name) => [name, wanted[name] && (await realpath(wanted[name]).catch(() => undefined))] as const))
  return Object.fromEntries(found.filter(([, path]) => path && /^[a-z]:\\/i.test(path)))
}

/** The same words for a place on every PC, without the name of the user. */
export function portable(path: string, homes: Homes, more: [name: string, folder: string][] = []): string {
  for (const [name, folder] of [...more, ...NAMES.flatMap((one): [string, string][] => (homes[one] ? [[one, homes[one]]] : []))]) {
    if (samePath(path, folder)) return `%${name}%`
    if (isInside(path, folder)) return `%${name}%\\${win32.relative(folder, path)}`
  }
  return path
}

export function fromPortable(words: string, homes: Homes): string | undefined {
  const [, name = '', rest = ''] = /^%([\w ]+)%\\(.+)$/.exec(words) ?? []
  const home = homes[name as HomeName]
  return home && win32.join(home, rest)
}
