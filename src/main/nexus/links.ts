import { win32 } from 'node:path'
import type { NexusState } from '../../shared/nexus'
import { readRegistry, type Run } from '../providers/system'

/** Which program Windows starts for `nxm://` links, for this user. Behind an interface, so that tests have a made-up one. */
export interface LinkRegistry {
  /** The program for this user, then the one for everybody on this PC. */
  own(): Promise<string | undefined>
  shared(): Promise<string | undefined>
  /** What the user chose in the settings of Windows, which counts more than both. */
  chosen(): Promise<string | undefined>
  /** The command from before this app. An empty one means that there was none. */
  before(): Promise<string | undefined>
  /** Remembers what was there, and only then puts this app there. */
  take(command: string, before: string): Promise<void>
  /** Puts the command from before back, or takes the entry out if there was none. */
  give(before: string): Promise<void>
}

const CLASS = 'HKCU\\Software\\Classes\\nxm'
const COMMAND = `${CLASS}\\shell\\open\\command`
/** The uninstaller reads this too, in build/installer.nsh. */
const BEFORE = 'GameLibraryBefore'

export function windowsLinks(run: Run): LinkRegistry {
  const reg = (...args: string[]): Promise<string> => run('reg.exe', args)
  return {
    own: () => readRegistry(run, COMMAND),
    shared: () => readRegistry(run, 'HKLM\\Software\\Classes\\nxm\\shell\\open\\command'),
    chosen: () => readRegistry(run, 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\nxm\\UserChoice', 'ProgId'),
    before: async () => (await readRegistry(run, CLASS, BEFORE))?.replace(/^=/, ''),
    async take(command, before) {
      // The sign in front keeps an empty one from looking like none.
      await reg('add', CLASS, '/v', BEFORE, '/t', 'REG_SZ', '/d', `=${before}`, '/f')
      if (!before) await reg('add', CLASS, '/ve', '/t', 'REG_SZ', '/d', 'URL:nxm', '/f')
      await reg('add', CLASS, '/v', 'URL Protocol', '/t', 'REG_SZ', '/d', '', '/f')
      await reg('add', COMMAND, '/ve', '/t', 'REG_SZ', '/d', command, '/f')
    },
    async give(before) {
      if (!before) return void (await reg('delete', CLASS, '/f'))
      await reg('add', COMMAND, '/ve', '/t', 'REG_SZ', '/d', before, '/f')
      await reg('delete', CLASS, '/v', BEFORE, '/f')
    }
  }
}

const KNOWN: [RegExp, string][] = [
  [/vortex/i, 'Vortex'],
  [/nxmhandler|modorganizer|mod organizer/i, 'Mod Organizer'],
  [/nexus mod manager|nexusclient/i, 'Nexus Mod Manager'],
  [/nexusmods\.app/i, 'the Nexus Mods app']
]
/** The program in a command, in words. */
export function programName(command: string | undefined): string | undefined {
  if (!command) return undefined
  const known = KNOWN.find(([pattern]) => pattern.test(command))
  if (known) return known[1]
  const path = /^\s*"([^"]+)"/.exec(command)?.[1] ?? /^\s*(.+?\.exe)/i.exec(command)?.[1] ?? command.trim().split(/\s+/)[0]!
  return win32.basename(path).replace(/\.exe$/i, '').slice(0, 60) || undefined
}

const same = (a: string | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase()

/** Makes this app the one for the links of the site only while the user wants that. */
export class NxmLinks {
  state: NexusState['links']

  /** `program`: the full path of this app. */
  constructor(private readonly registry: LinkRegistry, private readonly program: string) {}

  private get command(): string {
    return `"${this.program}" "%1"`
  }

  async look(): Promise<void> {
    const [own, shared, chosen, before] = await Promise.all([this.registry.own(), this.registry.shared(), this.registry.chosen(), this.registry.before()])
    const on = same(own, this.command)
    const owner = programName(on ? before || shared : own ?? shared)
    this.state = { on, ...(owner && { owner }), ...(chosen && chosen.toLowerCase() !== 'nxm' && { fixed: true }) }
  }

  async set(on: boolean): Promise<void> {
    const own = await this.registry.own()
    const isOurs = same(own, this.command)
    // After the app moved to another folder, the entry is its own from before.
    const isMoved = programName(own) === programName(this.command)
    if (on && !isOurs) await this.registry.take(this.command, isMoved ? ((await this.registry.before()) ?? '') : (own ?? ''))
    // Another program that took the links in the meantime keeps them.
    if (!on && isOurs) await this.registry.give((await this.registry.before()) ?? '')
    await this.look()
  }
}
