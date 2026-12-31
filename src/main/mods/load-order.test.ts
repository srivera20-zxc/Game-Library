import { access, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { countPlugins, masterStates, problemsIn, settle, withPlugin, type GamePlugin } from '../../shared/plugins'
import { makeFiles } from '../providers/testing'
import { decode, encode, hasPlugins, parseList, readHeader, readPlugins, savePlugins, undoPlugins, writeList } from './load-order'

/** The first record of a plugin, as the games write it. */
function plugin({ flags = 0, masters = [], short = false, long = false }: { flags?: number; masters?: string[]; short?: boolean; long?: boolean } = {}): Buffer {
  const part = (kind: string, data: Buffer): Buffer => { const head = Buffer.alloc(6); head.write(kind, 'latin1'); head.writeUInt16LE(data.length, 4); return Buffer.concat([head, data]) }
  const size = Buffer.alloc(4)
  size.writeUInt32LE(70_000)
  const big = Buffer.concat([part('XXXX', size), Buffer.from('OFST\0\0', 'latin1'), Buffer.alloc(70_000, 1)])
  const data = Buffer.concat([part('HEDR', Buffer.alloc(12)), ...(long ? [big] : []), ...masters.flatMap((name) => [part('MAST', Buffer.concat([encode(name)!, Buffer.alloc(1)])), part('DATA', Buffer.alloc(8))])])
  const head = Buffer.alloc(short ? 20 : 24)
  head.write('TES4', 'latin1')
  head.writeUInt32LE(data.length, 4)
  head.writeUInt32LE(flags, 8)
  return Buffer.concat([head, data, Buffer.from('GRUP and the rest')])
}

async function setUp(files: Record<string, Buffer | string>, { program = 'SkyrimSE.exe', folder = 'Skyrim Special Edition', list, extra = [] }: { program?: string; folder?: string; list?: string; extra?: string[] } = {}) {
  const root = await realpath(await makeFiles({ x: '' }))
  const [game, local, kept] = [join(root, 'game'), join(root, 'local'), join(root, 'kept')]
  await mkdir(join(game, 'Data'), { recursive: true })
  await mkdir(join(local, folder), { recursive: true })
  for (const name of [program, ...extra]) await writeFile(join(game, name), 'x')
  for (const [name, data] of Object.entries(files)) await writeFile(join(game, name), data)
  const file = join(local, folder, 'plugins.txt')
  if (list !== undefined) await writeFile(file, Buffer.from(list, 'latin1'))
  let now = 1000
  return { game, local, kept, file, read: async () => (await readPlugins(game, local, kept, () => undefined))!, save: (at: string, plugins: { name: string; on: boolean }[]) => savePlugins(game, local, kept, { at, plugins }, ++now), undo: () => undoPlugins(game, local, kept), text: () => readFile(file, 'latin1') }
}
const SKYRIM = { 'Data/Skyrim.esm': plugin({ flags: 1 }), 'Data/Update.esm': plugin({ flags: 1, masters: ['Skyrim.esm'] }), 'Data/Dawnguard.esm': plugin({ flags: 1, masters: ['Skyrim.esm'] }) }
const names = (plugins: GamePlugin[]): string[] => plugins.map(({ name, on }) => `${on ? '*' : ''}${name}`)

it('reads the first record of a plugin', () => {
  expect(readHeader(plugin({ flags: 0x201, masters: ['Skyrim.esm', 'Été.esp'] }))).toEqual({ master: true, light: true, masters: ['Skyrim.esm', 'Été.esp'] })
  expect(readHeader(plugin({ masters: ['Oblivion.esm'], short: true }), true)).toEqual({ master: false, light: false, masters: ['Oblivion.esm'] })
  expect(readHeader(plugin({ masters: ['After.esm'], long: true }))).toMatchObject({ masters: ['After.esm'] })
  for (const bad of [Buffer.alloc(0), Buffer.from('MZ and more than twenty-four bytes of it'), plugin({ masters: ['a.esm'] }).subarray(0, 40)]) expect(readHeader(bad)).toBeUndefined()
})

it('reads and writes both kinds of lists', () => {
  const stars = '# This file is used by the game\r\n\r\n*One.esp\r\nTwo.esp\r\n*one.ESP\r\n# note\r\n'
  expect(parseList(Buffer.from(stars), 'stars')).toEqual({ head: ['# This file is used by the game'], plugins: [{ name: 'One.esp', on: true }, { name: 'Two.esp', on: false }] })
  expect(parseList(Buffer.from('One.esp\nTwo.esp'), 'names').plugins).toEqual([{ name: 'One.esp', on: true }, { name: 'Two.esp', on: true }])
  expect(writeList({ head: ['# Mine'], plugins: [{ name: 'Été.esp', on: true }, { name: 'Two.esp', on: false }] })).toEqual(Buffer.from('# Mine\r\n*Été.esp\r\nTwo.esp\r\n', 'latin1'))
  expect(decode(encode('“Œuvre” €.esp')!)).toBe('“Œuvre” €.esp')
  expect(() => writeList({ head: [], plugins: [{ name: '日本.esp', on: true }] })).toThrow(/letter/)
})

it('shows the order of Skyrim Special Edition, with what always loads and what is new', async () => {
  const { read, game, local } = await setUp({
    ...SKYRIM, 'Skyrim.ccc': 'ccOne.esl\r\nccGone.esl\r\n', 'Data/ccOne.esl': plugin(), 'Data/A.esp': plugin({ masters: ['Skyrim.esm', 'Missing.esm'] }), 'Data/B.esp': plugin({ flags: 0x200, masters: ['A.esp'] }), 'Data/New.esp': plugin(), 'Data/Broken.esp': 'no plugin'
  }, { list: '# Head\r\n*a.esp\r\n*B.esp\r\nLeft.esp\r\n*Skyrim.esm\r\nBroken.esp\r\n' })
  expect(await hasPlugins(game, local)).toBe(true)
  const list = await read()
  expect(list).toMatchObject({ game: 'Skyrim Special Edition' })
  expect(list.why).toBeUndefined()
  expect(names(list.plugins)).toEqual(['*Skyrim.esm', '*Update.esm', '*Dawnguard.esm', '*ccOne.esl', '*A.esp', '*B.esp', 'Left.esp', 'Broken.esp', 'New.esp'])
  expect(list.plugins.map(({ fixed, light, gone, unreadable }) => [fixed, light, gone, unreadable].map(Number).map((one) => one || 0).join(''))).toEqual(['1000', '1000', '1000', '1100', '0000', '0100', '0010', '0001', '0000'])
  expect(problemsIn(list.plugins)).toMatchObject([{ plugin: { name: 'A.esp' }, masters: [{ name: 'Missing.esm', state: 'missing' }] }])
})

it('writes only the list, keeps the one from before, and takes a change back', async () => {
  const before = '# Head\r\n*A.esp\r\n*B.esp\r\n'
  const { read, save, undo, text, kept, game } = await setUp({ ...SKYRIM, 'Data/A.esp': plugin(), 'Data/B.esp': plugin() }, { list: before })
  const { at, plugins } = await read()
  const next = [...plugins.slice(0, 3), { name: 'B.esp', on: true }, { name: 'A.esp', on: false }]
  await save(at, next)
  expect(await text()).toBe('# Head\r\n*B.esp\r\nA.esp\r\n')
  expect(await readdir(kept)).toHaveLength(1)
  expect((await read()).undo).toBe(true)
  // What was read before is not what is there now.
  await expect(save(at, next)).rejects.toThrow(/in the meantime/)
  await undo()
  expect(await text()).toBe(before)
  expect((await read()).undo).toBeUndefined()

  await save((await read()).at, next)
  await writeFile(join(game, '../local/Skyrim Special Edition/plugins.txt'), '*A.esp\r\n')
  await expect(undo()).rejects.toThrow(/changed the list since/)
  expect(await text()).toBe('*A.esp\r\n')
})

it('writes nothing that breaks the rules or leaves something out', async () => {
  const before = '*M.esm\r\n*A.esp\r\n*B.esp\r\n'
  const { read, save, text } = await setUp({ ...SKYRIM, 'Data/M.esm': plugin({ flags: 1 }), 'Data/A.esp': plugin(), 'Data/B.esp': plugin({ masters: ['A.esp'] }) }, { list: before })
  const { at, plugins } = await read()
  const of = (...some: string[]) => [...plugins.slice(0, 3), ...some.map((name) => ({ name, on: true }))]
  await expect(save(at, of('A.esp', 'M.esm', 'B.esp'))).rejects.toThrow(/Masters/)
  await expect(save(at, of('M.esm', 'B.esp', 'A.esp'))).rejects.toThrow(/Masters/)
  await expect(save(at, of('M.esm', 'A.esp'))).rejects.toThrow(/not up to date/)
  await expect(save(at, of('M.esm', 'A.esp', 'A.esp'))).rejects.toThrow(/not up to date/)
  await expect(save(at, of('M.esm', 'A.esp', '..\\B.esp'))).rejects.toThrow(/not up to date/)
  expect(await text()).toBe(before)
})

it('finds the list of each edition, and only shows those whose rules it does not know', async () => {
  const gog = await setUp(SKYRIM, { folder: 'Skyrim Special Edition GOG', extra: ['Galaxy64.dll'], list: '' })
  expect((await gog.read()).why).toBeUndefined()
  const fallout = await setUp({ 'Data/Fallout4.esm': plugin({ flags: 1 }), 'Data/X.esp': plugin() }, { program: 'Fallout4.exe', folder: 'Fallout4', list: '*X.esp\r\n' })
  expect(names((await fallout.read()).plugins)).toEqual(['*Fallout4.esm', '*X.esp'])
  for (const [program, main, folder] of [['TESV.exe', 'Skyrim.esm', 'Skyrim'], ['FalloutNV.exe', 'FalloutNV.esm', 'FalloutNV'], ['Starfield.exe', 'Starfield.esm', 'Starfield'], ['SkyrimVR.exe', 'Skyrim.esm', 'Skyrim VR']] as const) {
    const one = await setUp({ [`Data/${main}`]: plugin({ flags: 1 }), 'Data/X.esp': plugin() }, { program, folder, list: '*X.esp\r\n' })
    const { at, plugins, why } = await one.read()
    expect(why, program).toBeDefined()
    await expect(one.save(at, plugins)).rejects.toThrow()
    await expect(one.undo()).rejects.toThrow()
    expect(await one.text()).toBe('*X.esp\r\n')
  }
  const other = await setUp({ 'Data/x.esp': plugin() }, { program: 'Other.exe' })
  expect(await hasPlugins(other.game, other.local)).toBe(false)
  await expect(access(join(other.local, 'Skyrim'))).rejects.toThrow()
})

const one = (name: string, more: Partial<GamePlugin> = {}): GamePlugin => ({ name, on: true, masters: [], ...more })
it('puts masters first, and each plugin after what it needs', () => {
  const list = [one('Game.esm', { fixed: true }), one('C.esp', { masters: ['D.esp'] }), one('M2.esm', { master: true, masters: ['M1.esm'] }), one('D.esp'), one('M1.esm', { master: true })]
  expect(settle(list).map(({ name }) => name)).toEqual(['Game.esm', 'M1.esm', 'M2.esm', 'D.esp', 'C.esp'])
  expect(settle(settle(list))).toEqual(settle(list))
  // Two that need each other do not go round for ever.
  expect(settle([one('A.esp', { masters: ['B.esp'] }), one('B.esp', { masters: ['A.esp'] })])).toHaveLength(2)
  expect(masterStates(list).get('C.esp')).toEqual([{ name: 'D.esp', state: 'late' }])
})

it('turns on what a plugin needs, and off what needs it', () => {
  const list = [one('Game.esm', { fixed: true }), one('A.esp', { on: false, masters: ['Game.esm'] }), one('B.esp', { on: false, masters: ['A.esp'] }), one('C.esp', { on: false, masters: ['b.esp'], light: true })]
  const on = withPlugin(list, 'C.esp', true)
  expect(on.also).toEqual(['B.esp', 'A.esp'])
  expect(on.plugins.every((plugin) => plugin.on)).toBe(true)
  expect(countPlugins(on.plugins)).toEqual({ full: 3, light: 1 })
  const off = withPlugin(on.plugins, 'A.esp', false)
  expect(off.plugins.filter((plugin) => plugin.on).map(({ name }) => name)).toEqual(['Game.esm'])
  expect(withPlugin(list, 'Game.esm', false).plugins).toEqual(list)
})
