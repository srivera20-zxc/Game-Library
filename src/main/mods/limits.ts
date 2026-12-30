import { antiCheatIn } from './anti-cheat'
import { checkPath, foldersOf, isLicenceFile, keyOf } from './names'

/** The user can read why. */
export class BadArchive extends Error {}

export interface Entry {
  name: string
  bytes: number
  isFolder: boolean
}

const MOST_FILES = 30_000
const MOST_BYTES = 60 * 1024 ** 3
/** Text packs to a tenth, and pictures hardly at all. */
const MOST_TIMES = 100
/** Below this, it is no problem however well it is packed. */
const SMALL = 512 * 1024 * 1024

/** Looks at the names and sizes before anything is unpacked. Gives the path of each file. */
export function checkEntries(entries: Entry[], packed: number): Map<Entry, string> {
  const paths = new Map<Entry, string>()
  const files = new Set<string>()
  const folders = new Set<string>()
  let bytes = 0
  for (const entry of entries) {
    if (entry.isFolder && /^[.\\/]*$/.test(entry.name) && !entry.name.includes('..')) continue
    const checked = checkPath(entry.name)
    if ('problem' in checked) throw new BadArchive(`The app does not use this archive. ${checked.problem}`)
    const { path } = checked
    const sign = path.split('\\').map(antiCheatIn).find(Boolean)
    if (sign) throw new BadArchive(`This archive holds files of an anti-cheat (${path}). Game Library does not touch those.`)
    if (isLicenceFile(path)) throw new BadArchive(`This archive replaces a file that a store uses to check a game (${path}). Game Library does not do that.`)
    for (const folder of foldersOf(path)) folders.add(keyOf(folder))
    if (entry.isFolder) {
      folders.add(keyOf(path))
      continue
    }
    if (files.has(keyOf(path))) throw new BadArchive(`The archive holds “${path}” twice.`)
    files.add(keyOf(path))
    paths.set(entry, path)
    bytes += entry.bytes
  }
  if (files.size === 0) throw new BadArchive('There are no files in this archive.')
  if (files.size > MOST_FILES) throw new BadArchive(`This archive holds more than ${MOST_FILES.toLocaleString('en')} files.`)
  if ([...files].some((file) => folders.has(file))) throw new BadArchive('The archive has a file and a folder with the same name.')
  if (bytes > MOST_BYTES || (bytes > SMALL && bytes > packed * MOST_TIMES)) throw new BadArchive('This archive unpacks to far more than a mod should. The app does not use it.')
  return paths
}
