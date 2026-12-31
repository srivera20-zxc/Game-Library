/** Plugins of the games from Bethesda: which are on, and in which order the game loads them. */

export interface GamePlugin {
  name: string
  on: boolean
  /** The game loads it always and in its own place. */
  fixed?: true
  /** The game loads it before all that are not. */
  master?: true
  /** It takes none of the 254 places. */
  light?: true
  /** The names of the plugins that it needs. */
  masters: string[]
  /** It is in the list, and there is no such file. */
  gone?: true
  /** The app could not read it. */
  unreadable?: true
  /** The mod of the app that it came with. */
  mod?: string
}

export interface PluginList {
  /** The edition of the game, in words. */
  game: string
  /** Stands for what the file held. Saving works only on that. */
  at: string
  plugins: GamePlugin[]
  /** Why the app only shows the list. */
  why?: string
  /** There is a list from before the last change. */
  undo?: true
}
export type PluginsChange = { do: 'save'; at: string; plugins: { name: string; on: boolean }[] } | { do: 'undo' }

const keyOf = (name: string): string => name.toLowerCase()

export interface MasterState {
  name: string
  state: 'ok' | 'off' | 'missing' | 'late'
}
/** How the plugins are that each one needs. `late`: it comes after the one that needs it. */
export function masterStates(plugins: GamePlugin[]): Map<string, MasterState[]> {
  const at = new Map(plugins.map((one, i) => [keyOf(one.name), i]))
  return new Map(plugins.map((plugin, i) => [plugin.name, plugin.masters.map((name): MasterState => {
    const place = at.get(keyOf(name))
    const found = place === undefined ? undefined : plugins[place]
    return { name, state: !found || found.gone ? 'missing' : !found.on ? 'off' : place! > i ? 'late' : 'ok' }
  })]))
}

/** What is wrong with a plugin that is on. */
export const problemsIn = (plugins: GamePlugin[]): { plugin: GamePlugin; masters: MasterState[] }[] => {
  const states = masterStates(plugins)
  return plugins.flatMap((plugin) => {
    const masters = plugin.on && !plugin.gone ? states.get(plugin.name)!.filter(({ state }) => state !== 'ok') : []
    return masters.length > 0 ? [{ plugin, masters }] : []
  })
}

/** The same list with those that the game loads always first, then masters, then the rest, and each after what it needs. What needs no change stays as it is. */
export function settle(plugins: GamePlugin[]): GamePlugin[] {
  const group = ({ fixed, master }: GamePlugin): number => (fixed ? 0 : master ? 1 : 2)
  const byName = new Map(plugins.map((one) => [keyOf(one.name), one]))
  const done = new Set<GamePlugin>()
  const list: GamePlugin[] = []
  const add = (plugin: GamePlugin, above: ReadonlySet<GamePlugin>): void => {
    if (done.has(plugin) || above.has(plugin)) return
    const way = new Set([...above, plugin])
    for (const name of plugin.masters) {
      const master = byName.get(keyOf(name))
      if (master && group(master) === group(plugin)) add(master, way)
    }
    done.add(plugin)
    list.push(plugin)
  }
  for (const wanted of [0, 1, 2]) for (const plugin of plugins) if (group(plugin) === wanted) add(plugin, new Set())
  return list
}

/** Turning one on turns on what it needs. Turning one off turns off what needs it. */
export function withPlugin(plugins: GamePlugin[], name: string, on: boolean): { plugins: GamePlugin[]; also: string[] } {
  const byName = new Map(plugins.map((one) => [keyOf(one.name), one]))
  const changed = new Set<string>()
  const visit = (key: string): void => {
    const plugin = byName.get(key)
    if (!plugin || plugin.fixed || plugin.gone || changed.has(key) || (key !== keyOf(name) && plugin.on === on)) return
    changed.add(key)
    if (on) plugin.masters.forEach((one) => visit(keyOf(one)))
    else for (const one of plugins) if (one.masters.some((master) => keyOf(master) === key)) visit(keyOf(one.name))
  }
  visit(keyOf(name))
  return { plugins: plugins.map((one) => (changed.has(keyOf(one.name)) ? { ...one, on } : one)), also: [...changed].filter((key) => key !== keyOf(name)).map((key) => byName.get(key)!.name) }
}

/** The most plugins that a game loads. */
export const MOST_FULL = 254
export const MOST_LIGHT = 4096
export const countPlugins = (plugins: GamePlugin[]): { full: number; light: number } => {
  const on = plugins.filter((one) => one.on && !one.gone)
  const light = on.filter((one) => one.light).length
  return { full: on.length - light, light }
}
