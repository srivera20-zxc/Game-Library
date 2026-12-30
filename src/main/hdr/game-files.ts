import { readdir, readFile, realpath } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { Game } from '../../shared/types'
import type { Process } from './helper'
import { isShared } from '../added/folder'
import { sameFileName, sameShortName } from './processes'

/** How to recognise a game among the running programs. */
export interface GameFiles {
  /** Folders that belong to this game alone, in lower case with a backslash at the end. Or one program, when its folder is shared. */
  folders: string[]
  /** For example `C:\Program Files\WindowsApps\Studio.Game_1.0.0.0_x64__8wekyb3d8bbwe\`. */
  package?: { name: string; publisher: string }
  /** File names of the game's programs. Without any, the app cannot tell when the game closes. */
  programs: string[]
  /** An emulator runs many games, so only the one that this app started counts. 0 until it has started. */
  pid?: number
}

/** Games are at most this deep in practice: Unreal Engine uses `Project\Binaries\Win64`. */
const MAX_DEPTH = 6
const MAX_FOLDERS = 3_000

/** Many products ship these, so they say nothing about which one is running. */
const SHARED_PROGRAMS =
  /^(crashpad_handler|crashreportclient|crashreporter|crashsender\d*|unitycrashhandler(32|64)?|bugsplat\w*|bssndrpt(64)?|qtwebengineprocess|cefsharp\.browsersubprocess|chrome|msedgewebview2|node|python\w*|java|javaw|7z\w*|curl|ffmpeg|setup|install(er)?|unins\w*|uninstall\w*|update(r)?|dxsetup|dxwebsetup|dotnet[\w.-]*|ndp[\w-]*|oalinst|vc_?redist[\w.]*|ue\w?prereqsetup\w*|easyanticheat\w*setup|beservice\w*)\.exe$/i

export async function findGameFiles(game: Pick<Game, 'store' | 'installPath' | 'launch'>): Promise<GameFiles> {
  if (game.store === 'emulator') return { folders: [], programs: game.launch?.exe ? [win32.basename(game.launch.exe)] : [], pid: 0 }
  const exe = game.store === 'other' ? game.launch?.exe : undefined
  if (exe && isShared(game.installPath ?? win32.dirname(exe))) return { folders: [exe.toLowerCase()], programs: [win32.basename(exe)] }
  const root = game.installPath && ownFolder(game.installPath) ? win32.normalize(game.installPath) : undefined
  if (!root) return { folders: [], programs: [] }
  const real = await realpath(root).catch(() => root)
  const [found, listed] = await Promise.all([findPrograms(real), game.store === 'xbox' ? readXboxPrograms(root) : []])
  const programs = new Map([...found, ...listed, ...(exe ? [win32.basename(exe)] : [])].map((name) => [name.toLowerCase(), name]))
  const family = /^(.+)_([a-z0-9]{13})$/i.exec(game.launch?.packageFamilyName ?? '')
  return {
    folders: [...new Set([root, real].map(asFolder))],
    ...(family && { package: { name: family[1]!.toLowerCase(), publisher: family[2]!.toLowerCase() } }),
    programs: [...programs.values()].filter((name) => !SHARED_PROGRAMS.test(name) || (exe && sameFileName(name, win32.basename(exe))))
  }
}

/** Uses the path when there is one. File names alone can belong to another product. */
export function belongsTo({ folders, package: owner, programs, pid: only }: GameFiles, { pid, name, path }: Process): boolean {
  if (only !== undefined) return only !== 0 && pid === only && programs.some((program) => sameShortName(program, name))
  if (path === undefined) return programs.some((program) => sameFileName(program, name))
  const full = path.toLowerCase()
  if (folders.some((folder) => full.startsWith(folder))) return !SHARED_PROGRAMS.test(name)
  const folder = /\\windowsapps\\([^\\]+)\\/.exec(full)?.[1]
  return !!owner && !!folder && folder.startsWith(`${owner.name}_`) && folder.endsWith(`_${owner.publisher}`)
}

const asFolder = (path: string): string => `${path.toLowerCase().replace(/\\+$/, '')}\\`

/** A drive or a folder of Windows itself would match programs that are not the game. */
function ownFolder(path: string): boolean {
  const folder = asFolder(win32.normalize(path))
  const outside = [process.env.SystemRoot ?? 'C:\\Windows', process.env.ProgramFiles ?? 'C:\\Program Files', process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)']
  return /^[a-z]:\\[^\\]/.test(folder) && !outside.map(asFolder).some((other) => other.startsWith(folder)) && !folder.startsWith(asFolder(outside[0]!))
}

async function findPrograms(root: string): Promise<string[]> {
  const programs: string[] = []
  let level = [root]
  let visited = 0
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0 && visited < MAX_FOLDERS; depth++) {
    const folders = level.slice(0, MAX_FOLDERS - visited)
    visited += folders.length
    // Some Xbox folders cannot be read.
    const entries = await Promise.all(folders.map((folder) => readdir(folder, { withFileTypes: true }).catch(() => [])))
    level = entries.flatMap((inside, index) =>
      inside.flatMap((entry) => {
        if (entry.isFile() && /\.exe$/i.test(entry.name)) programs.push(entry.name)
        return entry.isDirectory() ? [win32.join(folders[index]!, entry.name)] : []
      })
    )
  }
  return programs
}

/** An Xbox game names its programs in a file that stays readable when its folder is not. */
async function readXboxPrograms(root: string): Promise<string[]> {
  const xml = await readFile(win32.join(root, 'MicrosoftGame.config'), 'utf8').catch(() => '')
  return [...xml.matchAll(/<Executable\s[^>]*?\bName\s*=\s*["']([^"']+\.exe)["']/gi)].map((match) => win32.basename(match[1]!))
}
