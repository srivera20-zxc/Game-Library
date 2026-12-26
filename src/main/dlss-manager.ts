import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import type { Result } from '../shared/types'
import { parseTasklist } from './hdr/processes'
import { readRegistry, type Run } from './providers/system'

const PROGRAM = 'DLSS 5 MANAGER.exe'
/** Its installer always uses this key. The app itself belongs to someone else: https://github.com/NODIX-TECH/DLSS-5-MANAGER */
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{E3F1A2B4-5C6D-47E8-9F0A-1B2C3D4E5F60}_is1'

/** Prints `shown`, or `hidden` when the program has no window, as when it is in the tray. */
export const showScript = (pid: number): string => `
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);'
$h = (Get-Process -Id ${Math.trunc(pid)} -ErrorAction Stop).MainWindowHandle
if ($h -eq 0) { 'hidden'; exit }
if ([W.U]::IsIconic($h)) { [void][W.U]::ShowWindowAsync($h, 9) }
[void][W.U]::SetForegroundWindow($h)
'shown'`

export interface DlssManagerOptions {
  run: Run
  /** Starts the program as a double-click would. */
  start(path: string): Promise<void>
  exists?(path: string): boolean
  localAppData?: string
}

/** Opens DLSS 5 Manager, which stays a separate app. Nothing of it is read or changed. */
export class DlssManager {
  private constructor(
    private readonly options: DlssManagerOptions,
    private readonly path: string
  ) {}

  static async open(options: DlssManagerOptions): Promise<DlssManager> {
    const folder = await readRegistry(options.run, UNINSTALL_KEY, 'InstallLocation').catch(() => undefined)
    const usual = win32.join(options.localAppData ?? process.env.LOCALAPPDATA ?? '', 'Programs', 'DLSS 5 MANAGER')
    return new DlssManager(options, win32.join(folder ?? usual, PROGRAM))
  }

  get installed(): boolean {
    return win32.isAbsolute(this.path) && (this.options.exists ?? existsSync)(this.path)
  }

  async show(): Promise<Result> {
    if (!this.installed) return { ok: false, error: 'DLSS 5 Manager was not found on this PC.' }
    try {
      const running = await this.running()
      // It may allow a second copy, so one that is open is never started again.
      if (running === undefined) await this.options.start(this.path)
      else if (!(await this.bringForward(running))) return { ok: true, note: 'DLSS 5 Manager is already running. Click its icon near the clock to open it.' }
      return { ok: true }
    } catch {
      return { ok: false, error: 'DLSS 5 Manager could not be opened.' }
    }
  }

  private async running(): Promise<number | undefined> {
    const list = parseTasklist(await this.options.run('tasklist.exe', ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${PROGRAM}`]))
    return list.find(({ name }) => name.toLowerCase() === PROGRAM.toLowerCase())?.pid
  }

  private async bringForward(pid: number): Promise<boolean> {
    const answer = await this.options.run('WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', showScript(pid)]).catch(() => '')
    return answer.trim() === 'shown'
  }
}
