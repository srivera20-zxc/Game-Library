/** The performance overlay: one line of text in groups. What it can show, how it looks, and the checks for a saved one. Shared by the main process and both pages. */

/** `mark`: a small word before the number, where the unit alone does not say what it is. `digits`: room to keep, so that the line does not shake. `seconds`: how far back it looks, unless the user chose otherwise. */
export const METRICS = {
  fps: { name: 'Frame rate', unit: '', digits: 3, seconds: 0.5 },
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
  time: { name: 'Time of day', unit: '', digits: 5 }
} as const satisfies Record<string, { name: string; mark?: string; unit: string; digits: number; seconds?: number }>

export type Metric = keyof typeof METRICS

/** What the user changed for one metric. Missing: as standard. */
export interface MetricOptions {
  decimals?: number
  /** One of `periodsOf`. */
  seconds?: number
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

export const decimalsOf = (metric: Metric, options: AllMetricOptions = {}): number =>
  options[metric]?.decimals ?? (METRICS[metric].unit === 'GB' || ['frameTime', 'gpuTime', 'cpuTime'].includes(metric) ? 1 : 0)

/** Changes one metric. A value of undefined goes back to standard. */
export function setMetric(all: AllMetricOptions, metric: Metric, patch: { [K in keyof MetricOptions]?: MetricOptions[K] | undefined }): AllMetricOptions {
  const { [metric]: before, ...rest } = all
  const next = Object.fromEntries(Object.entries({ ...before, ...patch }).filter(([, value]) => value !== undefined)) as MetricOptions
  return Object.keys(next).length > 0 ? { ...rest, [metric]: next } : rest
}

/** How often the overlay shows new numbers, in milliseconds. */
export const REFRESH = [100, 250, 500, 1000, 2000] as const

/** Metrics that share a label. They always show in this order. */
export const GROUPS = {
  fps: { name: 'Frame rate', label: 'FPS', metrics: ['fps', 'low', 'frameTime'], colour: '#7fd1ae' },
  latency: { name: 'Latency', label: 'LAT', metrics: ['latency'], colour: '#ffb86b' },
  gpu: { name: 'Graphics card', label: 'GPU', metrics: ['gpu', 'gpuTemp', 'gpuPower', 'gpuClock', 'gpuFan', 'gpuTime'], colour: '#a5d86e' },
  vram: { name: 'Graphics memory', label: 'VRAM', metrics: ['gpuMemory'], colour: '#d3c46a' },
  cpu: { name: 'Processor', label: 'CPU', metrics: ['cpu', 'cpuTemp', 'cpuCore', 'cpuTime'], colour: '#7db8ff' },
  ram: { name: 'Memory', label: 'RAM', metrics: ['memory'], colour: '#cba4ff' },
  time: { name: 'Time of day', label: '', metrics: ['time'], colour: '#c3cad1' }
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
  bold: boolean
  shadow: boolean
  /** Yellow and red for a low frame rate, a hot graphics card or a hot processor. */
  warn: boolean
}

export interface OverlayConfig {
  /** An Electron accelerator, for example `Control+Shift+F9`. */
  shortcut: string
  /** Whether the shortcut works at all. */
  enabled: boolean
  spot: Spot
  /** Pixels from the edges. */
  marginX: number
  marginY: number
  /** Leaves the screen while no game is open. */
  onlyInGame: boolean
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
  Standard: { fps: ['fps', 'low'], latency: ['latency'], gpu: ['gpu', 'gpuTemp'], cpu: ['cpu', 'cpuTemp'], ram: ['memory'] },
  Everything: Object.fromEntries(GROUP_IDS.map((id) => [id, [...GROUPS[id].metrics]]))
}

/** Keeps the order and the colours. */
export const showOnly = (groups: Group[], shown: Shown): Group[] => groups.map((group) => ({ ...group, show: shown[group.id] ?? [] }))

export const DEFAULT_GROUPS = showOnly(GROUP_IDS.map((id) => ({ id, show: [], colour: GROUPS[id].colour })), CONTENTS.Standard!)

export const DEFAULT_LOOK: OverlayLook = {
  background: '#0b0d10', opacity: 60, textOpacity: 100, text: '#ffffff', title: '#ffffff', colourAll: false, separator: 'line', size: 13, radius: 4, bold: true, shadow: false, warn: true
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
  Faint: { opacity: 25, textOpacity: 70, shadow: true },
  'Text only': { opacity: 0, shadow: true, separator: 'none' }
}

export const DEFAULT_OVERLAY: OverlayConfig = {
  shortcut: 'Control+Shift+F9', enabled: true, spot: 'topLeft', marginX: 0, marginY: 0, onlyInGame: true, windowed: false, stacked: false, refresh: 250, groups: DEFAULT_GROUPS, metrics: {}, look: DEFAULT_LOOK
}

/** What the overlay draws. A metric that cannot be read is missing. */
export interface Sample {
  values: Partial<Record<Metric, number>>
  /** The latency is worked out from the frames, because the game does not report its own. */
  latencyEstimated?: boolean
}

export interface OverlayState {
  /** Switched on. It can still be waiting for a game. */
  on: boolean
  /** It shows the example numbers, whether it is on or not. */
  preview?: true
  /** The program that is being measured, for example `Hades.exe`. */
  program?: string
  /** Its frame rate comes from RivaTuner. */
  riva?: true
  problem?: string
}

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

/** Made-up numbers, to show the overlay without a game. */
export const EXAMPLE: Sample = {
  values: { fps: 118.36, low: 87.24, frameTime: 8.45, latency: 24.18, gpuTime: 7.42, cpuTime: 5.13, gpu: 92, gpuTemp: 66, gpuPower: 412.37, gpuClock: 2685, gpuMemory: 10.23, gpuFan: 54, cpu: 38.27, cpuTemp: 61.38, cpuCore: 71.42, memory: 28.64, time: new Date(2026, 0, 1, 21, 45).getTime() }
}

/** Puts a group where another one is. */
export function moveGroup(groups: Group[], id: GroupId, to: number): Group[] {
  const group = groups.find((one) => one.id === id)
  if (!group) return groups
  const rest = groups.filter((one) => one !== group)
  return [...rest.slice(0, to), group, ...rest.slice(to)]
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
  const { shortcut, enabled, spot, marginX, marginY, onlyInGame, windowed, stacked, refresh = DEFAULT_OVERLAY.refresh, groups, metrics = {}, look } = value
  if (!isShortcut(shortcut) || typeof enabled !== 'boolean' || !isIn(SPOTS, spot) || !isWhole(marginX, ...MARGIN) || !isWhole(marginY, ...MARGIN)) return undefined
  if (typeof onlyInGame !== 'boolean' || typeof windowed !== 'boolean' || typeof stacked !== 'boolean' || !isIn<number>(REFRESH, refresh)) return undefined
  const parsedGroups = parseGroups(groups)
  const parsedMetrics = parseMetrics(metrics)
  const parsedLook = parseLook(look)
  // Settings from before 0.5.5 have no refresh and no metrics.
  return parsedGroups && parsedMetrics && parsedLook && { shortcut, enabled, spot, marginX, marginY, onlyInGame, windowed, stacked, refresh, groups: parsedGroups, metrics: parsedMetrics, look: parsedLook }
}

/** Version 0.5.0 had a grid. Its shortcut and place stay, and the rest starts anew. */
export function upgradeOverlay(value: unknown): OverlayConfig | undefined {
  if (!isObject(value) || !('tiles' in value)) return parseOverlay(value)
  const { shortcut, enabled, spot, onlyInGame, windowed } = value
  return parseOverlay({ ...DEFAULT_OVERLAY, shortcut, enabled, spot, onlyInGame, windowed })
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
    const { decimals, seconds, unit, colour } = one
    if ((decimals !== undefined && !isIn<number>(DECIMALS, decimals)) || (seconds !== undefined && !isIn(periodsOf(metric), seconds))) return undefined
    if ((unit !== undefined && unit !== false) || (colour !== undefined && !isColour(colour))) return undefined
    all = setMetric(all, metric, { decimals, seconds, unit, colour })
  }
  return all
}

function parseLook(value: unknown): OverlayLook | undefined {
  if (!isObject(value)) return undefined
  const look: Record<string, unknown> = {}
  for (const [key, standard] of Object.entries(DEFAULT_LOOK)) {
    const one = value[key]
    const range = (RANGES as Partial<Record<string, readonly [number, number]>>)[key]
    const good = key === 'separator' ? isIn(SEPARATORS, one) : range ? isWhole(one, ...range) : typeof standard === 'boolean' ? typeof one === 'boolean' : isColour(one)
    if (!good) return undefined
    look[key] = one
  }
  return look as unknown as OverlayLook
}

export function formatValue(metric: Metric, value: number | undefined, decimals = decimalsOf(metric)): string {
  if (value === undefined || !Number.isFinite(value)) return '–'
  if (metric === 'time') return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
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
