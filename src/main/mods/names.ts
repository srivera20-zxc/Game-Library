/** Checks names that come out of an archive or a saved file, before any of them becomes a path. */

const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i
const MOST_PARTS = 40
const LONGEST = 400

export type Checked = { path: string } | { problem: string }

/** The path with backslashes, from the folder it goes into. Refuses anything that Windows could take for another place or for something other than a file. */
export function checkPath(raw: string): Checked {
  const shown = raw.length > 80 ? `${raw.slice(0, 77)}...` : raw.replace(/[\x00-\x1f]/g, '?')
  if (/^[\\/]/.test(raw) || /^[a-z]:/i.test(raw)) return { problem: `“${shown}” names a place on a drive instead of one in the folder.` }
  const parts = raw.split(/[\\/]+/).filter((part) => part !== '.' && part !== '')
  if (parts.includes('..')) return { problem: `“${shown}” leads out of the folder.` }
  if (parts.length === 0 || parts.length > MOST_PARTS || raw.length > LONGEST) return { problem: `“${shown}” is not a name that can be used.` }
  for (const part of parts) {
    // A colon would write to a hidden stream of another file. Windows drops dots and spaces at the end, which makes another name of it.
    if (/[\x00-\x1f<>:"|?*]/.test(part) || /[. ]$/.test(part) || part.length > 255) return { problem: `“${shown}” is not a name that Windows can use.` }
    if (DEVICE.test(part)) return { problem: `“${shown}” is a name that Windows keeps for itself.` }
  }
  return { path: parts.join('\\') }
}

export const isSafePath = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const checked = checkPath(value)
  return 'path' in checked && checked.path === value
}

export const keyOf = (path: string): string => path.toLowerCase()
export const nameOf = (path: string): string => path.slice(path.lastIndexOf('\\') + 1)
export const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('\\')))
/** The folders above a path, the outermost first. */
export function foldersOf(path: string): string[] {
  const parts = path.split('\\')
  return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('\\'))
}

/** Programs and scripts. A mod with these can do anything that the game can. */
const PROGRAM = /\.(?:exe|dll|asi|sys|ocx|com|scr|msi|bat|cmd|ps1|vbs|vbe|js|jse|wsf|hta|reg|lnk|jar|py)$/i
export const isProgram = (path: string): boolean => PROGRAM.test(path)

/** Files that stand in for a store's own, to change whether a game believes that it was bought. */
const LICENCE = /^(?:steam_api(?:64)?(?:_\w+)?\.dll|steam_emu\.ini|steam_appid\.txt\.bak|steamclient(?:64)?\.dll|cream_?api\.ini|smokeapi.*|onlinefix.*|eossdk-win(?:32|64)-shipping\.dll|galaxy(?:64)?\.dll|uplay_r\d_loader(?:64)?\.dll)$/i
export const isLicenceFile = (path: string): boolean => LICENCE.test(nameOf(path))

/** A name for a folder of the app, from words of the user or an archive. */
export function folderName(words: string, id: string): string {
  const plain = words.normalize('NFKD').replace(/[^\w ()-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 40).trim()
  return plain ? `${plain} ${id}` : id
}
