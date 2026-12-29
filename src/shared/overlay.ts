/** The performance overlay: one line of text in groups. What it can show, how it looks, and the checks for a saved one. Shared by the main process and both pages. */

import { sameName } from './collections'
import type { LiveSources } from './sources'

/** `mark`: a small word before the number, where the unit alone does not say what it is. `digits`: room to keep, so that the line does not shake. `seconds`: how far back it looks, unless the user chose otherwise. */
export const METRICS = {
  fps: { name: 'Frame rate', unit: '', digits: 3, seconds: 0.5 },
  /** Without the frames that DLSS or FSR makes up. Shows only while there are any. */
  real: { name: 'Real frame rate', mark: 'real', unit: '', digits: 2, seconds: 0.5 },
  low: { name: '1% low', mark: '1%', unit: '', digits: 2, seconds: 10 },
  frameTime: { name: 'Frame time', unit: 'ms', digits: 2.6, seconds: 0.5 },
  latency: { name: 'PC latency', unit: 'ms', digits: 2, seconds: 0.5 },
  gpu: { name: 'Use', unit: '%', digits: 2 },
  gpuTemp: { name: 'Temperature', unit: '°C', digits: 2 },
  gpuPower: { name: 'Power', unit: 'W', digits: 3 },
  gpuClock: { name: 'Speed', unit: 'MHz', digits: 4 },
  gpuFan: { name: 'Fan', mark: 'fan', unit: '%', digits: 2 },
  gpuTime: { name: 'Time per frame', unit: 'ms', digits: 2.6, seconds: 0.5 },
  gpuMemory: { name: 'Graphics memory', unit: 'GB', digits: 3.4 },
  cpu: { name: 'Use', unit: '%', digits: 2 },
  cpuTemp: { name: 'Temperature', unit: '°C', digits: 2 },
  cpuCore: { name: 'Busiest thread', mark: 'max', unit: '%', digits: 2 },
  cpuTime: { name: 'Time per frame', unit: 'ms', digits: 2.6, seconds: 0.5 },
  memory: { name: 'Memory', unit: 'GB', digits: 3.4 },
  time: { name: 'Time of day', unit: '', digits: 5 },
  /** Since the game was opened. */
  session: { name: 'Session playtime', unit: '', digits: 3 }
} as const satisfies Record<string, { name: string; mark?: string; unit: string; digits: number; seconds?: number }>

export type Metric = keyof typeof METRICS

/** What the user changed for one metric. Missing: the default. */
export interface MetricOptions {
  decimals?: number
  /** One of `periodsOf`. */
  seconds?: number
  /** One of `REFRESH`. Missing: as the whole overlay. */
  refresh?: number
  /** Without its unit. */
  unit?: false
  colour?: string
}
export type AllMetricOptions = Partial<Record<Metric, MetricOptions>>

export const DECIMALS = [0, 1, 2] as const

/** The choices for how far back a metric looks. None for one that is read as it is. */
export const periodsOf = (metric: Metric): readonly number[] => (metric === 'low' ? [1, 5, 10, 30, 60] : 'seconds' in METRICS[metric] ? [0.25, 0.5, 1, 2, 5] : [])

/** In milliseconds. */
export function periodOf(metric: Metric, options: AllMetricOptions = {}): number {
  const { seconds } = METRICS[metric] as { seconds?: number }
  return 1000 * (options[metric]?.seconds ?? seconds ?? 0)
}

export const refreshOf = (metric: Metric, { refresh, metrics }: Pick<OverlayConfig, 'refresh' | 'metrics'>): number => metrics[metric]?.refresh ?? refresh

/** A time and not a number, so it has no decimals. */
export const isClock = (metric: Metric): boolean => metric === 'time' || metric === 'session'

export const decimalsOf = (metric: Metric, options: AllMetricOptions = {}): number =>
  options[metric]?.decimals ?? (METRICS[metric].unit === 'GB' || ['frameTime', 'gpuTime', 'cpuTime'].includes(metric) ? 1 : 0)

/** Changes one metric. A value of undefined goes back to the default. */
export function setMetric(all: AllMetricOptions, metric: Metric, patch: { [K in keyof MetricOptions]?: MetricOptions[K] | undefined }): AllMetricOptions {
  const { [metric]: before, ...rest } = all
  const next = Object.fromEntries(Object.entries({ ...before, ...patch }).filter(([, value]) => value !== undefined)) as MetricOptions
  return Object.keys(next).length > 0 ? { ...rest, [metric]: next } : rest
}

/** How often the overlay shows new numbers, in milliseconds. */
export const REFRESH = [100, 250, 500, 1000, 2000] as const

/** Metrics that share a label. They always show in this order. */
export const GROUPS = {
  fps: { name: 'Frame rate', label: 'FPS', metrics: ['fps', 'real', 'low', 'frameTime'], colour: '#7fd1ae' },
  latency: { name: 'Latency', label: 'LAT', metrics: ['latency'], colour: '#ffb86b' },
  gpu: { name: 'Graphics card', label: 'GPU', metrics: ['gpu', 'gpuTemp', 'gpuPower', 'gpuClock', 'gpuFan', 'gpuTime'], colour: '#a5d86e' },
  vram: { name: 'Graphics memory', label: 'VRAM', metrics: ['gpuMemory'], colour: '#d3c46a' },
  cpu: { name: 'Processor', label: 'CPU', metrics: ['cpu', 'cpuTemp', 'cpuCore', 'cpuTime'], colour: '#7db8ff' },
  ram: { name: 'Memory', label: 'RAM', metrics: ['memory'], colour: '#cba4ff' },
  time: { name: 'Time', label: '', metrics: ['time', 'session'], colour: '#c3cad1' }
} as const satisfies Record<string, { name: string; label: string; metrics: readonly Metric[]; colour: string }>

export type GroupId = keyof typeof GROUPS
export const GROUP_IDS = Object.keys(GROUPS) as GroupId[]

/** Every group is always in the list, in the order of the line. One without metrics does not show. */
export interface Group {
  id: GroupId
  show: Metric[]
  /** `#rrggbb`. Missing: the colour that all titles share. */
  colour?: string
}

export const SPOTS = ['topLeft', 'top', 'topRight', 'left', 'right', 'bottomLeft', 'bottom', 'bottomRight'] as const
export type Spot = (typeof SPOTS)[number]

export const SEPARATORS = ['line', 'dot', 'none'] as const

export interface OverlayLook {
  background: string
  /** 0 to 100. Of the background only. */
  opacity: number
  /** 20 to 100. Of the text only. */
  textOpacity: number
  /** Of the numbers. */
  text: string
  /** Of the titles of groups without a colour of their own. */
  title: string
  /** The numbers have the colour of their title. */
  colourAll: boolean
  /** Between the groups. */
  separator: (typeof SEPARATORS)[number]
  /** In pixels. Every space follows from the size of the text. */
  size: number
  radius: number
  /** Yellow and red for a low frame rate, a hot graphics card or a hot processor. */
  warn: boolean
}

export interface OverlayConfig {
  /** Settings from before 0.6.0 have none. */
  version: 1
  /** An Electron accelerator, for example `Control+Shift+F9`. */
  shortcut: string
  /** Whether the shortcut works at all. */
  enabled: boolean
  spot: Spot
  /** Pixels from the edges. */
  marginX: number
  marginY: number
  /** Also follows a program that does not fill the screen. */
  windowed: boolean
  /** Each group on its own line, for a corner. */
  stacked: boolean
  /** One of `REFRESH`. */
  refresh: number
  groups: Group[]
  metrics: AllMetricOptions
  look: OverlayLook
}

export const RANGES = { opacity: [0, 100], textOpacity: [20, 100], size: [9, 32], radius: [0, 20] } as const satisfies Partial<Record<keyof OverlayLook, readonly [number, number]>>
export const MARGIN = [0, 300] as const

type Shown = Partial<Record<GroupId, Metric[]>>
const SHORT: Shown = { fps: ['fps'], gpu: ['gpu'], cpu: ['cpu'] }

export const CONTENTS: Record<string, Shown> = {
  'FPS only': { fps: ['fps'] },
  Short: SHORT,
  Standard: { fps: ['fps', 'real', 'low'], latency: ['latency'], gpu: ['gpu', 'gpuTemp'], cpu: ['cpu', 'cpuTemp'], ram: ['memory'] },
  Everything: Object.fromEntries(GROUP_IDS.map((id) => [id, [...GROUPS[id].metrics]]))
}

/** Keeps the order and the colours. */
export const showOnly = (groups: Group[], shown: Shown): Group[] => groups.map((group) => ({ ...group, show: shown[group.id] ?? [] }))

export const DEFAULT_GROUPS = showOnly(GROUP_IDS.map((id) => ({ id, show: [], colour: GROUPS[id].colour })), CONTENTS.Standard!)

export const DEFAULT_LOOK: OverlayLook = {
  background: '#0b0d10', opacity: 60, textOpacity: 100, text: '#ffffff', title: '#ffffff', colourAll: false, separator: 'line', size: 13, radius: 4, warn: true
}

/** Colours for every group at once. `titles` missing: each group has its own. */
export const COLOURS: Record<string, { titles?: string; look: Partial<OverlayLook> }> = {
  'By group': { look: { text: '#ffffff', colourAll: false } },
  'All by group': { look: { colourAll: true } },
  'All white': { titles: '#ffffff', look: { text: '#ffffff', colourAll: false } },
  'Grey titles': { titles: '#a3adb7', look: { text: '#ffffff', colourAll: false } },
  // Black needs something lighter behind it.
  'Black titles': { titles: '#000000', look: { text: '#ffffff', colourAll: false, background: '#66727e', opacity: 80 } }
}

/** One colour for all titles, or each group's own again. */
export const paintTitles = (groups: Group[], own: boolean): Group[] => groups.map(({ id, show }) => ({ id, show, ...(own && { colour: GROUPS[id].colour }) }))

export const LOOKS: Record<string, Partial<OverlayLook>> = {
  Glass: {},
  Solid: { opacity: 100, radius: 0 },
  Faint: { opacity: 25, textOpacity: 70 },
  'Text only': { opacity: 0, separator: 'none' }
}

export const DEFAULT_OVERLAY: OverlayConfig = {
  version: 1, shortcut: 'Control+Shift+F9', enabled: true, spot: 'topLeft', marginX: 0, marginY: 0, windowed: false, stacked: false, refresh: 250, groups: DEFAULT_GROUPS, metrics: {}, look: DEFAULT_LOOK
}

/** What the overlay draws. A metric that cannot be read is missing. */
export interface Sample {
  values: Partial<Record<Metric, number>>
  /** The latency is worked out from the frames, because the game does not report its own. */
  latencyEstimated?: boolean
  /** Frame generation is on, so `real` is worth showing. */
  generating?: boolean
}

export interface OverlayState {
  /** Switched on. It can still be waiting for a game. */
  on: boolean
  /** It shows the example numbers, whether it is on or not. */
  preview?: true
  /** The program that is being measured, for example `Hades.exe`. */
  program?: string
  /** Only while it is on. */
  sources?: LiveSources
  problem?: string
  /** Whether RivaTuner is open. Only while the overlay is on. */
  riva?: 'open' | 'closed'
  /** The games that are open, the one that is measured first. Only while the overlay is on. */
  games?: OverlayGame[]
  /** Games whose settings in RivaTuner this app has changed. */
  fixed?: FixedGame[]
  /** For a message, until the user has answered it. */
  warning?: OverlayWarning
}

/** How the interface names a game that is open: by its program, for example `dota2.exe`. */
interface NamedGame {
  program: string
  /** From the library, or else the program. */
  title: string
  gameId?: string
}

export interface OverlayGame extends NamedGame {
  /** The one whose numbers show. */
  playing?: true
  /** What RivaTuner takes it for, for example `DirectX 11`. */
  api?: string
  /**
   * `showing`: RivaTuner draws there, and nothing speaks against it. The app cannot see the screen. `starting`: too early to tell.
   * `waiting`: RivaTuner is in it, but has nothing to draw, for example because no game fills the screen. `absent`: RivaTuner is not in it.
   * `doubtful`: RivaTuner takes it for DirectX 10, and may draw where nobody can see it. `restart`: fixed, but still open from before. `lost`: the fix took the overlay away.
   */
  state: 'showing' | 'starting' | 'waiting' | 'absent' | 'doubtful' | 'restart' | 'lost'
  /** Its fix has worked. */
  fixed?: true
}

export interface FixedGame extends NamedGame {
  /** `restart`: not started since. `still`: it did not help. `lost`: RivaTuner now draws nothing there. */
  state: 'restart' | 'works' | 'still' | 'lost'
}

export interface OverlayWarning extends NamedGame {
  state: 'doubtful' | 'lost'
}

/** `seen`: the user sees the overlay. `told`: the message was read. `folder`: opens the one with RivaTuner's settings for games. */
export const GAME_ANSWERS = ['fix', 'undo', 'seen', 'told', 'folder'] as const
export type GameAnswer = (typeof GAME_ANSWERS)[number]

/** The plain name of a program, without a folder. The helper checks the same again (Profile.cs). */
export const isProgram = (value: unknown): value is string =>
  typeof value === 'string' && /^[\p{L}\p{N}_][\p{L}\p{N} _.,'&!+()[\]#@~-]{0,120}\.exe$/iu.test(value) && !/^(con|prn|aux|nul|com\d|lpt\d)\./i.test(value)

const isColour = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const isWhole = (value: unknown, low: number, high: number): value is number => Number.isInteger(value) && (value as number) >= low && (value as number) <= high
const isIn = <T>(list: readonly T[], value: unknown): value is T => (list as readonly unknown[]).includes(value)

const MODIFIERS = ['Control', 'Alt', 'Shift', 'Super']
const KEY = /^([A-Z0-9]|F([1-9]|1\d|2[0-4])|num\d|Insert|Delete|Home|End|PageUp|PageDown|Up|Down|Left|Right|Space|`)$/

/** A letter needs Ctrl or Alt, or it could not be typed in any program any more. */
export function isShortcut(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parts = value.split('+')
  const key = parts.pop()!
  if (!KEY.test(key) || new Set(parts).size !== parts.length || !parts.every((part) => MODIFIERS.includes(part))) return false
  return /^F\d/.test(key) || parts.some((part) => part !== 'Shift')
}

export const FOCUS_SHORTCUT = 'Control+Shift+F10'

/** Made-up numbers, to show the overlay without a game. */
export const EXAMPLE: Sample = {
  generating: true,
  values: { fps: 118.36, real: 59.18, low: 87.24, frameTime: 8.45, latency: 24.18, gpuTime: 7.42, cpuTime: 5.13, gpu: 92, gpuTemp: 66, gpuPower: 412.37, gpuClock: 2685, gpuMemory: 10.23, gpuFan: 54, cpu: 38.27, cpuTemp: 61.38, cpuCore: 71.42, memory: 28.64, time: new Date(2026, 0, 1, 21, 45).getTime(), session: 83 * 60_000 }
}

/** Puts an item where another one is. */
export function moveItem<T extends { id: string }>(items: T[], id: T['id'], to: number): T[] {
  const item = items.find((one) => one.id === id)
  return item ? items.filter((one) => one !== item).toSpliced(to, 0, item) : items
}

export function toggleMetric(groups: Group[], id: GroupId, metric: Metric): Group[] {
  return groups.map((group) => {
    if (group.id !== id) return group
    const on = !group.show.includes(metric)
    return { ...group, show: GROUPS[id].metrics.filter((one) => (one === metric ? on : group.show.includes(one))) }
  })
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Returns a clean copy, or undefined when anything in it is not valid. */
export function parseOverlay(value: unknown): OverlayConfig | undefined {
  if (!isObject(value)) return undefined
  const { shortcut, enabled, spot, marginX, marginY, windowed, stacked, refresh = DEFAULT_OVERLAY.refresh, groups, metrics = {}, look } = value
  if (!isShortcut(shortcut) || typeof enabled !== 'boolean' || !isIn(SPOTS, spot) || !isWhole(marginX, ...MARGIN) || !isWhole(marginY, ...MARGIN)) return undefined
  if (typeof windowed !== 'boolean' || typeof stacked !== 'boolean' || !isIn<number>(REFRESH, refresh)) return undefined
  const parsedGroups = parseGroups(groups)
  const parsedMetrics = parseMetrics(metrics)
  const parsedLook = parseLook(look)
  // Settings from before 0.5.5 have no refresh and no metrics.
  return parsedGroups && parsedMetrics && parsedLook && { version: 1, shortcut, enabled, spot, marginX, marginY, windowed, stacked, refresh, groups: parsedGroups, metrics: parsedMetrics, look: parsedLook }
}

/** Version 0.5.0 had a grid. Its shortcut and place stay, and the rest starts anew. Later ones had no real frame rate, which belongs to the frame rate. */
export function upgradeOverlay(value: unknown): OverlayConfig | undefined {
  if (!isObject(value) || !('tiles' in value)) {
    const config = parseOverlay(value)
    if (!config || (value as { version?: unknown }).version !== undefined) return config
    return { ...config, groups: config.groups.map((group) => (group.show.includes('fps') && !group.show.includes('real') ? toggleMetric([group], group.id, 'real')[0]! : group)) }
  }
  const { shortcut, enabled, spot, windowed } = value
  return parseOverlay({ ...DEFAULT_OVERLAY, shortcut, enabled, spot, windowed })
}

function parseGroups(value: unknown): Group[] | undefined {
  if (!Array.isArray(value) || value.length !== GROUP_IDS.length) return undefined
  const parsed: Group[] = []
  for (const one of value as unknown[]) {
    if (!isObject(one) || !isIn(GROUP_IDS, one.id) || (one.colour !== undefined && !isColour(one.colour)) || !Array.isArray(one.show)) return undefined
    const { id, show } = one
    const colour = one.colour as string | undefined
    const metrics: readonly Metric[] = GROUPS[id].metrics
    if (parsed.some((other) => other.id === id) || !show.every((metric) => isIn(metrics, metric))) return undefined
    parsed.push({ id, show: metrics.filter((metric) => show.includes(metric)), ...(colour !== undefined && { colour }) })
  }
  return parsed
}

function parseMetrics(value: unknown): AllMetricOptions | undefined {
  if (!isObject(value)) return undefined
  let all: AllMetricOptions = {}
  for (const [metric, one] of Object.entries(value)) {
    if (!isIn(Object.keys(METRICS) as Metric[], metric) || !isObject(one)) return undefined
    const { decimals, seconds, refresh, unit, colour } = one
    if (refresh !== undefined && !isIn<number>(REFRESH, refresh)) return undefined
    if ((decimals !== undefined && !isIn<number>(DECIMALS, decimals)) || (seconds !== undefined && !isIn(periodsOf(metric), seconds))) return undefined
    if ((unit !== undefined && unit !== false) || (colour !== undefined && !isColour(colour))) return undefined
    all = setMetric(all, metric, { decimals, seconds, refresh, unit, colour })
  }
  return all
}

function parseLook(value: unknown): OverlayLook | undefined {
  if (!isObject(value)) return undefined
  const look: Record<string, unknown> = {}
  for (const [key, normal] of Object.entries(DEFAULT_LOOK)) {
    const one = value[key]
    const range = (RANGES as Partial<Record<string, readonly [number, number]>>)[key]
    const good = key === 'separator' ? isIn(SEPARATORS, one) : range ? isWhole(one, ...range) : typeof normal === 'boolean' ? typeof one === 'boolean' : isColour(one)
    if (!good) return undefined
    look[key] = one
  }
  return look as unknown as OverlayLook
}

export function formatValue(metric: Metric, value: number | undefined, decimals = decimalsOf(metric)): string {
  if (value === undefined || !Number.isFinite(value)) return '–'
  if (metric === 'time') return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (metric === 'session') {
    const minutes = Math.floor(value / 60_000)
    return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
  }
  return value.toFixed(decimals)
}

/** `bad` and `poor` colour a value. The rest have no limit that suits every PC. */
export function rate(metric: Metric, value: number | undefined): 'bad' | 'poor' | undefined {
  if (value === undefined) return undefined
  if (metric === 'fps' || metric === 'low') return value < 30 ? 'bad' : value < 50 ? 'poor' : undefined
  if (metric === 'gpuTemp') return value >= 88 ? 'bad' : value >= 80 ? 'poor' : undefined
  // Many processors are made to run just below 95.
  if (metric === 'cpuTemp') return value >= 95 ? 'bad' : value >= 90 ? 'poor' : undefined
  if (metric === 'latency') return value >= 100 ? 'bad' : value >= 60 ? 'poor' : undefined
  return undefined
}

export const RATE_COLOURS = { poor: '#ffcf5c', bad: '#ff6b61' }

/**
 * The groups that have something to show now. Without frame generation, every frame is a real one.
 * Most PCs have no program that reads the processor's temperature, and without a game there is no session. A dash would only take up space.
 */
export function shownGroups(groups: Group[], sample: Sample): Group[] {
  const empty = (metric: Metric): boolean => (metric === 'real' ? !sample.generating : (metric === 'cpuTemp' || metric === 'session') && sample.values[metric] === undefined)
  return groups.map((group) => ({ ...group, show: group.show.filter((metric) => !empty(metric)) })).filter(({ show }) => show.length > 0)
}

/** What a saved layout holds: how the overlay looks and where it is. The shortcut and when it shows belong to the user, not to a layout. */
export const LAYOUT_KEYS = ['spot', 'marginX', 'marginY', 'stacked', 'refresh', 'groups', 'metrics', 'look'] as const satisfies readonly (keyof OverlayConfig)[]
export type LayoutConfig = Pick<OverlayConfig, (typeof LAYOUT_KEYS)[number]>
export interface OverlayLayout {
  id: string
  name: string
  config: LayoutConfig
}
export const LAYOUT_LIMITS = { count: 30, name: 40, text: 20_000 } as const

export const layoutOf = (config: LayoutConfig): LayoutConfig => Object.fromEntries(LAYOUT_KEYS.map((key) => [key, config[key]])) as unknown as LayoutConfig

/** Whether two values hold the same, in any order of their fields. */
export function isSame(a: unknown, b: unknown): boolean {
  if (!isObject(a) || !isObject(b)) return Object.is(a, b)
  return Array.isArray(a) === Array.isArray(b) && [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => isSame(a[key], b[key]))
}

export function parseLayoutName(value: unknown): string | undefined {
  const name = typeof value === 'string' ? value.trim().replace(/ +/g, ' ') : ''
  // No line breaks, and nothing that turns the direction of the text around it.
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) && name.length <= LAYOUT_LIMITS.name && !/[\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(name) ? name : undefined
}

export function parseLayoutConfig(value: unknown): LayoutConfig | undefined {
  const config = isObject(value) ? parseOverlay({ ...DEFAULT_OVERLAY, ...layoutOf(value as unknown as LayoutConfig) }) : undefined
  return config && layoutOf(config)
}

export const isLayoutId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,64}$/.test(value)

/** Leaves out what is not valid, and everything past the limit. So one bad layout in the file does not lose the others. */
export function parseLayouts(value: unknown): OverlayLayout[] {
  const layouts: OverlayLayout[] = []
  for (const one of Array.isArray(value) ? (value as unknown[]) : []) {
    if (layouts.length === LAYOUT_LIMITS.count) break
    if (!isObject(one) || !isLayoutId(one.id)) continue
    const { id } = one
    const name = parseLayoutName(one.name)
    const config = parseLayoutConfig(one.config)
    if (name === undefined || !config || layouts.some((other) => other.id === id || sameName(other.name, name))) continue
    layouts.push({ id, name, config })
  }
  return layouts
}

/** The name itself, or with a number behind it when it is taken. */
export function freeLayoutName(name: string, layouts: OverlayLayout[]): string {
  const isFree = (candidate: string) => !layouts.some((other) => sameName(other.name, candidate))
  if (isFree(name)) return name
  const base = name.slice(0, LAYOUT_LIMITS.name - 3).trim()
  let n = 2
  while (!isFree(`${base} ${n}`)) n++
  return `${base} ${n}`
}

/** A layout as text, to share. */
export const writeLayout = ({ name, config }: Pick<OverlayLayout, 'name' | 'config'>): string => JSON.stringify({ gameLibraryOverlay: 1, name, config: layoutOf(config) })

/** Text around it does no harm, because people copy a little too much. */
export function readLayout(text: string): Pick<OverlayLayout, 'name' | 'config'> | undefined {
  const from = text.search(/\{\s*"gameLibraryOverlay"/)
  if (text.length > LAYOUT_LIMITS.text || from < 0) return undefined
  // Text after it can hold a brace too.
  for (let end = text.length, tries = 0; tries < 20 && (end = text.lastIndexOf('}', end - 1)) > from; tries++) {
    try {
      const value: unknown = JSON.parse(text.slice(from, end + 1))
      if (!isObject(value) || value.gameLibraryOverlay !== 1) return undefined
      const name = parseLayoutName(value.name)
      const config = parseLayoutConfig(value.config)
      return name !== undefined && config ? { name, config } : undefined
    } catch {}
  }
  return undefined
}
