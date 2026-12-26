import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as Press, type ReactNode } from 'react'
import {
  addTile, closeRows, DEFAULT_LOOK, DEFAULT_OVERLAY, fitColumns, isShortcut, LAYOUTS, LOOKS, MARGIN, MAX_COLUMNS, MAX_ROWS, METRIC_IDS, METRICS, placeTile, RANGES, SPOTS,
  type Metric, type OverlayConfig, type OverlayLook, type Sample, type Spot, type Tile
} from '../../../shared/overlay'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { followDrag } from '../drag'
import { showShortcut, shortcutFrom } from '../shortcut'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import { addSample, NO_HISTORY, overlayClass, overlayStyle, OverlayView, TileView } from './OverlayView'

const SAVE_AFTER_MS = 250
const GROUPS = ['Game', 'Graphics card', 'PC'] as const
const SPOT_NAMES: Record<Spot, string> = { topLeft: 'Top left', top: 'Top', topRight: 'Top right', left: 'Left', right: 'Right', bottomLeft: 'Bottom left', bottom: 'Bottom', bottomRight: 'Bottom right' }
const DISPLAY_NAMES = { number: 'Number', graph: 'Graph', bar: 'Bar' }
const SHAPE_NAMES = { panel: 'One panel', tiles: 'Separate boxes', bare: 'Text only' }

/** Made-up numbers, so that the editor shows how it looks without a game. */
const EXAMPLE: Sample = {
  values: { fps: 118, low: 87, frameTime: 8.5, latency: 24, gpuTime: 7.4, cpuTime: 5.1, gpu: 92, gpuTemp: 66, gpuPower: 412, gpuClock: 2685, gpuMemory: 10.2, gpuFan: 54, cpu: 38, cpuCore: 71, memory: 28.6, time: new Date(2026, 0, 1, 21, 45).getTime() },
  most: { gpuMemory: 32, memory: 64 },
  frames: []
}
const wave = (i: number) => Math.sin(i / 3) + Math.sin(i / 7.3) + (i % 23 === 0 ? 3 : 0)
const EXAMPLE_HISTORY = Array.from({ length: 60 }, (_, i) => ({
  ...EXAMPLE,
  values: Object.fromEntries(Object.entries(EXAMPLE.values).map(([metric, value]) => [metric, value * (1 + wave(i) / 30)])),
  frames: [8.5 + wave(i) / 1.6]
})).reduce(addSample, NO_HISTORY)

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  run: Run
}

export function OverlayEditor({ api, snapshot, run }: Props) {
  const [config, setConfig] = useState(snapshot.settings.overlay ?? DEFAULT_OVERLAY)
  const [picked, setPicked] = useState<Metric>()
  const state = snapshot.overlay
  const unsaved = useRef<OverlayConfig>(undefined)
  const save = () => {
    const overlay = unsaved.current
    unsaved.current = undefined
    if (overlay) void run('overlay', () => api.updateSettings({ overlay }))
  }
  const latestSave = useRef(save)
  latestSave.current = save
  // Dragging a slider changes it many times a second.
  useEffect(() => {
    const timer = setTimeout(() => latestSave.current(), SAVE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [config])
  useEffect(() => () => latestSave.current(), [])

  const change = (patch: Partial<OverlayConfig>) => {
    const next = { ...config, ...patch }
    unsaved.current = next
    setConfig(next)
  }
  const changeLook = (patch: Partial<OverlayLook>) => change({ look: { ...config.look, ...patch } })
  const changeTile = (tile: Tile, patch: Partial<Tile>) => change({ tiles: placeTile(config.tiles, { ...tile, ...patch }, config.columns) })
  const remove = (metric: Metric) => change({ tiles: closeRows(config.tiles.filter((one) => one.metric !== metric)) })
  const tile = config.tiles.find(({ metric }) => metric === picked)
  const { look } = config

  const slider = (label: string, key: keyof typeof RANGES, unit = 'px') => (
    <Slider label={label} value={look[key]} range={RANGES[key]} unit={unit} onChange={(value) => changeLook({ [key]: value })} />
  )
  const colour = (label: string, key: 'background' | 'text' | 'label' | 'accent') => <Colour label={label} value={look[key]} onChange={(value) => changeLook({ [key]: value })} />
  const check = (label: string, on: boolean, onChange: (on: boolean) => void) => (
    <label className="check"><input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} /><span>{label}</span></label>
  )

  return (
    <main className="settings">
      <div className="settings-inner overlay-editor">
        <div className="card-head">
          <div>
            <h1>Performance overlay</h1>
            <p className="muted">Shows frame rate, latency and how busy your PC is, above the game.</p>
          </div>
          <button type="button" className={`button ${state?.on ? '' : 'primary'}`} aria-pressed={state?.on ?? false} onClick={() => run('showOverlay', () => api.showOverlay(!state?.on))}>{state?.on ? 'Turn off' : 'Turn on'}</button>
        </div>
        {state?.problem && <p className="card-error" role="alert">{state.problem}</p>}
        <p className="card-text" aria-live="polite">
          {!state?.on ? 'Off. Nothing is measured now.' : state.program ? `On, and measuring ${state.program.startsWith('<') ? 'the game in front' : state.program}.` : config.onlyInGame ? 'On. It appears as soon as a game is in front.' : 'On. No game is in front.'}
        </p>

        <section className="card" aria-labelledby="ov-layout">
          <div className="card-head">
            <h2 id="ov-layout">Layout</h2>
            <Choices label="Start from" options={Object.keys(LAYOUTS)} onPick={(name) => { setPicked(undefined); change(LAYOUTS[name]!) }} />
          </div>
          <p className="card-text">Drag a box to move it. Drag its right edge to make it wider. The arrow keys move the chosen box too.</p>
          <Grid config={config} picked={picked} onPick={setPicked} onPlace={changeTile} onRemove={remove} onUndo={(tiles) => change({ tiles })} />
          <Slider label="Columns" value={config.columns} range={[1, MAX_COLUMNS]} unit="" onChange={(columns) => change({ columns, tiles: closeRows(fitColumns(config.tiles, columns)) })} />
          {tile && (
            <div className="ov-options" role="group" aria-label={METRICS[tile.metric].name}>
              <strong>{METRICS[tile.metric].name}</strong>
              <Segments options={DISPLAY_NAMES} value={tile.display} onChange={(display) => changeTile(tile, { display })} />
              <Colour label="Colour" value={tile.colour ?? look.text} onChange={(value) => changeTile(tile, { colour: value })} />
              {tile.colour && <button type="button" className="link" onClick={() => { const { colour: _, ...plain } = tile; change({ tiles: config.tiles.map((one) => (one.metric === tile.metric ? plain : one)) }) }}>Use the overlay’s colour</button>}
              <button type="button" className="button" onClick={() => remove(tile.metric)}>Remove</button>
            </div>
          )}
          {GROUPS.map((group) => {
            const rest = METRIC_IDS.filter((metric) => METRICS[metric].group === group && !config.tiles.some((one) => one.metric === metric))
            return rest.length > 0 && (
              <div key={group} className="chip-choice">
                <span className="chip-heading muted">{group}</span>
                {rest.map((metric) => (
                  <button key={metric} type="button" className="chip" disabled={config.tiles.some(({ row }) => row >= MAX_ROWS - 1)} onClick={() => { setPicked(metric); change({ tiles: addTile(config.tiles, metric, config.columns) }) }}><Icon name="plus" /><span>{METRICS[metric].name}</span></button>
                ))}
              </div>
            )
          })}
          <p className="card-text">Latency is NVIDIA’s own number in games that report it, such as most games with Reflex. In other games it is an estimate from the frames, marked with ≈, and leaves out the mouse and the screen.</p>
        </section>

        <section className="card" aria-labelledby="ov-place">
          <h2 id="ov-place">Place on the screen</h2>
          <Stage config={config} onSpot={(spot) => change({ spot })} />
          <div className="ov-fields">
            <label className="field">Spot<select value={config.spot} onChange={(event) => change({ spot: event.target.value as Spot })}>{SPOTS.map((spot) => <option key={spot} value={spot}>{SPOT_NAMES[spot]}</option>)}</select></label>
            <Slider label="From the side" value={config.marginX} range={MARGIN} unit="px" onChange={(marginX) => change({ marginX })} />
            <Slider label="From the top or bottom" value={config.marginY} range={MARGIN} unit="px" onChange={(marginY) => change({ marginY })} />
          </div>
        </section>

        <section className="card" aria-labelledby="ov-look">
          <div className="card-head">
            <h2 id="ov-look">Look</h2>
            <Choices label="Start from" options={Object.keys(LOOKS)} onPick={(name) => change({ look: { ...DEFAULT_LOOK, size: look.size, ...LOOKS[name] } })} />
          </div>
          <Segments options={SHAPE_NAMES} value={look.shape} onChange={(shape) => changeLook({ shape })} />
          <div className="ov-fields">
            {look.shape !== 'bare' && colour('Background', 'background')}
            {colour('Numbers', 'text')}
            {colour('Labels', 'label')}
            {colour('Graphs, bars and border', 'accent')}
          </div>
          <div className="ov-fields">
            {look.shape !== 'bare' && slider('Background strength', 'opacity', '%')}
            {slider('Whole overlay', 'alpha', '%')}
            {slider('Text size', 'size')}
            {slider('Space between', 'gap')}
            {look.shape !== 'bare' && slider('Space inside', 'padding')}
            {look.shape !== 'bare' && slider('Round corners', 'radius')}
            {look.shape !== 'bare' && slider('Border', 'border')}
          </div>
          <div className="ov-fields">
            {check('Show labels', look.labels, (labels) => changeLook({ labels }))}
            {check('Bold numbers', look.bold, (bold) => changeLook({ bold }))}
            {check('Text shadow', look.shadow, (shadow) => changeLook({ shadow }))}
            {check('Yellow and red warnings', look.warn, (warn) => changeLook({ warn }))}
          </div>
        </section>

        <section className="card" aria-labelledby="ov-behaviour">
          <h2 id="ov-behaviour">Shortcut and behaviour</h2>
          <Shortcut value={config.shortcut} onChange={(shortcut) => change({ shortcut })} />
          {check('Turn on and off with this shortcut', config.enabled, (enabled) => change({ enabled }))}
          {check('Show it only while a game is open', config.onlyInGame, (onlyInGame) => change({ onlyInGame }))}
          {check('Also measure games in a window', config.windowed, (windowed) => change({ windowed }))}
          <p className="card-text">Nothing is loaded into the game. That also means that it cannot show above a game in exclusive full screen, so choose borderless there.</p>
          <button type="button" className="button ov-reset" onClick={() => { setPicked(undefined); change(DEFAULT_OVERLAY) }}>Reset everything</button>
        </section>
      </div>
    </main>
  )
}

interface GridProps {
  config: OverlayConfig
  picked: Metric | undefined
  onPick: (metric: Metric | undefined) => void
  onPlace: (tile: Tile, patch: Partial<Tile>) => void
  onRemove: (metric: Metric) => void
  /** Puts the grid back as it was before a drag. */
  onUndo: (tiles: Tile[]) => void
}

/** The real overlay with the lines of its grid. */
function Grid({ config, picked, onPick, onPlace, onRemove, onUndo }: GridProps) {
  const { columns, tiles, look } = config
  const ref = useRef<HTMLDivElement>(null)
  const [dragged, setDragged] = useState<Metric>()
  // One more row, to drop something below the rest.
  const rows = Math.min(MAX_ROWS, Math.max(0, ...tiles.map(({ row }) => row + 1)) + 1)

  /** Which cell the pointer is over. Rows differ in height, so ask the cells themselves. */
  const cellAt = (x: number, y: number) => {
    const boxes = [...ref.current!.querySelectorAll<HTMLElement>('.ov-cell')].map((cell) => ({ column: Number(cell.dataset.column), row: Number(cell.dataset.row), box: cell.getBoundingClientRect() }))
    const away = (low: number, high: number, at: number) => Math.max(low - at, 0, at - high)
    return boxes.map(({ column, row, box }) => ({ column, row, far: away(box.left, box.right, x) + away(box.top, box.bottom, y) })).sort((a, b) => a.far - b.far)[0]!
  }
  /** The drag goes on while the grid changes under it. */
  const latest = useRef({ config, onPlace, onUndo })
  latest.current = { config, onPlace, onUndo }
  const start = (event: Press<HTMLElement>, tile: Tile, kind: 'move' | 'width') => {
    if (event.button !== 0) return
    event.stopPropagation()
    onPick(tile.metric)
    const grabbed = cellAt(event.clientX, event.clientY).column - tile.column
    const before = tiles
    setDragged(tile.metric)
    followDrag((moved) => move(moved, tile.metric, kind, grabbed), (end) => {
      setDragged(undefined)
      if (!end) latest.current.onUndo(before)
    })
  }
  const move = (event: PointerEvent, metric: Metric, kind: 'move' | 'width', grabbed: number) => {
    const { config: { tiles, columns }, onPlace } = latest.current
    const now = tiles.find((one) => one.metric === metric)
    if (!now) return
    const cell = cellAt(event.clientX, event.clientY)
    if (kind === 'width') {
      const width = Math.max(1, Math.min(columns - now.column, cell.column - now.column + 1))
      if (width !== now.width) onPlace(now, { width })
      return
    }
    const column = Math.max(0, Math.min(columns - now.width, cell.column - grabbed))
    if (column !== now.column || cell.row !== now.row) onPlace(now, { column, row: cell.row })
  }
  const onKeyDown = (event: KeyboardEvent, tile: Tile) => {
    const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key]
    if (event.key === 'Delete') onRemove(tile.metric)
    else if (by && event.shiftKey) onPlace(tile, { width: Math.max(1, Math.min(columns - tile.column, tile.width + by[0])) })
    // Alone in its row, one step down only swaps an empty row, which then closes.
    else if (event.key === 'ArrowDown' && !tiles.some(({ metric, row }) => row === tile.row && metric !== tile.metric)) onPlace(tile, { row: tile.row + 2 })
    else if (by) onPlace(tile, { column: Math.max(0, tile.column + by[0]), row: Math.max(0, Math.min(rows - 1, tile.row + by[1])) })
    else return
    event.preventDefault()
  }
  return (
    <div className="ov-stage ov-bench" onPointerDown={() => onPick(undefined)}>
      <div ref={ref} className={overlayClass(config)} style={overlayStyle(config)}>
        {Array.from({ length: rows * columns }, (_, i) => {
          const column = i % columns
          const row = Math.floor(i / columns)
          return <span key={`${column} ${row}`} className="ov-cell" data-column={column} data-row={row} style={{ gridColumn: column + 1, gridRow: row + 1, minHeight: look.size }} />
        })}
        {tiles.map((tile) => (
          <TileView
            key={tile.metric} tile={tile} config={config} sample={EXAMPLE} history={EXAMPLE_HISTORY}
            className={`ov-edit ${tile.metric === picked ? 'picked' : ''} ${tile.metric === dragged ? 'dragged' : ''}`}
            role="button" tabIndex={0} aria-pressed={tile.metric === picked} aria-label={`${METRICS[tile.metric].name}, column ${tile.column + 1}, row ${tile.row + 1}`}
            onFocus={() => onPick(tile.metric)} onKeyDown={(event) => onKeyDown(event, tile)} onPointerDown={(event) => start(event, tile, 'move')}
          >
            <span className="ov-handle" title="Drag to change the width" onPointerDown={(event) => start(event, tile, 'width')} />
          </TileView>
        ))}
      </div>
    </div>
  )
}

/** A small screen of 1920 by 1080, to drag the whole overlay on. */
const SCREEN = { width: 1920, height: 1080 }

function Stage({ config, onSpot }: { config: OverlayConfig; onSpot: (spot: Spot) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.3)
  const [offset, setOffset] = useState<{ x: number; y: number }>()
  useEffect(() => {
    const watcher = new ResizeObserver(([entry]) => setScale(entry!.contentRect.width / SCREEN.width))
    watcher.observe(ref.current!)
    return () => watcher.disconnect()
  }, [])
  const { spot, marginX, marginY } = config
  const side = /left/i.test(spot) ? 0 : /right/i.test(spot) ? 1 : 0.5
  const edge = /^top/.test(spot) ? 0 : /^bottom/.test(spot) ? 1 : 0.5
  const drop = (event: PointerEvent) => {
    const box = ref.current!.getBoundingClientRect()
    const third = (at: number, room: number) => Math.max(0, Math.min(2, Math.floor((3 * at) / room)))
    const names: (Spot | undefined)[][] = [['topLeft', 'top', 'topRight'], ['left', undefined, 'right'], ['bottomLeft', 'bottom', 'bottomRight']]
    const next = names[third(event.clientY - box.top, box.height)]![third(event.clientX - box.left, box.width)]
    if (next) onSpot(next)
  }
  return (
    <div ref={ref} className="ov-stage ov-screen" data-dragging-overlay={offset ? true : undefined}>
      {offset && SPOTS.map((one) => <span key={one} className={`ov-spot ov-spot-${one}`} />)}
      <div
        className="ov-moving" title="Drag to another corner or side"
        style={{
          left: `${side * 100}%`, top: `${edge * 100}%`,
          transform: `translate(${(offset?.x ?? 0) + (side === 0.5 ? 0 : (side ? -1 : 1) * marginX * scale)}px, ${(offset?.y ?? 0) + (edge === 0.5 ? 0 : (edge ? -1 : 1) * marginY * scale)}px) scale(${scale}) translate(${-side * 100}%, ${-edge * 100}%)`
        }}
        onPointerDown={({ button, clientX, clientY }) => {
          if (button !== 0) return
          followDrag((moved) => setOffset({ x: moved.clientX - clientX, y: moved.clientY - clientY }), (end) => {
            setOffset(undefined)
            if (end && Math.hypot(end.clientX - clientX, end.clientY - clientY) > 4) drop(end)
          })
        }}
      >
        <OverlayView config={config} sample={EXAMPLE} history={EXAMPLE_HISTORY} />
      </div>
    </div>
  )
}

function Shortcut({ value, onChange }: { value: string; onChange: (shortcut: string) => void }) {
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const onKeyDown = (event: KeyboardEvent) => {
    if (!listening) return
    // Tab still leaves the button.
    if (event.key === 'Tab') return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') return setListening(false)
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return
    const next = shortcutFrom(event.nativeEvent)
    if (!next || !isShortcut(next)) return setError('Use Ctrl or Alt with a letter, digit or arrow, or an F key.')
    setError('')
    setListening(false)
    onChange(next)
  }
  return (
    <div className="ov-shortcut">
      <span>Shortcut</span>
      <button type="button" className="button" aria-label={`Shortcut: ${showShortcut(value)}. Select to change it.`} onClick={() => { setError(''); setListening(true) }} onBlur={() => setListening(false)} onKeyDown={onKeyDown}>{listening ? 'Press the new keys' : showShortcut(value)}</button>
      <span className="field-error" role="alert">{error}</span>
    </div>
  )
}

function Slider({ label, value, range: [low, high], unit, onChange }: { label: string; value: number; range: readonly [number, number]; unit: string; onChange: (value: number) => void }) {
  return (
    <label className="ov-slider">
      <span>{label}</span><output>{value}{unit && ` ${unit}`}</output>
      <input type="range" min={low} max={high} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  )
}

function Colour({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="ov-colour"><input type="color" value={value} onChange={(event) => onChange(event.target.value)} /><span>{label}</span></label>
}

function Segments<T extends string>({ options, value, onChange }: { options: Record<T, string>; value: T; onChange: (value: T) => void }) {
  return (
    <div className="segmented words ov-segments">
      {(Object.keys(options) as T[]).map((one) => <button key={one} type="button" aria-pressed={one === value} onClick={() => onChange(one)}>{options[one]}</button>)}
    </div>
  )
}

function Choices({ label, options, onPick }: { label: string; options: string[]; onPick: (name: string) => void }): ReactNode {
  return (
    <div className="chip-choice ov-presets" role="group" aria-label={label}>
      <span className="muted">{label}</span>
      {options.map((name) => <button key={name} type="button" className="chip" onClick={() => onPick(name)}><span>{name}</span></button>)}
    </div>
  )
}
