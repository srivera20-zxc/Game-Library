/** The performance overlay: what it can show, how it looks, and the checks for a saved one. Shared by the main process and both pages. */

export const METRICS = {
  fps: { name: 'Frame rate', short: 'FPS', unit: '', group: 'Game' },
  low: { name: '1% low frame rate', short: '1% LOW', unit: '', group: 'Game' },
  frameTime: { name: 'Frame time', short: 'FRAME', unit: 'ms', group: 'Game' },
  latency: { name: 'PC latency', short: 'LATENCY', unit: 'ms', group: 'Game' },
  gpuTime: { name: 'Graphics card time per frame', short: 'GPU TIME', unit: 'ms', group: 'Game' },
  cpuTime: { name: 'Processor time per frame', short: 'CPU TIME', unit: 'ms', group: 'Game' },
  gpu: { name: 'Graphics card use', short: 'GPU', unit: '%', group: 'Graphics card' },
  gpuTemp: { name: 'Graphics card temperature', short: 'GPU TEMP', unit: '°C', group: 'Graphics card' },
  gpuPower: { name: 'Graphics card power', short: 'GPU POWER', unit: 'W', group: 'Graphics card' },
  gpuClock: { name: 'Graphics card speed', short: 'GPU CLOCK', unit: 'MHz', group: 'Graphics card' },
  gpuMemory: { name: 'Graphics memory', short: 'VRAM', unit: 'GB', group: 'Graphics card' },
  gpuFan: { name: 'Graphics card fan', short: 'GPU FAN', unit: '%', group: 'Graphics card' },
  cpu: { name: 'Processor use', short: 'CPU', unit: '%', group: 'PC' },
  cpuCore: { name: 'Busiest processor thread', short: 'CPU MAX', unit: '%', group: 'PC' },
  memory: { name: 'Memory', short: 'RAM', unit: 'GB', group: 'PC' },
  time: { name: 'Time of day', short: 'TIME', unit: '', group: 'PC' }
} as const satisfies Record<string, { name: string; short: string; unit: string; group: string }>

export type Metric = keyof typeof METRICS
export const METRIC_IDS = Object.keys(METRICS) as Metric[]

export const SPOTS = ['topLeft', 'top', 'topRight', 'left', 'right', 'bottomLeft', 'bottom', 'bottomRight'] as const
export type Spot = (typeof SPOTS)[number]

export const DISPLAYS = ['number', 'graph', 'bar'] as const
export type TileDisplay = (typeof DISPLAYS)[number]

/** One metric. Each is there at most once. `column` and `row` start at 0. */
export interface Tile {
  metric: Metric
  column: number
  row: number
  /** In columns. */
  width: number
  display: TileDisplay
  /** `#rrggbb`. Missing: the overlay's own value colour. */
  colour?: string
}

export const SHAPES = ['panel', 'tiles', 'bare'] as const

export interface OverlayLook {
  /** One panel, a separate box for each tile, or text only. */
  shape: (typeof SHAPES)[number]
  background: string
  /** 0 to 100. Of the background only. */
  opacity: number
  /** 20 to 100. Of everything. */
  alpha: number
  text: string
  label: string
  /** Graphs, bars and the border. */
  accent: string
  /** In pixels: corner rounding, border, space around and between the tiles, and the size of a number. */
  radius: number
  border: number
  padding: number
  gap: number
  size: number
  bold: boolean
  labels: boolean
  shadow: boolean
  /** Yellow and red for a low frame rate or a hot graphics card. */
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
  columns: number
  tiles: Tile[]
  look: OverlayLook
}

export const MAX_COLUMNS = 8
export const MAX_ROWS = 16

export const RANGES = {
  opacity: [0, 100],
  alpha: [20, 100],
  radius: [0, 32],
  border: [0, 4],
  padding: [0, 32],
  gap: [0, 24],
  size: [10, 48]
} as const satisfies Partial<Record<keyof OverlayLook, readonly [number, number]>>
export const MARGIN = [0, 300] as const

const tile = (metric: Metric, column: number, row: number, width = 1, display: TileDisplay = 'number'): Tile => ({ metric, column, row, width, display })

export const DEFAULT_LOOK: OverlayLook = {
  shape: 'panel', background: '#0b0d10', opacity: 70, alpha: 100, text: '#ffffff', label: '#a9b4bf', accent: '#7fd1ae',
  radius: 10, border: 0, padding: 10, gap: 10, size: 18, bold: true, labels: true, shadow: false, warn: true
}

export const LAYOUTS: Record<string, Pick<OverlayConfig, 'columns' | 'tiles'>> = {
  'FPS only': { columns: 1, tiles: [tile('fps', 0, 0)] },
  'One line': { columns: 6, tiles: [tile('fps', 0, 0), tile('low', 1, 0), tile('latency', 2, 0), tile('gpu', 3, 0), tile('gpuTemp', 4, 0), tile('cpu', 5, 0)] },
  Balanced: {
    columns: 3,
    tiles: [tile('fps', 0, 0), tile('low', 1, 0), tile('latency', 2, 0), tile('frameTime', 0, 1, 3, 'graph'), tile('gpu', 0, 2), tile('gpuTemp', 1, 2), tile('cpu', 2, 2)]
  },
  Everything: {
    columns: 4,
    tiles: [
      tile('fps', 0, 0), tile('low', 1, 0), tile('latency', 2, 0), tile('time', 3, 0), tile('frameTime', 0, 1, 4, 'graph'),
      tile('gpu', 0, 2, 2, 'bar'), tile('cpu', 2, 2, 2, 'bar'), tile('gpuMemory', 0, 3, 2, 'bar'), tile('memory', 2, 3, 2, 'bar'),
      tile('gpuTemp', 0, 4), tile('gpuPower', 1, 4), tile('gpuClock', 2, 4), tile('gpuFan', 3, 4), tile('gpuTime', 0, 5), tile('cpuTime', 1, 5), tile('cpuCore', 2, 5)
    ]
  }
}

export const LOOKS: Record<string, Partial<OverlayLook>> = {
  Glass: {},
  Solid: { opacity: 100, background: '#15181c', radius: 4, accent: '#86bdff', border: 1 },
  Pills: { shape: 'tiles', radius: 20, gap: 6, padding: 8, accent: '#c9a2ff' },
  'Text only': { shape: 'bare', padding: 0, shadow: true, label: '#d7dde3' },
  Neon: { background: '#05010d', opacity: 82, accent: '#39ff9c', text: '#39ff9c', label: '#ff5fd2', border: 2, radius: 6 }
}

export const DEFAULT_OVERLAY: OverlayConfig = {
  shortcut: 'Control+Shift+F9',
  enabled: true,
  spot: 'topLeft',
  marginX: 16,
  marginY: 16,
  onlyInGame: true,
  windowed: false,
  ...LAYOUTS.Balanced!,
  look: DEFAULT_LOOK
}

/** What the overlay draws. A metric that cannot be read is missing. */
export interface Sample {
  values: Partial<Record<Metric, number>>
  /** The most that a value can be, for its bar. */
  most: Partial<Record<Metric, number>>
  /** The latency is worked out from the frames, because the game does not report its own. */
  latencyEstimated?: boolean
  /** Frame times since the last sample, in milliseconds. */
  frames: number[]
}

export interface OverlayState {
  /** Switched on. It can still be waiting for a game. */
  on: boolean
  /** The program that is being measured, for example `Hades.exe`. */
  program?: string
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

const overlaps = (a: Tile, b: Tile): boolean => a.row === b.row && a.column < b.column + b.width && b.column < a.column + a.width

/** Closes rows that nothing is in, so that the overlay has no holes across its whole width. */
export function closeRows(tiles: Tile[]): Tile[] {
  const rows = [...new Set(tiles.map(({ row }) => row))].sort((a, b) => a - b)
  return tiles.map((one) => ({ ...one, row: rows.indexOf(one.row) }))
}

/** Puts `placed` where it says and moves what is in the way down. */
export function placeTile(tiles: Tile[], placed: Tile, columns: number): Tile[] {
  const width = Math.min(placed.width, columns)
  const first: Tile = { ...placed, width, column: Math.max(0, Math.min(placed.column, columns - width)), row: Math.max(0, placed.row) }
  const done = [first]
  const others = tiles.filter(({ metric }) => metric !== placed.metric).sort((a, b) => a.row - b.row || a.column - b.column)
  for (const other of others) {
    const next = { ...other }
    while (done.some((one) => overlaps(one, next))) next.row++
    done.push(next)
  }
  // The order of the list stays, so that the page keeps its elements.
  const at = new Map(closeRows(done).map((one) => [one.metric, one]))
  return [...tiles.map(({ metric }) => at.get(metric)!), ...(tiles.some(({ metric }) => metric === placed.metric) ? [] : [at.get(placed.metric)!])]
}

/** Adds a metric in the first free place. */
export function addTile(tiles: Tile[], metric: Metric, columns: number): Tile[] {
  if (tiles.some((one) => one.metric === metric)) return tiles
  for (let row = 0; ; row++) {
    for (let column = 0; column < columns; column++) {
      const next = tile(metric, column, row)
      if (!tiles.some((one) => overlaps(one, next))) return [...tiles, next]
    }
  }
}

/** Keeps every tile inside a grid with another number of columns. */
export function fitColumns(tiles: Tile[], columns: number): Tile[] {
  return [...tiles].sort((a, b) => a.row - b.row || a.column - b.column).reduce<Tile[]>((done, one) => {
    const width = Math.min(one.width, columns)
    const next = { ...one, width, column: Math.min(one.column, columns - width) }
    while (done.some((other) => overlaps(other, next))) next.row++
    return [...done, next]
  }, [])
}

/** Returns a clean copy, or undefined when anything in it is not valid. */
export function parseOverlay(value: unknown): OverlayConfig | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { shortcut, enabled, spot, marginX, marginY, onlyInGame, windowed, columns, tiles, look } = value as Record<string, unknown>
  if (!isShortcut(shortcut) || typeof enabled !== 'boolean' || !isIn(SPOTS, spot) || !isWhole(marginX, ...MARGIN) || !isWhole(marginY, ...MARGIN)) return undefined
  if (typeof onlyInGame !== 'boolean' || typeof windowed !== 'boolean' || !isWhole(columns, 1, MAX_COLUMNS) || !Array.isArray(tiles)) return undefined
  const parsed: Tile[] = []
  for (const one of tiles as unknown[]) {
    if (typeof one !== 'object' || one === null) return undefined
    const { metric, column, row, width, display, colour } = one as Record<string, unknown>
    if (!isIn(METRIC_IDS, metric) || !isWhole(width, 1, columns) || !isWhole(column, 0, columns - width) || !isWhole(row, 0, MAX_ROWS - 1) || !isIn(DISPLAYS, display)) return undefined
    if (colour !== undefined && !isColour(colour)) return undefined
    const next: Tile = { metric, column, row, width, display, ...(colour !== undefined && { colour }) }
    if (parsed.some((other) => other.metric === metric || overlaps(other, next))) return undefined
    parsed.push(next)
  }
  const parsedLook = parseLook(look)
  return parsedLook && { shortcut, enabled, spot, marginX, marginY, onlyInGame, windowed, columns, tiles: parsed, look: parsedLook }
}

function parseLook(value: unknown): OverlayLook | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const given = value as Record<string, unknown>
  const look = {} as Record<string, unknown>
  for (const [key, standard] of Object.entries(DEFAULT_LOOK)) {
    const one = given[key]
    const range = (RANGES as Partial<Record<string, readonly [number, number]>>)[key]
    const good = key === 'shape' ? isIn(SHAPES, one) : range ? isWhole(one, ...range) : typeof standard === 'boolean' ? typeof one === 'boolean' : isColour(one)
    if (!good) return undefined
    look[key] = one
  }
  return look as unknown as OverlayLook
}

/** `most`: what a full bar means. */
export function formatValue(metric: Metric, value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '–'
  if (metric === 'time') return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (metric === 'memory' || metric === 'gpuMemory' || metric === 'frameTime' || metric === 'gpuTime' || metric === 'cpuTime') return value.toFixed(1)
  return String(Math.round(value))
}

/** `bad` and `poor` colour a value. The rest have no limit that suits every PC. */
export function rate(metric: Metric, value: number | undefined): 'bad' | 'poor' | undefined {
  if (value === undefined) return undefined
  if (metric === 'fps' || metric === 'low') return value < 30 ? 'bad' : value < 50 ? 'poor' : undefined
  if (metric === 'gpuTemp') return value >= 88 ? 'bad' : value >= 80 ? 'poor' : undefined
  if (metric === 'latency') return value >= 100 ? 'bad' : value >= 60 ? 'poor' : undefined
  return undefined
}
