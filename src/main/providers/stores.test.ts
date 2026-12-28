import { mkdir } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createBattleNetProvider } from './battlenet'
import { createEaProvider, parseInstallerData } from './ea'
import { createGogProvider, parseGogInfo } from './gog'
import { createProgramList, readKeys } from './programs'
import { fakeSystem, makeFiles } from './testing'
import { createUbisoftProvider } from './ubisoft'

const fetchOwned = async () => null
/** As reg.exe prints it. */
const keys = (root: string, entries: Record<string, Record<string, string>>): string =>
  Object.entries(entries).map(([key, values]) => `\r\nHKEY_LOCAL_MACHINE\\${root}\\${key}\r\n${Object.entries(values).map(([name, value]) => `    ${name}    REG_${/^0x/.test(value) ? 'DWORD' : 'SZ'}    ${value}\r\n`).join('')}`).join('')
const systemWith = (part: string, output: string) =>
  fakeSystem({ run: vi.fn(async (_file: string, args: string[]) => { if (args[1]!.includes(part) && args.includes('/s')) return output; throw Object.assign(new Error('no'), { code: 1 }) }) })

describe('reading the registry', () => {
  it('keeps empty values out and names with spaces whole', async () => {
    const [entry] = await readKeys(systemWith('X', keys('X', { 'A game': { 'Install Dir': 'C:\\A  B', Empty: '' } })).run, 'HKLM\\X')
    expect(entry!.key).toBe('A game')
    expect([...entry!.values]).toEqual([['Install Dir', 'C:\\A  B']])
  })
  it('gives nothing for a missing key, and fails when Windows does', async () => {
    expect(await readKeys(fakeSystem().run, 'HKLM\\X')).toEqual([])
    await expect(readKeys(async () => { throw new Error('denied') }, 'HKLM\\X')).rejects.toThrow('could not be read')
  })
  it('reads the list of programs once for stores that ask together', async () => {
    const { run } = systemWith('WOW6432Node', keys('U', { a: { DisplayName: 'A', InstallLocation: '"C:\\A"', UninstallString: 'x.exe', EstimatedSize: '0x400' } }))
    const list = createProgramList(run)
    const [first] = await Promise.all([list(), list()])
    expect(first).toEqual([{ key: 'a', name: 'A', location: 'C:\\A', uninstall: 'x.exe', sizeBytes: 1024 * 1024 }])
    expect(run).toHaveBeenCalledTimes(2)
    await list()
    expect(run).toHaveBeenCalledTimes(4)
  })
})

describe('GOG', () => {
  it('finds games with their program, and leaves out add-ons and removed games', async () => {
    const root = await makeFiles({
      'Game/goggame-10.info': JSON.stringify({ gameId: '10', rootGameId: '10', name: 'The Game', playTasks: [{ type: 'URLTask', isPrimary: true, link: 'x' }, { isPrimary: true, type: 'FileTask', path: 'DOSBOX\\dosbox.exe', arguments: '-conf "a.conf"', workingDir: 'DOSBOX' }] }),
      'Game/goggame-11.info': JSON.stringify({ gameId: '11', rootGameId: '10', name: 'Add-on' })
    })
    const path = join(root, 'Game')
    const provider = createGogProvider({ fetchOwned, system: systemWith('GOG.com\\Games', keys('G', { 10: { gameID: '10', gameName: 'GAME', path }, 11: { gameID: '11', gameName: 'Add-on', path }, 12: { gameID: '12', gameName: 'Gone', path: join(root, 'no') } })) })
    expect(await provider.scanInstalled()).toEqual([{ id: 'gog:10', store: 'gog', storeGameId: '10', title: 'The Game', installPath: path, launch: { exe: join(path, 'DOSBOX', 'dosbox.exe'), args: '-conf "a.conf"', folder: join(path, 'DOSBOX') } }])
    expect(await provider.watchPaths()).toEqual([root])
  })
  it('takes no program from outside the folder of the game', () => {
    const info = (path: string) => parseGogInfo(JSON.stringify({ gameId: '1', playTasks: [{ isPrimary: true, path }] }), 'C:\\Games\\A')
    expect(info('..\\..\\Windows\\cmd.exe').exe).toBeUndefined()
    expect(info('bin\\a.exe').exe).toBe('C:\\Games\\A\\bin\\a.exe')
  })
})

describe('Ubisoft', () => {
  it('knows a game by its title, and leaves out entries without a folder', async () => {
    const root = await makeFiles({ "Assassin's Creed Valhalla/a.exe": '' })
    const folder = join(root, "Assassin's Creed Valhalla")
    const system = systemWith('Installs', keys('U', { 13504: { InstallDir: `${folder.replaceAll('\\', '/')}/` }, 1081: { Language: 'en' }, 5: { InstallDir: join(root, 'gone') } }))
    expect(await createUbisoftProvider({ fetchOwned, system }).scanInstalled()).toEqual([{ id: 'ubisoft:assassins-creed-valhalla', store: 'ubisoft', storeGameId: 'assassins-creed-valhalla', title: "Assassin's Creed Valhalla", installPath: win32.normalize(folder), launch: { ubisoftId: '13504' } }])
  })
})

describe('EA', () => {
  const program = (location: string) => ({ key: 'k', name: 'Bad name T', location: `${location}\\`, uninstall: '"C:\\Program Files\\Common Files\\EAInstaller\\A\\Cleanup.exe" uninstall_game -autologging', sizeBytes: 5 })
  const xml = '<DiPManifest><gameTitles><gameTitle locale="de_DE">X</gameTitle><gameTitle locale="en_US">Tom &amp; Jerry™</gameTitle></gameTitles><contentIDs><contentID>16425</contentID></contentIDs></DiPManifest>'
  it('takes the title from the game and the id from the launcher', async () => {
    const root = await makeFiles({ 'Game/__Installer/installerdata.xml': xml, 'Data/Game/base-Origin.SFT.50.1': '' })
    const installPath = join(root, 'Game')
    const scan = (installData: string) => createEaProvider({ fetchOwned, installData, system: fakeSystem(), programs: async () => [program(installPath), { ...program(installPath), uninstall: 'other.exe' }] }).scanInstalled()
    expect(await scan(join(root, 'Data'))).toEqual([{ id: 'ea:Origin.SFT.50.1', store: 'ea', storeGameId: 'Origin.SFT.50.1', title: 'Tom & Jerry', installPath, sizeBytes: 5 }])
    expect((await scan(join(root, 'none')))[0]!.id).toBe('ea:16425')
  })
  it('reads the older form too', () => expect(parseInstallerData('<metadata><localeInfo locale="en_US">\n <title>Old</title>').title).toBe('Old'))
})

describe('Battle.net', () => {
  it('knows its games, shows newer ones, and leaves out its own launcher', async () => {
    const root = await makeFiles({ 'a.txt': '' })
    await mkdir(join(root, 'b'))
    const program = (uid: string, location = root) => ({ key: uid, name: `Name of ${uid}`, location, uninstall: `"C:\\ProgramData\\Battle.net\\Agent\\Blizzard Uninstaller.exe" --lang=enUS --uid=${uid} --displayname="X"` })
    const games = await createBattleNetProvider({ fetchOwned, system: fakeSystem(), programs: async () => [program('wow'), program('fenris'), program('brand_new'), program('battle.net'), program('s2', join(root, 'gone'))] }).scanInstalled()
    expect(games.map(({ id, title }) => [id, title])).toEqual([['battlenet:WoW', 'World of Warcraft'], ['battlenet:Fen', 'Diablo IV'], ['battlenet:brand_new', 'Name of brand_new']])
  })
})
