import { expect, it } from 'vitest'
import { chosenFiles, filesAsked, isShown, settleAll, type Fomod } from '../../shared/fomod'
import { findInstaller, parseFomod, pictureType, resolveFiles } from './fomod'
import { BadXml, decodeXml, parseXml } from './xml'

const file = (path: string) => ({ path, bytes: 1, hash: 'x' })
const option = (name: string, inside: string, type = 'Optional') => `<plugin name="${name}"><description>About ${name}</description><files>${inside}</files><typeDescriptor><type name="${type}"/></typeDescriptor></plugin>`
const read = (inside: string): Fomod => parseFomod(Buffer.from(`<?xml version="1.0"?><config><moduleName>Skies &amp; more</moduleName>${inside}</config>`))
const step = (name: string, groups: string, visible = '') => `<installStep name="${name}">${visible}<optionalFileGroups order="Explicit">${groups}</optionalFileGroups></installStep>`
const group = (name: string, type: string, options: string) => `<group name="${name}" type="${type}"><plugins order="Explicit">${options}</plugins></group>`
const names = (setup: Fomod, picks = settleAll(setup, [], {}), files = {}) => chosenFiles(setup, picks, files).map(({ from }) => from)

it('reads steps, groups and files, and starts with what the mod recommends', () => {
  const setup = read(`<requiredInstallFiles><file source="core.txt" destination=""/></requiredInstallFiles><installSteps order="Explicit">${step('One', group('Size', 'SelectExactlyOne', option('Small', '<folder source="small" destination="tex"/>') + option('Large', '<folder source="large" destination="tex"/>', 'Recommended')) + group('More', 'SelectAny', option('Stars', '<file source="stars.txt"/>', 'Required') + option('Moon', '<file source="moon.txt"/>')))}</installSteps>`)
  expect(setup).toMatchObject({ name: 'Skies & more', steps: [{ name: 'One', groups: [{ kind: 'SelectExactlyOne', options: [{ name: 'Small', description: 'About Small' }, {}] }, {}] }] })
  expect(settleAll(setup, [], {})).toEqual([[[1], [0]]])
  expect(names(setup)).toEqual(['core.txt', 'large', 'stars.txt'])
  // A required one cannot be left out, and only one of the first group counts.
  expect(settleAll(setup, [[[0, 1], [1]]], {})).toEqual([[[1], [0, 1]]])
})

it('follows flags to steps, kinds and files, and forgets what a hidden step chose', () => {
  const flag = (value: string) => `<conditionFlags><flag name="size">${value}</flag></conditionFlags>`
  const choice = (name: string, value: string) => `<plugin name="${name}">${flag(value)}<typeDescriptor><type name="Optional"/></typeDescriptor></plugin>`
  const kind = `<typeDescriptor><dependencyType><defaultType name="NotUsable"/><patterns><pattern><dependencies operator="Or"><flagDependency flag="size" value="big"/><fileDependency file="Other.esp" state="Active"/></dependencies><type name="Recommended"/></pattern></patterns></dependencyType></typeDescriptor>`
  const setup = read(`<installSteps order="Explicit">${step('A', group('Size', 'SelectExactlyOne', choice('Big', 'big') + choice('Small', 'small')))}${step('B', group('Extra', 'SelectAny', `<plugin name="Moon"><files><file source="moon"/><file source="always" alwaysInstall="true"/><file source="usable" installIfUsable="true"/></files>${kind}</plugin>`), '<visible><flagDependency flag="size" value="big"/></visible>')}</installSteps>
    <conditionalFileInstalls><patterns><pattern><dependencies><flagDependency flag="size" value="small"/></dependencies><files><file source="patch"/></files></pattern></patterns></conditionalFileInstalls>`)
  expect(names(setup)).toEqual(['moon', 'always', 'usable'])
  const small = settleAll(setup, [[[1]]], {})
  expect(isShown(setup, small, 1, {})).toBe(false)
  expect(names(setup, small)).toEqual(['always', 'patch'])
  expect(filesAsked(setup)).toEqual(['Other.esp'])
  expect(names(setup, small, { 'other.esp': 'Active' })).toEqual(['always', 'usable', 'patch'])
})

it('lets the higher number win, and then the later file', () => {
  const setup = read('<requiredInstallFiles><file source="a" destination="x" priority="2"/><file source="b" destination="X"/><folder source="c" destination=""/></requiredInstallFiles>')
  const { chosen, missing } = resolveFiles(chosenFiles(setup, [], {}), ['Mod\\a', 'Mod\\b', 'Mod\\C\\x', 'Mod\\c\\y'].map(file), 'Mod')
  expect(missing).toEqual([])
  expect(chosen.map(({ source, path }) => [source.path, path])).toEqual([['Mod\\a', 'x'], ['Mod\\c\\y', 'y']])
})

it('puts a file into a folder when its place ends with a separator, and says what is missing', () => {
  const setup = read('<requiredInstallFiles><file source="in\\a.txt" destination="data\\"/><file source="in/a.txt" destination=""/><file source="in\\a.txt"/><file source="gone"/></requiredInstallFiles>')
  const { chosen, missing } = resolveFiles(setup.required, [file('in\\a.txt')], '')
  expect(chosen.map(({ path }) => path)).toEqual(['data\\a.txt', 'a.txt', 'in\\a.txt'])
  expect(missing).toEqual(['gone'])
})

it.each(['..\\..\\Windows\\x', 'C:\\x', 'a\\..\\..\\x', 'x:stream', 'CON'])('refuses an installer that writes to %s', (path) => {
  expect(() => read(`<requiredInstallFiles><file source="a" destination="${path}"/></requiredInstallFiles>`)).toThrow(/does not use this installer/)
  expect(() => read(`<requiredInstallFiles><file source="${path}" destination="a"/></requiredInstallFiles>`)).toThrow(/does not use this installer/)
})

it('finds the installer and scripts, wherever the archive has them', () => {
  expect(findInstaller([file('Mod\\FOMOD\\ModuleConfig.xml'), file('Mod\\fomod\\script.cs')])).toEqual({ config: 'Mod\\FOMOD\\ModuleConfig.xml', root: 'Mod', script: true })
  expect(findInstaller([file('a.txt')])).toEqual({ root: '', script: false })
})

it('reads XML in the encodings that authors use, and nothing that could reach a file', () => {
  const text = '<a b="ü"><!-- <x> --><c><![CDATA[<d>]]></c></a>'
  for (const data of [Buffer.from(text), Buffer.from('\uFEFF' + text), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]), Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]), Buffer.from(text, 'latin1')]) {
    expect(parseXml(decodeXml(data).replace(/^\uFEFF/, ''))).toMatchObject({ name: 'a', attributes: { b: 'ü' }, children: [{ name: 'c', text: '<d>' }] })
  }
  expect(() => parseXml('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///c:/x">]><a>&x;</a>')).toThrow(BadXml)
  for (const bad of ['<a>', '<a></b>', '', '<a/><b/>', '<a'.repeat(3), '<a>'.repeat(5000)]) expect(() => parseXml(bad), bad.slice(0, 20)).toThrow(BadXml)
})

it('knows pictures by their content', () => {
  expect(pictureType(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'))).toBe('image/png')
  expect(pictureType(Buffer.from('<svg onload="x">'))).toBeUndefined()
})
