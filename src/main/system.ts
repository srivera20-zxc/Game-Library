import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { shell } from 'electron'
import type { ActionSystem } from './actions'
import { readRegistry, realSystem } from './providers/system'

/** The country chosen in Windows settings, for example `SE`. */
export const windowsRegion = (): Promise<string | undefined> =>
  readRegistry(realSystem.run, 'HKCU\\Control Panel\\International\\Geo', 'Name').catch(() => undefined)

/** Windows starts a program in its own folder this way, and asks when it needs administrator rights. */
const openPath = async (path: string): Promise<void> => {
  const error = await shell.openPath(path)
  if (error) throw new Error(error)
}

export const windowsSystem: Omit<ActionSystem, 'isLauncherInstalled'> = {
  openUri: (uri) => shell.openExternal(uri),
  startXboxApp: (appId) =>
    new Promise((resolve, reject) => {
      const explorer = join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe')
      const child = execFile(explorer, [`shell:AppsFolder\\${appId}`])
      // Explorer's exit code is non-zero even when the app starts, so only a failed start counts.
      child.once('spawn', resolve)
      child.once('error', reject)
    }),
  openFolder: openPath,
  startProgram: openPath,
  runProgram: (path, args, folder) =>
    new Promise((resolve, reject) => {
      const text = typeof args === 'string'
      const child = spawn(path, text ? [args] : args, { cwd: folder, detached: true, stdio: 'ignore', windowsVerbatimArguments: text })
      child.once('spawn', resolve)
      child.once('error', reject)
      child.unref()
    })
}
