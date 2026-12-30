import { describe, expect, it } from 'vitest'
import { argumentsProblem, emulatorFor, EMULATORS, fillArguments, splitArguments, SYSTEMS, usualArguments, type Emulator } from '../../shared/emulators'
import { buildCommand } from './launch'
import { hintOf, nameKey, readName, systemOfType } from './names'
import { kindOf } from './finder'

describe('names of games', () => {
  it.each([
    ['Example Quest (USA) (En,Fr) (Rev 1)', { title: 'Example Quest', region: 'USA', languages: ['En', 'Fr'], revision: 'Rev 1' }],
    ['Example Quest, The - Lost Age (USA, Europe) (Disc 2)', { title: 'The Example Quest - Lost Age', region: 'USA, Europe', disc: 2 }],
    ['Example_Quest-II.(E).[!]', { title: 'Example Quest II', region: 'Europe' }],
    ['Example Quest CD1', { title: 'Example Quest', disc: 1 }],
    ['Example Quest (Disc A of 2)', { title: 'Example Quest', disc: 1 }],
    ['Example Quest (Japan) (Beta 2)', { title: 'Example Quest (Beta 2)', region: 'Japan' }],
    ['SLUS_203.12.Example Quest', { title: 'Example Quest' }],
    ['Dr. Example', { title: 'Dr. Example' }],
    ['Example 64', { title: 'Example 64' }],
    ['-batch "x" & calc', { title: '-batch "x" & calc' }],
    ['Пример игры (Russia)', { title: 'Пример игры', region: 'Russia' }],
    ['[BIOS] Example (World)', { title: 'Example', region: 'World', extra: true }],
    ['Example Quest (Update)', { title: 'Example Quest', extra: true }],
    ['scph5501', { title: 'scph5501', extra: true }]
  ])('%s', (name, parts) => expect(readName(name)).toEqual(parts))

  it('keeps discs of one game together, and versions of it apart', () => {
    expect(nameKey('Example Quest (USA) (Disc 1)')).toBe(nameKey('Example Quest (USA) (Disc 2)'))
    expect(nameKey('Example Quest (USA)')).not.toBe(nameKey('Example Quest (Europe)'))
  })

  it('knows systems by folder and by type', () => {
    const folders = { 'Nintendo 3DS': '3ds', nds: 'ds', 'Super Nintendo': 'snes', 'NES': 'nes', PlayStation: 'ps1', 'Sony - PlayStation 2': 'ps2', psx: 'ps1', 'Wii U': 'wiiu', 'xbox360': 'xbox360', 'Game Boy Advance': 'gba', roms: undefined }
    for (const [folder, system] of Object.entries(folders)) expect(hintOf(folder), folder).toBe(system)
    expect([systemOfType('sfc'), systemOfType('iso'), systemOfType('nds')]).toEqual(['snes', undefined, 'ds'])
  })
})

describe('arguments', () => {
  it('splits what the user typed, and says what is wrong with it', () => {
    expect(splitArguments('-a "two words" --rom="%GAME%"  x')).toEqual(['-a', 'two words', '--rom=%GAME%', 'x'])
    expect(splitArguments('""')).toEqual([''])
    expect(argumentsProblem('-a "b', false)).toContain('quotation')
    expect(argumentsProblem('-a', true)).toContain('%GAME%')
  })

  it('keeps a file name in one argument, whatever it holds', () => {
    for (const name of ['-L evil.dll', "It's (USA) [!]", 'a & calc %PATH% ^ $x', '%NAME% %GAME%', 'Пример']) {
      const path = `D:\\Games\\${name}.iso`
      expect(buildCommand({ kind: 'pcsx2', exe: 'C:\\x\\pcsx2-qt.exe', fullscreen: true, path })).toEqual({ exe: 'C:\\x\\pcsx2-qt.exe', args: ['-fullscreen', '-batch', '--', path] })
    }
    expect(fillArguments(['--rom=%GAME%'], { '%GAME%': 'D:\\a "b".iso' })).toEqual(['--rom=D:\\a "b".iso'])
  })

  it('refuses a bare name that an emulator would take for an option', () => {
    const start = { kind: 'mame' as const, exe: 'C:\\m\\mame.exe', fullscreen: false }
    expect(buildCommand({ ...start, path: 'D:\\Arcade\\example.zip' })).toEqual({ exe: 'C:\\m\\mame.exe', args: ['-rompath', 'D:\\Arcade', 'example'] })
    expect(buildCommand({ ...start, path: 'D:\\Arcade\\-plugin.zip' })).toContain('begins with a sign')
  })

  it('needs a core for RetroArch', () => {
    const start = { kind: 'retroarch' as const, exe: 'C:\\r\\retroarch.exe', fullscreen: true, path: 'D:\\a.sfc' }
    expect(buildCommand(start)).toContain('no core')
    expect(buildCommand({ ...start, core: 'C:\\r\\cores\\snes9x_libretro.dll' })).toEqual({ exe: start.exe, args: ['-f', '-L', 'C:\\r\\cores\\snes9x_libretro.dll', 'D:\\a.sfc'] })
  })

  it('has arguments that work for every known emulator', () => {
    for (const kind of Object.keys(EMULATORS) as (keyof typeof EMULATORS)[]) {
      expect(argumentsProblem(usualArguments(kind, true), true), kind).toBeUndefined()
      expect(EMULATORS[kind].systems.every((system) => system in SYSTEMS), kind).toBe(true)
    }
  })
})

describe('which emulator plays a system', () => {
  const one = (id: string, kind: Emulator['kind'], systems: string[], problem?: Emulator['problem']): Emulator => ({ id, name: id, file: '', folder: '', systems, needs: [], ...(kind && { kind }), ...(problem && { problem }) })
  const all = [one('ra', 'retroarch', ['ps1', 'snes']), one('duck', 'duckstation', ['ps1']), one('gone', 'snes9x', ['snes'], 'gone')]

  it('takes the choice for the game, then for the system, then one made for the system', () => {
    expect(emulatorFor(all, {}, 'ps1')?.id).toBe('duck')
    expect(emulatorFor(all, { ps1: 'ra' }, 'ps1')?.id).toBe('ra')
    expect(emulatorFor(all, { ps1: 'ra' }, 'ps1', 'duck')?.id).toBe('duck')
    expect(emulatorFor(all, { ps1: 'gone' }, 'ps1')?.id).toBe('duck')
    expect(emulatorFor(all, {}, 'snes')?.id).toBe('ra')
    expect(emulatorFor(all, {}, 'gba')).toBeUndefined()
  })

  it('knows programs by name, and does not take other software for one', () => {
    expect([kindOf('D:\\e\\pcsx2-qt.exe'), kindOf('D:\\e\\duckstation-qt-x64-ReleaseLTCG.exe'), kindOf('D:\\e\\PPSSPPWindows64.exe'), kindOf('D:\\e\\EmuHawk.exe')]).toEqual(['pcsx2', 'duckstation', 'ppsspp', 'bizhawk'])
    expect([kindOf('C:\\Autodesk\\Fusion.exe'), kindOf('C:\\Kega Fusion\\Fusion.exe'), kindOf('C:\\x\\notepad.exe')]).toEqual([undefined, 'kegafusion', undefined])
  })
})
