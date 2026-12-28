import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import {
  COLOURS, CONTENTS, DECIMALS, decimalsOf, DEFAULT_LOOK, DEFAULT_OVERLAY, EXAMPLE, GROUPS, isClock, isShortcut, LOOKS, MARGIN, METRICS, paintTitles, periodOf, periodsOf, RANGES, REFRESH, setMetric, showOnly, SPOTS, toggleMetric,
  type AllMetricOptions, type Group, type GroupId, type Metric, type OverlayConfig, type OverlayLayout, type OverlayLook, type Spot
} from '../../../shared/overlay'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { followDrag } from '../drag'
import { useOrder } from '../order'
import { record, redo, undo, type History } from '../history'
import { showShortcut, shortcutFrom } from '../shortcut'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import { Layouts } from './Layouts'
import { OverlaySources, SourceWarning } from './OverlaySources'
import { OverlayView } from './OverlayView'
import { Panel, type Anchor } from './Popup'

const SAVE_AFTER_MS = 250
const SPOT_NAMES: Record<Spot, string> = { topLeft: 'Top left', top: 'Top', topRight: 'Top right', left: 'Left', right: 'Right', bottomLeft: 'Bottom left', bottom: 'Bottom', bottomRight: 'Bottom right' }
const REFRESH_NAMES: Record<string, string> = { 100: '10 per second', 250: '4 per second', 500: '2 per second', 1000: '1 per second', 2000: 'Every 2 seconds' }
const NO_LAYOUTS: OverlayLayout[] = []
const SEPARATOR_NAMES = { line: 'Line', dot: 'Dot', none: 'None' }

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  run: Run
}

export function OverlayEditor({ api, snapshot, run }: Props) {
  const [history, setHistory] = useState<History<OverlayConfig>>({ past: [], now: snapshot.settings.overlay ?? DEFAULT_OVERLAY, future: [] })
  const config = history.now
  const state = snapshot.overlay
  const unsaved = useRef<OverlayConfig>(undefined)
  const saves = useRef(0)
  const save = () => {
    const overlay = unsaved.current
    unsaved.current = undefined
    // Its own key each time, because a second request with the same key is dropped while the first is on its way.
    if (overlay) void run(`overlay:${saves.current++}`, () => api.updateSettings({ overlay }))
  }
  const latestSave = useRef(save)
  latestSave.current = save
  // Dragging a slider changes it many times a second.
  useEffect(() => {
    const timer = setTimeout(() => latestSave.current(), SAVE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [config])
  useEffect(() => () => {
    latestSave.current()
    void api.previewOverlay(false)
  }, [api])

  const change = (patch: Partial<OverlayConfig>) => {
    const next = record(history, { ...config, ...patch }, gesture.current)
    unsaved.current = next.now
    setHistory(next)
  }
  const step = (next: History<OverlayConfig> | undefined) => {
    if (!next) return
    unsaved.current = next.now
    setHistory(next)
  }
  /** Counts presses and clicks, so that a whole drag is one step. */
  const gesture = useRef(0)
  const onKeyDown = (event: globalThis.KeyboardEvent) => {
    // Escape only calls off a drag, and a held key goes on with its step.
    if (!event.repeat && event.key !== 'Escape') gesture.current++
    if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector('dialog[open]')) return
    // The box that waits for a new shortcut takes any keys.
    if (event.target instanceof Element && event.target.matches('[data-listening]')) return
    const key = event.key.toLowerCase()
    if (key !== 'z' && key !== 'y') return
    // Here, these keys never undo something in the library.
    event.preventDefault()
    event.stopPropagation()
    step(key === 'y' || event.shiftKey ? redo(history) : undo(history))
  }
  const latestKeyDown = useRef(onKeyDown)
  latestKeyDown.current = onKeyDown
  useEffect(() => {
    const listening = new AbortController()
    const options = { capture: true, signal: listening.signal }
    const count = () => { gesture.current++ }
    window.addEventListener('pointerdown', count, options)
    window.addEventListener('click', count, options)
    window.addEventListener('keydown', (event) => latestKeyDown.current(event), options)
    return () => listening.abort()
  }, [])
  const changeLook = (patch: Partial<OverlayLook>) => change({ look: { ...config.look, ...patch } })
  const { look, groups } = config

  const slider = (label: string, key: keyof typeof RANGES, unit = 'px') => (
    <Slider label={label} value={look[key]} range={RANGES[key]} unit={unit} onChange={(value) => changeLook({ [key]: value })} />
  )
  const check = (label: string, on: boolean, onChange: (on: boolean) => void) => (
    <label className="check"><input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} /><span>{label}</span></label>
  )

  return (
    <main className="settings">
      <div className="settings-inner overlay-editor">
        <div className="card-head">
          <div>
            <h1>Performance overlay</h1>
            <p className="muted">One thin line above the game, with frame rate, latency and how busy your PC is.</p>
          </div>
          <div className="ov-switches">
            <button type="button" className="button" aria-pressed={state?.preview ?? false} onClick={() => run('previewOverlay', () => api.previewOverlay(!state?.preview))}><Icon name="screen" />{state?.preview ? 'Stop preview' : 'Preview on screen'}</button>
            <button type="button" className={`button ${state?.on ? '' : 'primary'}`} aria-pressed={state?.on ?? false} onClick={() => run('showOverlay', () => api.showOverlay(!state?.on))}>{state?.on ? 'Turn off' : 'Turn on'}</button>
          </div>
        </div>
        {state?.problem && <p className="card-error" role="alert">{state.problem}</p>}
        <p className="card-text" aria-live="polite">
          {state?.preview ? 'Preview. These example numbers are on your screen now, and your changes show there at once.' : !state?.on ? 'Off. Nothing is measured now.' : state.program ? `On, and measuring ${state.program.startsWith('<') ? 'the game in front' : state.program}.` : config.onlyInGame ? 'On. It appears as soon as a game is in front.' : 'On. No game is in front.'}
        </p>
        <SourceWarning api={api} state={state} config={config} />

        <div className="ov-stage ov-bench" aria-label="Preview">
          <div className="ov-bench-line"><OverlayView config={config} sample={EXAMPLE} /></div>
          <div className="ov-history">
            <button type="button" className="icon-button" aria-label="Undo" title="Undo (Ctrl + Z)" disabled={history.past.length === 0} onClick={() => step(undo(history))}><Icon name="undo" /></button>
            <button type="button" className="icon-button" aria-label="Redo" title="Redo (Ctrl + Y)" disabled={history.future.length === 0} onClick={() => step(redo(history))}><Icon name="redo" /></button>
          </div>
        </div>

        <Layouts api={api} layouts={snapshot.settings.overlayLayouts ?? NO_LAYOUTS} history={history} run={run} onApply={change} />

        <section className="card" aria-labelledby="ov-content">
          <div className="card-head">
            <h2 id="ov-content">Groups</h2>
            <Choices label="Show" options={Object.keys(CONTENTS)} onPick={(name) => change({ groups: showOnly(groups, CONTENTS[name]!) })} />
          </div>
          <p className="card-text">Choose what each group shows, and its colour. Drag a group by its handle to change the order. Right-click a number, for example 1% low, for its decimals, refresh rate and more. A dot marks the ones that you changed.</p>
          <Groups groups={groups} title={look.title} text={look.text} metrics={config.metrics} refresh={config.refresh} onChange={(next) => change({ groups: next })} onMetrics={(metrics) => change({ metrics })} />
          <div className="ov-between">
            <span>Refresh rate</span>
            <Segments options={REFRESH_NAMES} order={REFRESH.map(String)} value={String(config.refresh)} onChange={(refresh) => change({ refresh: Number(refresh) })} />
          </div>
          <p className="card-text ov-note">Use of the graphics card and the processor is read twice a second at most, and the processor’s temperature once.</p>
        </section>

        <OverlaySources api={api} state={state} run={run} config={config} />

        <section className="card" aria-labelledby="ov-look">
          <div className="card-head">
            <h2 id="ov-look">Look</h2>
            <Choices label="Start from" options={Object.keys(LOOKS)} onPick={(name) => change({ look: { ...DEFAULT_LOOK, size: look.size, text: look.text, title: look.title, colourAll: look.colourAll, ...LOOKS[name] } })} />
          </div>
          <Choices label="Colours" options={Object.keys(COLOURS)} onPick={(name) => { const { titles, look: colours } = COLOURS[name]!; change({ groups: paintTitles(groups, !titles), look: { ...look, ...colours, ...(titles && { title: titles }) } }) }} />
          <div className="ov-fields">
            <Colour label="All titles" value={look.title} onChange={(title) => change({ groups: paintTitles(groups, false), look: { ...look, title } })} />
            <Colour label="All numbers" value={look.text} onChange={(text) => changeLook({ text, colourAll: false })} />
            <Colour label="Background" value={look.background} onChange={(background) => changeLook({ background })} />
          </div>
          <div className="ov-fields">
            {slider('Background alpha', 'opacity', '%')}
            {slider('Text alpha', 'textOpacity', '%')}
            {slider('Text size', 'size')}
            {slider('Round corners', 'radius')}
          </div>
          <div className="ov-fields">
            {check('Numbers like titles', look.colourAll, (colourAll) => changeLook({ colourAll }))}
            {check('Bold numbers', look.bold, (bold) => changeLook({ bold }))}
            {check('Text shadow', look.shadow, (shadow) => changeLook({ shadow }))}
            {check('Yellow and red warnings', look.warn, (warn) => changeLook({ warn }))}
          </div>
          <div className="ov-between">
            <span>Between groups</span>
            <Segments options={SEPARATOR_NAMES} value={look.separator} onChange={(separator) => changeLook({ separator })} />
            {check('Each group on its own line', config.stacked, (stacked) => change({ stacked }))}
          </div>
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

        <section className="card" aria-labelledby="ov-behaviour">
          <h2 id="ov-behaviour">Shortcut and behaviour</h2>
          <Shortcut value={config.shortcut} onChange={(shortcut) => change({ shortcut })} />
          {check('Turn on and off with this shortcut', config.enabled, (enabled) => change({ enabled }))}
          {check('Show it only while a game is open', config.onlyInGame, (onlyInGame) => change({ onlyInGame }))}
          {check('Also measure games in a window', config.windowed, (windowed) => change({ windowed }))}
          <p className="card-text">Nothing is loaded into the game. That also means that it cannot show above a game in exclusive full screen, so choose borderless there.</p>
          <button type="button" className="button ov-reset" onClick={() => { change(DEFAULT_OVERLAY) }}>Reset everything</button>
        </section>
      </div>
    </main>
  )
}

/** The rows are in the order of the line. */
function Groups({ groups, title, text, metrics, refresh, onChange, onMetrics }: { groups: Group[]; title: string; text: string; metrics: AllMetricOptions; refresh: number; onChange: (groups: Group[]) => void; onMetrics: (metrics: AllMetricOptions) => void }) {
  const [open, setOpen] = useState<{ metric: Metric; label: string; anchor: Anchor }>()
  const opener = useRef<HTMLElement>(null)
  const openOptions = (event: MouseEvent<HTMLElement>, id: GroupId, metric: Metric) => {
    event.preventDefault()
    opener.current = event.currentTarget
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    // The menu key reports no pointer position.
    const [x, y] = event.button === 2 ? [event.clientX, event.clientY] : [left, bottom]
    setOpen({ metric, label: GROUPS[id].metrics.length === 1 ? GROUPS[id].name : `${GROUPS[id].name}: ${METRICS[metric].name.toLowerCase()}`, anchor: { left: x, right: x, top: y, bottom: y } })
  }
  const { list, dragged, handle } = useOrder(groups, onChange)
  return (
    <>
    <ul ref={list} className="ov-groups">
      {groups.map(({ id, show, colour }, at) => (
        <li key={id} className={id === dragged ? 'dragged' : ''} data-off={show.length === 0 || undefined}>
          <button type="button" className="ov-grip" aria-label={`Move ${GROUPS[id].name}, place ${at + 1} of ${groups.length}. Use the up and down arrows.`} title="Drag to change the order" {...handle(id, at)}><Icon name="list" /></button>
          <Colour label={GROUPS[id].name} value={colour ?? title} onChange={(value) => onChange(groups.map((group) => (group.id === id ? { ...group, colour: value } : group)))} />
          <div className="ov-metrics" role="group" aria-label={GROUPS[id].name}>
            {GROUPS[id].metrics.map((metric) => (
              <button key={metric} type="button" className="chip" aria-pressed={(show as string[]).includes(metric)} title="Right-click for more" onClick={() => onChange(toggleMetric(groups, id, metric))} onContextMenu={(event) => openOptions(event, id, metric)}><span>{GROUPS[id].metrics.length === 1 ? 'Show' : METRICS[metric].name}</span>{metrics[metric] && <span className="ov-changed"><span className="sr-only">, with its own options</span></span>}</button>
            ))}
          </div>
        </li>
      ))}
    </ul>
    {open && (
      <Panel key={open.metric} label={open.label} wide={false} anchor={open.anchor} opener={opener} onClose={(refocus) => { setOpen(undefined); if (refocus) opener.current?.focus() }}>
        <MetricPanel metric={open.metric} label={open.label} text={text} metrics={metrics} refresh={refresh} onChange={onMetrics} />
      </Panel>
    )}
    </>
  )
}

const seconds = (value: number) => (value < 1 ? `${value * 1000} ms` : `${value} s`)

/** What a right-click on a number opens. */
function MetricPanel({ metric, label, text, metrics, refresh, onChange }: { metric: Metric; label: string; text: string; metrics: AllMetricOptions; refresh: number; onChange: (metrics: AllMetricOptions) => void }) {
  const own = metrics[metric]
  const set = (patch: Parameters<typeof setMetric>[2]) => onChange(setMetric(metrics, metric, patch))
  const periods = periodsOf(metric)
  return (
    <div className="ov-options">
      <strong>{label}</strong>
      {metric === 'real' && <p className="muted">The frames that the game itself makes. Shows only while frame generation is on. With DLSS, RivaTuner must be open.</p>}
      {metric === 'session' && <p className="muted">How long the game has been open, whoever started it.</p>}
      {!isClock(metric) && (
        <div><span>Decimals</span><Segments options={Object.fromEntries(DECIMALS.map((one) => [one, String(one)]))} value={String(decimalsOf(metric, metrics))} onChange={(one) => set({ decimals: Number(one) })} /></div>
      )}
      {periods.length > 0 && (
        <div>
          <span>{metric === 'low' ? 'Slowest frames of the last' : 'Average of the last'}</span>
          <Segments options={Object.fromEntries(periods.map((one) => [one, seconds(one)]))} order={periods.map(String)} value={String(periodOf(metric, metrics) / 1000)} onChange={(one) => set({ seconds: Number(one) })} />
        </div>
      )}
      {!isClock(metric) && (
        <label className="field">Refresh rate<select value={own?.refresh ?? ''} onChange={(event) => set({ refresh: event.target.value ? Number(event.target.value) : undefined })}>
          <option value="">Same as overlay ({REFRESH_NAMES[refresh]!.toLowerCase()})</option>
          {REFRESH.map((one) => <option key={one} value={one}>{REFRESH_NAMES[one]}</option>)}
        </select></label>
      )}
      <div className="ov-options-row">
        <Colour label={own?.colour ? 'Its own colour' : 'Colour'} value={own?.colour ?? text} onChange={(colour) => set({ colour })} />
        {METRICS[metric].unit && <label className="check"><input type="checkbox" checked={own?.unit !== false} onChange={(event) => set({ unit: event.target.checked ? undefined : false })} /><span>Show {METRICS[metric].unit}</span></label>}
      </div>
      <button type="button" className="button" disabled={!own} onClick={() => set({ decimals: undefined, seconds: undefined, refresh: undefined, unit: undefined, colour: undefined })}>Back to default</button>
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
        <OverlayView config={config} sample={EXAMPLE} />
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
      <button type="button" className="button" data-listening={listening || undefined} aria-label={`Shortcut: ${showShortcut(value)}. Select to change it.`} onClick={() => { setError(''); setListening(true) }} onBlur={() => setListening(false)} onKeyDown={onKeyDown}>{listening ? 'Press the new keys' : showShortcut(value)}</button>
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

/** Keys that look like whole numbers would come in their own order, so those need `order`. */
function Segments<T extends string>({ options, order = Object.keys(options) as T[], value, onChange }: { options: Record<T, string>; order?: T[]; value: T; onChange: (value: T) => void }) {
  return (
    <div className="segmented words ov-segments">
      {order.map((one) => <button key={one} type="button" aria-pressed={one === value} onClick={() => onChange(one)}>{options[one]}</button>)}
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
