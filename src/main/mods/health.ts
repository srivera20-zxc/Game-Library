import { lstat, readdir } from 'node:fs/promises'
import { win32 } from 'node:path'
import { blockText, type Block, type ModHealth, type ModNeed, type ModProblem } from '../../shared/mods'
import { problemsIn, type PluginList } from '../../shared/plugins'
import { unusedOf } from './conflicts'
import { idOf } from './places'
import type { SavedGame, SavedMod } from './record'

/** Looks for what can be wrong with the mods of a game. Changes nothing, and says for each thing how to fix it. */

const MOST_ITEMS = 100
const mods = (count: number): string => (count === 1 ? '1 mod' : `${count} mods`)
const filesOf = (count: number): string => (count === 1 ? '1 file' : `${count.toLocaleString('en')} files`)

/** The needed mods of each one, and how those are here. */
export function needsOf(all: SavedMod[]): Map<string, ModNeed[]> {
  const byPage = new Map<string, SavedMod[]>()
  for (const mod of all) if (mod.nexus) byPage.set(`${mod.nexus.domain} ${mod.nexus.modId}`, [...(byPage.get(`${mod.nexus.domain} ${mod.nexus.modId}`) ?? []), mod])
  return new Map(all.map((mod) => [mod.id, (mod.learned?.needs ?? []).map(({ modId, name }): ModNeed => {
    const found = byPage.get(`${mod.nexus?.domain} ${modId}`)
    const one = found?.find(({ on }) => on) ?? found?.[0]
    return { modId, name, state: !one ? 'missing' : one.on ? 'on' : 'off', ...(one && { id: one.id }) }
  })]))
}

/** Folders with nothing in them, also none further down. Of a tree of those, only the top one with all inside. */
export async function emptyIn(root: string, places: string[]): Promise<string[]> {
  const found: string[] = []
  const look = async (folder: string, depth: number): Promise<boolean> => {
    if (depth > 12 || found.length > 500) return false
    const entries = await readdir(win32.join(root, folder), { withFileTypes: true }).catch(() => undefined)
    if (!entries) return false
    let isEmpty = true
    for (const entry of entries) if (!entry.isDirectory() || !(await look(win32.join(folder, entry.name), depth + 1))) isEmpty = false
    if (isEmpty) found.push(folder)
    return isEmpty
  }
  for (const place of places) {
    for (const entry of await readdir(win32.join(root, place), { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) await look(win32.join(place, entry.name), 1)
  }
  return found
}

interface Known {
  saved: SavedGame | undefined
  own: SavedMod[]
  block: Block | undefined
  /** Files that are not as the app put them, by mod. */
  changed: Map<string, { path: string; gone: boolean }[]>
  /** The app's folder for this game. */
  vault: string | undefined
  older: Map<string, { made: string; now: string }>
  empty: string[]
  plugins: PluginList | undefined
  stuck: string | undefined
}

export async function checkHealth({ saved, own, block, changed, vault, older, empty, plugins, stuck }: Known): Promise<ModHealth> {
  const problems: ModProblem[] = []
  const add = (kind: ModProblem['kind'], title: string, text: string, more: Pick<ModProblem, 'items' | 'fix'> = {}): void =>
    void problems.push({ id: idOf(`${kind} ${title}`), kind, title, text, ...more, ...(more.items && { items: more.items.slice(0, MOST_ITEMS) }) })
  const nameOf = new Map(own.map(({ id, name }) => [id, name]))
  if (stuck) add('stuck', 'A change is not finished', stuck, { fix: { label: 'Try again', open: 'look' } })
  const on = own.filter((mod) => mod.on)
  if (block && on.length > 0) add('blocked', `${mods(on.length)} still on in a game that gets none`, blockText(block).join('. '), { items: on.map(({ name }) => name), fix: { label: 'Turn all off', change: { do: 'allOff' } } })

  const broken = [...changed].flatMap(([id, files]) => files.map((one) => ({ ...one, mod: nameOf.get(id) ?? '' })))
  const [gone, other] = [broken.filter((one) => one.gone), broken.filter((one) => !one.gone)]
  const put = !block && !stuck ? { fix: { label: 'Put back', change: { do: 'repair' as const } } } : {}
  if (gone.length > 0) add('changed', `${filesOf(gone.length)} of your mods ${gone.length === 1 ? 'is' : 'are'} missing in the game`, 'Something else removed them. The app has a copy of each and can put them back.', { items: gone.map(({ path, mod }) => `${path} (${mod})`), ...put })
  if (other.length > 0) add('changed', `${filesOf(other.length)} of your mods ${other.length === 1 ? 'has' : 'have'} changed`, 'An update of the game or another app did this. When you put them back, the app keeps a copy of what is there now.', { items: other.map(({ path, mod }) => `${path} (${mod})`), ...put })

  let count = 0
  for (const mod of own) {
    const lost: string[] = []
    for (const { path, bytes } of mod.files) {
      count++
      const info = vault && (await lstat(win32.join(vault, mod.folder, path)).catch(() => undefined))
      if (!info || info.size !== bytes) lost.push(path)
    }
    if (lost.length === 0) continue
    const { nexus } = mod
    add('copy', `The app’s copy of ${mod.name} is not complete`, `${filesOf(lost.length)} of it ${lost.length === 1 ? 'is' : 'are'} missing or damaged in the app’s own folder, so the mod cannot be turned on. ${nexus ? 'Get it again, add it, and remove this one.' : 'Add it again from its file, and remove this one.'}`,
      { items: lost, ...(nexus && { fix: { label: 'Get it again', get: [{ modId: nexus.modId, fileId: nexus.fileId, name: mod.name }] } }) })
  }

  const needs = needsOf(own)
  const missing = new Map<number, { name: string; by: string[] }>()
  const off = new Map<string, { name: string; by: string[] }>()
  for (const mod of on) {
    for (const { modId, name, state, id } of needs.get(mod.id)!) {
      if (state === 'missing') missing.set(modId, { name, by: [...(missing.get(modId)?.by ?? []), mod.name] })
      if (state === 'off') off.set(id!, { name: nameOf.get(id!)!, by: [...(off.get(id!)?.by ?? []), mod.name] })
    }
  }
  for (const [modId, { name, by }] of missing) add('need', `${name} is missing`, `${by.length === 1 ? by[0] : mods(by.length)} ${by.length === 1 ? 'needs' : 'need'} it, says the page on Nexus Mods. If you have it from somewhere else, link it to its page.`, { ...(by.length > 1 && { items: by }), fix: { label: 'Get it', get: [{ modId, name }] } })
  for (const [id, { name, by }] of off) add('need', `${name} is off`, `${by.length === 1 ? by[0] : mods(by.length)} ${by.length === 1 ? 'needs' : 'need'} it.`, { ...(by.length > 1 && { items: by }), ...(!block && { fix: { label: 'Turn on', change: { do: 'switch', ids: [id], on: true } } }) })

  for (const mod of on) {
    const old = older.get(mod.id)
    if (old) add('older', `${mod.name} may be too old for the game`, `Its page names ${old.made}, and version ${old.now} is installed. It can still work. Nothing here can fix that, so look at its page for a newer file or for what others say.`, { fix: { label: 'Show the mod', mod: mod.id } })
  }
  for (const id of unusedOf(own)) add('unused', `${nameOf.get(id)} is on for nothing`, 'Other mods win every file of it. Move it down in the order, or turn it off.', { fix: { label: 'Show the mod', mod: id } })
  if (plugins) {
    const wrong = problemsIn(plugins.plugins)
    if (wrong.length > 0) add('plugins', `${wrong.length === 1 ? '1 plugin is' : `${wrong.length} plugins are`} on without what ${wrong.length === 1 ? 'it needs' : 'they need'}`, 'The game may not start like this. Plugin order shows what is missing, off or in the wrong place.', { items: wrong.map(({ plugin, masters }) => `${plugin.name} needs ${masters.map(({ name }) => name).join(', ')}`), fix: { label: 'Open Plugin order', open: 'plugins' } })
  }
  if (empty.length > 0) add('folders', empty.length === 1 ? '1 empty folder for mods' : `${empty.length} empty folders for mods`, 'A mod that is gone left them behind. Only folders without a single file in them go away.', { items: empty, ...(!block && !stuck && saved && { fix: { label: 'Remove them', change: { do: 'tidy' } } }) })
  return { problems, mods: own.length, files: count }
}
