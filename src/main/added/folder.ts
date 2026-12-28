import { win32 } from 'node:path'

/** Folders inside a game that only say how it was built. */
const INNER = /^(?:bin|bin(?:32|64)|binaries|win(?:32|64)?|windows(?:noeditor)?|wingdk|x(?:64|86)|system|release|retail|shipping|build|game|app|client|launcher)$/i
/** Folders that hold many games or programs, or anything at all. */
const SHARED = /^(?:games?|my games|desktop|downloads?|documents|users|public|programs?|program files(?: \(x86\))?|software|apps|onedrive|common|epic games|gog games|xboxgames|windows|temp)$/i

export const isLocalProgram = (path: unknown): path is string => typeof path === 'string' && path.length <= 1000 && /^[a-z]:\\[^\x00-\x1f"<>|?*]+\.exe$/i.test(path)

/** Whether a folder can hold more than one game, so that nothing in it says which one is running. */
export function isShared(folder: string): boolean {
  const name = win32.basename(folder)
  const parent = win32.dirname(folder)
  return parent === folder || /^users$/i.test(win32.basename(parent)) || (SHARED.test(name) && !(INNER.test(name) && !isShared(parent)))
}

/** The folder of the whole game, for example `F:\Games\Hades` for `F:\Games\Hades\x64\Hades.exe`. */
export function gameFolder(exe: string): string {
  let folder = win32.dirname(exe)
  while (!isShared(folder) && INNER.test(win32.basename(folder)) && !isShared(win32.dirname(folder))) folder = win32.dirname(folder)
  return folder
}
