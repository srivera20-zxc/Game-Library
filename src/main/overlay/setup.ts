import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import { PROGRAMS, SOURCE_FIXES, type ProgramName, type ProgramState, type SourceCheck, type SourceFix } from '../../shared/sources'
import type { Result } from '../../shared/types'
import { parseTasklist, sameFileName } from '../hdr/processes'
import { InvalidInput } from '../input'
import { exists, realSystem, type Run } from '../providers/system'

/** `folders`: where its installer puts it unless the user chose another place. */
const KNOWN: Record<ProgramName, { name: string; listed: RegExp; files: string[]; folders: string[] }> = {
  afterburner: { name: 'MSI Afterburner', listed: /^MSI Afterburner\b/i, files: ['MSIAfterburner.exe'], folders: ['MSI Afterburner'] },
  rivatuner: { name: 'RivaTuner Statistics Server', listed: /^RivaTuner Statistics Server\b/i, files: ['RTSS.exe'], folders: ['RivaTuner Statistics Server'] },
  hwinfo: { name: 'HWiNFO', listed: /^HWiNFO/i, files: ['HWiNFO64.exe', 'HWiNFO32.exe'], folders: ['HWiNFO64', 'HWiNFO32'] },
  coretemp: { name: 'Core Temp', listed: /^Core Temp\b/i, files: ['Core Temp.exe'], folders: ['Core Temp'] }
}

/** The makers' own pages. MSI names msi.com and guru3d.com as the only real ones, and there are well-made fakes. */
export const PAGES = {
  getAfterburner: 'https://www.msi.com/page/afterburner',
  getRivatuner: 'https://www.guru3d.com/download/rtss-rivatuner-statistics-server-download/'
} as const

const CURRENT = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion'
const POWERSHELL = 'WindowsPowerShell\\v1.0\\powershell.exe'
/** Performance Log Users. Its name differs with the language of Windows. */
const RECORDERS = 'S-1-5-32-559'
/** The administrator's answer can take a while. */
const ANSWER_MS = 5 * 60_000

const FIND_GROUP = `$name=[Security.Principal.SecurityIdentifier]::new('${RECORDERS}').Translate([Security.Principal.NTAccount]).Value.Split('\\')[-1];$group=[ADSI]('WinNT://'+[Environment]::MachineName+'/'+$name+',group');`

/** Prints the account, `token` when this session may record, and `member` when the account is in the group. Changes nothing. */
export const ACCOUNT_SCRIPT = `$me=[Security.Principal.WindowsIdentity]::GetCurrent();'user '+$me.User.Value;if(@($me.Groups|%{$_.Value}) -match '^S-1-5-32-(544|559)$'){'token'};try{${FIND_GROUP}$all=@($group.Invoke('Members')|%{[Security.Principal.SecurityIdentifier]::new([byte[]]$_.GetType().InvokeMember('objectSid','GetProperty',$null,$_,$null),0).Value});if($all -contains $me.User.Value){'member'}}catch{}`

/**
 * Runs as administrator, who can be another person, so it names the account by its number.
 * It uses no commands from modules: those can be loaded from a folder that the user can write to.
 */
export function addScript(sid: string): string {
  if (!/^S-1(-\d+)+$/.test(sid)) throw new Error('This is not an account number.')
  return `try{${FIND_GROUP}$group.Add('WinNT://${sid}');exit 0}catch{exit 1}`
}

/** Starts PowerShell with this script and Windows' own prompt. Prints `done`, `declined` or `failed`. The script may not hold a double quote. */
export function asAdministrator(script: string, verb = 'runas'): string {
  if (script.includes('"')) throw new Error('The script would end too early.')
  return `$q=[char]34;$start=[Diagnostics.ProcessStartInfo]::new([Environment]::SystemDirectory+'\\${POWERSHELL}','-NoProfile -NonInteractive -Command '+$q+'${script.replaceAll("'", "''")}'+$q);$start.UseShellExecute=$true;$start.Verb='${verb}';$start.WindowStyle='Hidden';try{$run=[Diagnostics.Process]::Start($start);$run.WaitForExit();if($run.ExitCode -eq 0){'done'}else{'failed'}}catch{if($_.Exception.GetBaseException().NativeErrorCode -eq 1223){'declined'}else{'failed'}}`
}

const runPatiently: Run = (file, args) =>
  new Promise((resolve, reject) => {
    const path = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', file)
    execFile(path, args, { encoding: 'utf8', windowsHide: true, timeout: ANSWER_MS }, (error, stdout) => (error ? reject(error) : resolve(stdout)))
  })

const powershell = (script: string): [string, string[]] => [POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script]]

export interface OverlaySetupOptions {
  /** Starts a program as a double-click would, so that Windows asks for the rights it needs. */
  start(path: string): Promise<void>
  /** Opens a page in the user's own browser. */
  open(url: string): Promise<void>
  run?: Run
  /** Waits for the user's answer to Windows. */
  runPatiently?: Run
  exists?(path: string): Promise<boolean>
  readText?(path: string): Promise<string>
  programFolders?: string[]
}

/** Finds what the overlay can read on this PC. It changes something only when the user asks for it. */
export class OverlaySetup {
  private readonly run: Run
  private checking?: Promise<SourceCheck>

  constructor(private readonly options: OverlaySetupOptions) {
    this.run = options.run ?? realSystem.run
  }

  check(): Promise<SourceCheck> {
    return (this.checking ??= this.look().finally(() => { this.checking = undefined }))
  }

  async fix(fix: SourceFix): Promise<Result> {
    switch (fix) {
      case 'startAfterburner':
        return this.start('afterburner')
      case 'startRivatuner':
        return this.start('rivatuner')
      case 'getAfterburner':
      case 'getRivatuner':
        return this.options.open(PAGES[fix]).then(() => ({ ok: true }), () => ({ ok: false, error: `Your browser did not open. The address is ${PAGES[fix]}` }))
      case 'allowRecording':
        return this.allowRecording()
    }
  }

  private async look(): Promise<SourceCheck> {
    const [running, paths, { recording }] = await Promise.all([this.running(), this.find(), this.account()])
    const states = await Promise.all(PROGRAMS.map(async (program): Promise<[ProgramName, ProgramState]> => {
      const path = paths[program]
      if (!running.has(program)) return [program, path ? 'closed' : 'missing']
      return [program, program === 'afterburner' && path && (await this.hidesHeat(path)) ? 'silent' : 'running']
    }))
    return { programs: Object.fromEntries(states) as Record<ProgramName, ProgramState>, recording }
  }

  private async running(): Promise<Set<ProgramName>> {
    const list = parseTasklist(await this.run('tasklist.exe', ['/FO', 'CSV', '/NH']))
    if (list.length === 0) throw new Error('Windows did not return its list of programs.')
    return new Set(PROGRAMS.filter((program) => list.some(({ name }) => KNOWN[program].files.some((file) => sameFileName(file, name)))))
  }

  /** Only from lists that need an administrator to change, because Afterburner and RivaTuner get administrator rights when they start. */
  private async find(): Promise<Partial<Record<ProgramName, string>>> {
    const system = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
    // On its own, reg.exe writes in the old code page of the country, and folders with accents would come out wrong.
    const read = (key: string, view: 32 | 64): Promise<string> =>
      this.run('cmd.exe', ['/d', '/c', win32.join(system, 'chcp.com'), '65001', '>nul', '&', win32.join(system, 'reg.exe'), 'query', `${CURRENT}\\${key}`, '/s', `/reg:${view}`]).catch(() => '')
    const entries = (await Promise.all([read('Uninstall', 64), read('Uninstall', 32), read('App Paths', 64), read('App Paths', 32)])).flatMap(parseEntries)
    const usual = this.options.programFolders ?? [process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', process.env.ProgramW6432 ?? process.env.ProgramFiles ?? 'C:\\Program Files']
    const found = await Promise.all(PROGRAMS.map(async (program) => {
      const { listed, files, folders } = KNOWN[program]
      const places = [...entries.flatMap((entry) => foldersOf(entry, listed, files)), ...usual.flatMap((root) => folders.map((folder) => win32.join(root, folder)))]
      for (const path of new Set(places.flatMap((folder) => files.map((file) => win32.join(folder, file))))) {
        // Not from a network, where Windows would start whatever is there today.
        if (/^[a-z]:\\/i.test(path) && (await (this.options.exists ?? exists)(path))) return [program, path]
      }
      return [program, undefined]
    }))
    return Object.fromEntries(found) as Partial<Record<ProgramName, string>>
  }

  /**
   * Afterburner shares only what is ticked in its settings, and writes the rest there with a minus.
   * HWiNFO also has a setting, but its free version turns that off after 12 hours without a trace, so only the numbers themselves can tell.
   */
  private async hidesHeat(program: string): Promise<boolean> {
    const file = win32.join(win32.dirname(program), 'Profiles', 'MSIAfterburner.cfg')
    const text = await (this.options.readText ?? ((path) => readFile(path, 'latin1')))(file).catch(() => '')
    const sources = /^Sources=(.*)$/m.exec(text)?.[1]?.split(',').map((source) => source.trim()) ?? []
    return sources.includes('-CPU temperature') && !sources.some((source) => /^\+CPU\d* temperature$/.test(source))
  }

  private async account(): Promise<{ recording: SourceCheck['recording']; sid?: string }> {
    // Only the numbers: names and descriptions are in the language of Windows. S-1-16 is the level, and an administrator's is 12288 or more.
    const groups = await this.run('whoami.exe', ['/groups', '/fo', 'csv', '/nh']).catch(() => '')
    const sids = [...groups.matchAll(/"(S-1-[\d-]+)"/g)].map(([, sid]) => sid!)
    if (sids.some((sid) => sid === RECORDERS || Number(/^S-1-16-(\d+)$/.exec(sid)?.[1]) >= 12_288)) return { recording: 'allowed' }
    // whoami cannot answer on some work PCs that are away from their network, and it does not know about a change since the sign-in.
    const answer = await this.run(...powershell(ACCOUNT_SCRIPT)).catch(() => '')
    const sid = /^user (S-1(?:-\d+)+)\s*$/m.exec(answer)?.[1]
    return { recording: /^token\s*$/m.test(answer) ? 'allowed' : /^member\s*$/m.test(answer) ? 'signOut' : 'denied', ...(sid && { sid }) }
  }

  private async start(program: ProgramName): Promise<Result> {
    const { name } = KNOWN[program]
    const [running, paths] = await Promise.all([this.running().catch(() => new Set()), this.find()])
    if (running.has(program)) return { ok: true, note: `${name} is already open.` }
    const path = paths[program]
    if (!path) return { ok: false, error: `${name} was not found on this PC.` }
    try {
      await this.options.start(path)
      return { ok: true }
    } catch {
      return { ok: false, error: `${name} did not start. Choose Yes when Windows asks, or open it from the Start menu.` }
    }
  }

  private async allowRecording(): Promise<Result> {
    const SIGN_OUT: Result = { ok: true, note: 'Your account may record frames after you sign out of Windows and in again.' }
    const { recording, sid } = await this.account()
    if (recording === 'allowed') return { ok: true, note: 'Your account may already record frames.' }
    if (recording === 'signOut') return SIGN_OUT
    if (!sid) return { ok: false, error: 'Windows did not say which account you use, so nothing was changed.' }
    const answer = await (this.options.runPatiently ?? runPatiently)(...powershell(asAdministrator(addScript(sid)))).catch(() => 'failed')
    if (answer.trim() === 'declined') return { ok: false, error: 'Nothing was changed, because the Windows prompt was declined.' }
    // Windows has the last word, not the script.
    const after = await this.account()
    if (after.recording !== 'denied') return SIGN_OUT
    return { ok: false, error: 'Windows did not add your account to the group. On a PC from work or school, ask the person who manages it.' }
  }
}

/** One key of the registry, as reg.exe prints it. */
interface Entry {
  key: string
  values: Map<string, string>
}

function parseEntries(output: string): Entry[] {
  return output.split(/\r?\n(?=HKEY_)/).map((block) => {
    const [key = '', ...lines] = block.trim().split(/\r?\n/)
    return { key: key.trim(), values: new Map(lines.flatMap((line) => {
      const [, name, value] = /^ {4}(.+?) {4}REG_(?:EXPAND_)?SZ {4}(.*)$/.exec(line.trimEnd()) ?? []
      return name && value ? [[name, value] as const] : []
    })) }
  })
}

function foldersOf({ key, values }: Entry, listed: RegExp, files: string[]): string[] {
  const fileOf = (value: string): string => /^"([^"]+)"/.exec(value)?.[1] ?? value.replace(/,-?\d+$/, '')
  // App Paths names the program in the key. The name of its default value is translated.
  if (files.some((file) => key.toLowerCase().endsWith(`\\app paths\\${file.toLowerCase()}`))) return [...values.values()].map((value) => win32.dirname(fileOf(value)))
  if (!listed.test(values.get('DisplayName') ?? '')) return []
  const [folder, ...programs] = ['InstallLocation', 'DisplayIcon', 'UninstallString'].map((name) => values.get(name))
  return [...(folder ? [fileOf(folder)] : []), ...programs.flatMap((value) => (value ? [win32.dirname(fileOf(value))] : []))]
}

/** The page may only ask for the repairs in the list. */
export function readSourceFix(value: unknown): SourceFix {
  const fix = SOURCE_FIXES.find((known) => known === value)
  if (!fix) throw new InvalidInput('This repair is not known.')
  return fix
}
