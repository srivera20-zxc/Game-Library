import type { Condition, FileState, Fomod, FomodFile, FomodGroup, FomodOption, FomodStep, GroupKind, OptionKind } from '../../shared/fomod'
import { BadArchive } from './limits'
import { checkPath, keyOf, nameOf } from './names'
import type { UnpackedFile } from './archive'
import { BadXml, child, childrenOf, decodeXml, parseXml, type XmlNode } from './xml'

/** Reads `fomod\ModuleConfig.xml`, which says what a mod asks and which files belong to each answer. */

const CONFIG = /^(?:(.*)\\)?fomod\\moduleconfig\.xml$/i
const SCRIPT = /^(?:.*\\)?(?:fomod\\script\.cs|omod conversion data\\script\.txt)$/i
const LONGEST_TEXT = 4000
const MOST_CONFIG = 8 * 1024 * 1024
export const MOST_PICTURE = 12 * 1024 * 1024

const OPTION_KINDS: OptionKind[] = ['Required', 'Optional', 'Recommended', 'NotUsable', 'CouldBeUsable']
const GROUP_KINDS: GroupKind[] = ['SelectExactlyOne', 'SelectAtMostOne', 'SelectAtLeastOne', 'SelectAll', 'SelectAny']
const STATES: FileState[] = ['Active', 'Inactive', 'Missing']
const same = <T extends string>(all: T[], value: string | undefined, usual: T): T => all.find((one) => one.toLowerCase() === value?.trim().toLowerCase()) ?? usual

/** Where the installer is in an archive. `root`: the folder that its paths start from. */
export function findInstaller(files: UnpackedFile[]): { config?: string; root: string; script: boolean } {
  const configs = files.filter(({ path }) => CONFIG.test(path)).sort((a, b) => a.path.length - b.path.length)
  const config = configs[0]
  return { ...(config && config.bytes <= MOST_CONFIG && { config: config.path }), root: CONFIG.exec(config?.path ?? '')?.[1] ?? '', script: files.some(({ path }) => SCRIPT.test(path)) }
}

function pathOf(raw: string): string {
  const trimmed = raw.trim().replace(/^(?:\.?[\\/])+/, '').replace(/[\\/]+$/, '')
  if (!trimmed || trimmed === '.') return ''
  const checked = checkPath(trimmed)
  if ('problem' in checked) throw new BadArchive(`The app does not use this installer. ${checked.problem}`)
  return checked.path
}

function readFile({ name, attributes }: XmlNode): FomodFile {
  const { source = '', destination, priority, alwaysinstall, installifusable } = attributes
  const isFolder = name === 'folder'
  const from = pathOf(source)
  const into = pathOf(destination ?? source)
  // For a file, an empty place or one that ends with a separator means a folder to put it in.
  const isPlace = !isFolder && destination !== undefined && (into === '' || /[\\/]\s*$/.test(destination))
  const order = Math.trunc(Number(priority))
  const isTrue = (value: string | undefined): boolean => /^(?:true|1)$/i.test(value?.trim() ?? '')
  return {
    from, to: isPlace ? [into, nameOf(from)].filter(Boolean).join('\\') : into, isFolder, priority: Number.isSafeInteger(order) ? order : 0,
    ...(isTrue(alwaysinstall) && { always: true as const }), ...(isTrue(installifusable) && { ifUsable: true as const })
  }
}
const readFiles = (node: XmlNode | undefined): FomodFile[] => (node?.children ?? []).filter(({ name }) => name === 'file' || name === 'folder').map(readFile)

function readCondition(node: XmlNode): Condition {
  const parts = node.children.flatMap((one): Condition[] => {
    const { file = '', state, flag = '', value = '', version = '' } = one.attributes
    switch (one.name) {
      case 'dependencies':
      case 'moduledependencies':
      case 'visible':
        return [readCondition(one)]
      case 'filedependency':
        return [{ file: pathOf(file), state: same(STATES, state, 'Active') }]
      case 'flagdependency':
        return [{ flag, is: value }]
      case 'gamedependency':
        return [{ version, of: 'game' }]
      case 'fommdependency':
      case 'fosedependency':
      case 'nvsedependency':
      case 'skysedependency':
        return [{ version, of: 'other' }]
      default:
        return []
    }
  })
  return node.attributes.operator?.trim().toLowerCase() === 'or' ? { any: parts } : { all: parts }
}
/** Some name the conditions directly, and others put them into a part of their own. */
const conditionOf = (node: XmlNode | undefined): Condition | undefined => (node && node.children.length > 0 ? readCondition(node) : undefined)

const text = (value: string | undefined): string => (value ?? '').replace(/\r/g, '').replace(/[\t ]+/g, ' ').trim().slice(0, LONGEST_TEXT)
const pictureOf = (node: XmlNode | undefined): { image?: string } => {
  const path = node?.attributes.path
  try {
    const image = path && pathOf(path)
    return image ? { image } : {}
  } catch {
    return {}
  }
}

/** Without a word about the order, it is by name. */
function inOrder<T extends { name: string }>(node: XmlNode | undefined, items: T[]): T[] {
  const order = node?.attributes.order?.trim().toLowerCase() ?? 'ascending'
  if (order === 'explicit') return items
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
  return order === 'descending' ? sorted.reverse() : sorted
}

function readOption(node: XmlNode): FomodOption {
  const type = child(node, 'typedescriptor')
  const depends = child(type, 'dependencytype')
  const nameOfKind = (one: XmlNode | undefined): string | undefined => one?.attributes.name
  return {
    name: text(node.attributes.name) || 'No name',
    description: text(child(node, 'description')?.text),
    ...pictureOf(child(node, 'image')),
    kind: same(OPTION_KINDS, nameOfKind(depends ? child(depends, 'defaulttype') : child(type, 'type')), 'Optional'),
    kinds: childrenOf(child(depends, 'patterns'), 'pattern').map((pattern) => ({ when: conditionOf(child(pattern, 'dependencies')) ?? { all: [] }, kind: same(OPTION_KINDS, nameOfKind(child(pattern, 'type')), 'Optional') })),
    flags: childrenOf(child(node, 'conditionflags'), 'flag').map((flag) => ({ name: flag.attributes.name ?? '', value: flag.text.trim() })),
    files: readFiles(child(node, 'files'))
  }
}
function readGroup(node: XmlNode): FomodGroup {
  const options = child(node, 'plugins')
  return { name: text(node.attributes.name), kind: same(GROUP_KINDS, node.attributes.type, 'SelectAny'), options: inOrder(options, childrenOf(options, 'plugin').map(readOption)) }
}
function readStep(node: XmlNode): FomodStep {
  const groups = child(node, 'optionalfilegroups')
  const when = conditionOf(child(node, 'visible'))
  return { name: text(node.attributes.name), ...(when && { when }), groups: inOrder(groups, childrenOf(groups, 'group').map(readGroup)) }
}

export function parseFomod(data: Buffer): Fomod {
  let config: XmlNode
  try {
    config = parseXml(decodeXml(data).replace(/^\uFEFF/, ''))
  } catch (error) {
    if (error instanceof BadXml) throw new BadArchive('The app cannot read the installer of this mod.')
    throw error
  }
  if (config.name !== 'config') throw new BadArchive('The app cannot read the installer of this mod.')
  const steps = child(config, 'installsteps')
  // Old installers have only groups.
  const groups = child(config, 'optionalfilegroups')
  const needs = conditionOf(child(config, 'moduledependencies'))
  return {
    name: text(child(config, 'modulename')?.text),
    ...pictureOf(child(config, 'moduleimage')),
    ...(needs && { needs }),
    required: readFiles(child(config, 'requiredinstallfiles')),
    steps: groups ? [readStep({ name: 'installstep', attributes: { name: '' }, children: [groups], text: '' })] : inOrder(steps, childrenOf(steps, 'installstep').map(readStep)),
    also: childrenOf(child(child(config, 'conditionalfileinstalls'), 'patterns'), 'pattern').map((pattern) => ({ when: conditionOf(child(pattern, 'dependencies')) ?? { all: [] }, files: readFiles(child(pattern, 'files')) }))
  }
}

export interface Chosen {
  source: UnpackedFile
  /** From the folder that the mod goes to. */
  path: string
}

/** Finds the files in the archive. Of two for the same place, the later one wins. */
export function resolveFiles(wanted: FomodFile[], files: UnpackedFile[], root: string): { chosen: Chosen[]; missing: string[] } {
  const byKey = new Map(files.map((file) => [keyOf(file.path), file]))
  const chosen = new Map<string, Chosen>()
  const missing: string[] = []
  const inRoot = (path: string): string => [root, path].filter(Boolean).join('\\')
  for (const { from, to, isFolder } of wanted) {
    const start = inRoot(from)
    const place = (source: UnpackedFile, target: string): void => {
      const checked = checkPath(target)
      if ('problem' in checked) throw new BadArchive(`The app does not use this installer. ${checked.problem}`)
      chosen.set(keyOf(checked.path), { source, path: checked.path })
    }
    if (!isFolder) {
      const source = byKey.get(keyOf(start))
      if (source) place(source, to)
      else missing.push(from)
      continue
    }
    const inside = files.filter(({ path }) => start === '' || keyOf(path).startsWith(`${keyOf(start)}\\`))
    if (inside.length === 0) missing.push(from)
    for (const source of inside) place(source, [to, start === '' ? source.path : source.path.slice(start.length + 1)].filter(Boolean).join('\\'))
  }
  return { chosen: [...chosen.values()], missing }
}

/** Only what the page can show, by what the file really is. */
export function pictureType(data: Buffer): string | undefined {
  const start = data.subarray(0, 12).toString('latin1')
  if (start.startsWith('\x89PNG\r\n')) return 'image/png'
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (/^GIF8[79]a/.test(start)) return 'image/gif'
  if (start.startsWith('RIFF') && start.slice(8, 12) === 'WEBP') return 'image/webp'
  if (start.startsWith('BM')) return 'image/bmp'
  return undefined
}
