import { describe, expect, it } from 'vitest'
import type { Run } from '../providers/system'
import { addScript, asAdministrator, OverlaySetup, PAGES, readSourceFix } from './setup'

const SID = 'S-1-5-21-1-2-3-1001'
const MEDIUM = '"Mandatory Label\\Medium","Label","S-1-16-8192",""\r\n"VORDEFINIERT\\Benutzer","Alias","S-1-5-32-545","x"\r\n'
const AFTERBURNER = 'D:\\Tools\\MSI Afterburner\\MSIAfterburner.exe'
const UNINSTALL = `
HKEY_LOCAL_MACHINE\\SOFTWARE\\Uninstall\\Afterburner
    DisplayName    REG_SZ    MSI Afterburner 4.6.6
    DisplayIcon    REG_SZ    "D:\\Tools\\MSI Afterburner\\uninstall.exe"

HKEY_LOCAL_MACHINE\\SOFTWARE\\Uninstall\\Other
    DisplayName    REG_SZ    Skin for MSI Afterburner
    InstallLocation    REG_SZ    D:\\Skin
`

interface Pc {
  running?: string[]
  files?: string[]
  registry?: string
  cfg?: string
  groups?: string
  /** What Windows says about the account, one answer for each time it is asked. The last one stays. */
  account?: string[]
  /** The answer to the administrator prompt. */
  prompt?: string
  startFails?: boolean
}

function pc({ running = ['explorer.exe'], files = [], registry = '', cfg = '', groups = MEDIUM, account = [`user ${SID}`], prompt = 'done', startFails }: Pc) {
  const did = { started: [] as string[], opened: [] as string[], elevated: [] as string[] }
  const answers = [...account]
  const run: Run = async (file, args) => {
    if (file === 'tasklist.exe') return running.map((name, i) => `"${name}","${i + 10}","Console","1","1 K"`).join('\r\n')
    if (file === 'cmd.exe') return args.some((arg) => arg.endsWith('Uninstall')) && args.includes('/reg:32') ? registry.replaceAll('\n', '\r\n') : ''
    if (file === 'whoami.exe') return groups
    return answers.length > 1 ? answers.shift()! : answers[0]!
  }
  const setup = new OverlaySetup({
    run,
    runPatiently: async (_file, args) => { did.elevated.push(args.at(-1)!); return prompt },
    start: async (path) => { if (startFails) throw new Error('1223'); did.started.push(path) },
    open: async (url) => void did.opened.push(url),
    exists: async (path) => files.includes(path),
    readText: async () => cfg,
    programFolders: ['C:\\Program Files (x86)', 'C:\\Program Files']
  })
  return { setup, did }
}

describe('programs', () => {
  it('finds them in another folder, in the usual folder, and by what runs', async () => {
    const { setup } = pc({ registry: UNINSTALL, files: [AFTERBURNER, 'C:\\Program Files\\Core Temp\\Core Temp.exe'], running: ['HWiNFO64.EXE'] })
    expect((await setup.check()).programs).toEqual({ afterburner: 'closed', rivatuner: 'missing', hwinfo: 'running', coretemp: 'closed' })
  })
  it('calls Afterburner silent only when its settings say that the temperature is off', async () => {
    const state = async (cfg: string) => (await pc({ registry: UNINSTALL, files: [AFTERBURNER], running: ['MSIAfterburner.exe'], cfg }).setup.check()).programs.afterburner
    expect(await state('[Settings]\r\nSources=+GPU temperature,-CPU temperature,+CPU usage\r\n')).toBe('silent')
    expect(await state('Sources=-CPU temperature,+CPU1 temperature\r\n')).toBe('running')
    expect(await state('Sources=+CPU temperature\r\n')).toBe('running')
    expect(await state('')).toBe('running')
  })
  it('starts the file that it found, and nothing that is missing, already open or on a network', async () => {
    const closed = pc({ registry: UNINSTALL, files: [AFTERBURNER] })
    expect(await closed.setup.fix('startAfterburner')).toEqual({ ok: true })
    expect(closed.did.started).toEqual([AFTERBURNER])
    const network = AFTERBURNER.replace('D:', '\\\\server\\share')
    for (const one of [pc({}), pc({ registry: UNINSTALL.replaceAll('D:', '\\\\server\\share'), files: [network] })]) {
      expect(await one.setup.fix('startAfterburner')).toMatchObject({ ok: false })
      expect(one.did.started).toEqual([])
    }
    const open = pc({ registry: UNINSTALL, files: [AFTERBURNER], running: ['MSIAfterburner.exe'] })
    expect(await open.setup.fix('startAfterburner')).toMatchObject({ ok: true })
    expect(open.did.started).toEqual([])
  })
  it('says what to do when the start was declined', async () => {
    expect(await pc({ registry: UNINSTALL, files: [AFTERBURNER], startFails: true }).setup.fix('startAfterburner')).toEqual({ ok: false, error: expect.stringContaining('Choose Yes') })
  })
  it('opens only the makers’ own pages', async () => {
    const { setup, did } = pc({})
    await setup.fix('getAfterburner')
    await setup.fix('getRivatuner')
    expect(did.opened).toEqual([PAGES.getAfterburner, PAGES.getRivatuner])
    expect(did.opened.map((url) => new URL(url).origin)).toEqual(['https://www.msi.com', 'https://www.guru3d.com'])
  })
})

describe('recording', () => {
  const recording = async (over: Pc) => (await pc(over).setup.check()).recording
  it('knows an elevated session and the group by their numbers, in any language', async () => {
    expect(await recording({ groups: MEDIUM.replace('8192', '12288') })).toBe('allowed')
    expect(await recording({ groups: `${MEDIUM}"VORDEFINIERT\\Leistungsprotokollbenutzer","Alias","S-1-5-32-559","x"` })).toBe('allowed')
    expect(await recording({})).toBe('denied')
  })
  it('tells an account that must sign in again from one that may not record', async () => {
    expect(await recording({ account: [`user ${SID}\r\nmember\r\n`] })).toBe('signOut')
  })
  it('asks another way when whoami has no answer', async () => {
    expect(await recording({ groups: '', account: [`user ${SID}\r\ntoken\r\nmember`] })).toBe('allowed')
  })
  it('adds the account that uses the app, whoever the administrator is', async () => {
    const { setup, did } = pc({ account: [`user ${SID}`, `user ${SID}\r\nmember`] })
    expect(await setup.fix('allowRecording')).toEqual({ ok: true, note: expect.stringContaining('sign out') })
    expect(did.elevated).toHaveLength(1)
    expect(did.elevated[0]).toContain(`WinNT://${SID}`)
  })
  it('accepts the number of a work account', async () => {
    const work = 'S-1-12-1-11-22-33-44'
    const { setup, did } = pc({ account: [`user ${work}`, `user ${work}\r\nmember`] })
    await setup.fix('allowRecording')
    expect(did.elevated[0]).toContain(`WinNT://${work}`)
  })
  it('says so when the prompt was declined, or when nothing changed in spite of it', async () => {
    expect(await pc({ prompt: 'declined\r\n' }).setup.fix('allowRecording')).toEqual({ ok: false, error: expect.stringContaining('declined') })
    expect(await pc({}).setup.fix('allowRecording')).toEqual({ ok: false, error: expect.stringContaining('did not add') })
  })
  it('does not ask Windows for what is already there, or without knowing the account', async () => {
    for (const over of [{ account: [`user ${SID}\nmember`] }, { account: [''] }, { groups: MEDIUM.replace('8192', '12288') }]) {
      const { setup, did } = pc(over)
      await setup.fix('allowRecording')
      expect(did.elevated).toEqual([])
    }
  })
  it('lets nothing but an account number into the administrator’s command', () => {
    for (const bad of ["S-1-5');calc;('", 'S-1-5-21"', '', 'S-1-5-21\n1']) expect(() => addScript(bad)).toThrow()
    expect(() => asAdministrator('"')).toThrow()
  })
})

it('refuses a repair that is not in the list', () => {
  expect(readSourceFix('startRivatuner')).toBe('startRivatuner')
  for (const bad of ['format', undefined, ['startRivatuner'], 'toString']) expect(() => readSourceFix(bad)).toThrow()
})
