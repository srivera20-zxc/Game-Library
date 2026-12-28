import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import {
  COLOURS, CONTENTS, DECIMALS, decimalsOf, DEFAULT_LOOK, DEFAULT_OVERLAY, EXAMPLE, GROUPS, isClock, LOOKS, MARGIN, METRICS, paintTitles, periodOf, periodsOf, RANGES, REFRESH, setMetric, showOnly, SPOTS, toggleMetric,
  type AllMetricOptions, type Group, type GroupId, type Metric, type OverlayConfig, type OverlayLayout, type OverlayLook, type Spot
} from '../../../shared/overlay'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { followDrag } from '../drag'
import { useOrder } from '../order'
import { record, redo, undo, type History } from '../history'
import { showShortcut } from '../shortcut'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import { Layouts } from './Layouts'
import { OverlaySources, SourceWarning } from './OverlaySources'
import { OverlayView } from './OverlayView'
import { Panel, type Anchor } from './Popup'
import { Category, More, PageContext, Part, Switch } from './SettingsParts'
import { Shortcut } from './Shortcut'

const SAVE_AFTER_MS = 250
const SPOT_NAMES: Record<Spot, string> = { topLeft: 'Top left', top: 'Top', topRight: 'Top right', left: 'Left', right: 'Right', bottomLeft: 'Bottom left', bottom: 'Bottom', bottomRight: 'Bottom right' }
const REFRESH_NAMES: Record<string, string> = { 100: '10 per second', 250: '4 per second', 500: '2 per second', 1000: '1 per second', 2000: 'Every 2 seconds' }
const NO_LAYOUTS: OverlayLayout[] = []
const SEPARATOR_NAMES = { line: 'Line', dot: 'Dot', none: 'None' }

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  run: Run
  /** The parts that the user opened or closed. */
  folds?: Record<string, boolean>
  onFold?: (id: string, open: boolean) => void
}

export function OverlayEditor({ api, snapshot, run, folds = {}, onFold = () => undefined }: Props) {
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

  const shown = groups.filter(({ show }) => show.length > 0)
  const status = state?.preview ? 'Example numbers are on your screen now. Your changes show there at once.' : !state?.on ? 'Off' : state.program ? `On, measuring ${state.program.startsWith('<') ? 'the game in front' : state.program}` : config.onlyInGame ? 'On. It appears when a game is in front.' : 'On. No game is in front.'
  const showSources = () => {
    onFold('overlay:sources', true)
    requestAnimationFrame(() => {
      const head = document.querySelector<HTMLElement>('[aria-controls="sources-body"]')
      head?.scrollIntoView({ block: 'start' })
      head?.focus({ preventScroll: true })
    })
  }

  return (
    <main className="settings">
      <div className="settings-inner overlay-editor">
        <div className="card-head">
          <div>
            <h1>Performance overlay</h1>
            <p className="muted" aria-live="polite">{status}</p>
          </div>
          <div className="ov-switches">
            <button type="button" className="button" aria-pressed={state?.preview ?? false} onClick={() => run('previewOverlay', () => api.previewOverlay(!state?.preview))}><Icon name="screen" />{state?.preview ? 'Stop preview' : 'Preview on screen'}</button>
            <button type="button" className={`button ${state?.on ? '' : 'primary'}`} aria-pressed={state?.on ?? false} onClick={() => run('showOverlay', () => api.showOverlay(!state?.on))}>{state?.on ? 'Turn off' : 'Turn on'}</button>
          </div>
        </div>
        {state?.problem && <p className="card-error" role="alert">{state.problem}</p>}
        <SourceWarning api={api} state={state} config={config} onShow={showSources} />

        <div className="ov-stage ov-bench" aria-label="Preview">
          <div className="ov-bench-line"><OverlayView config={config} sample={EXAMPLE} /></div>
          <div className="ov-history">
            <button type="button" className="icon-button" aria-label="Undo" title="Undo (Ctrl + Z)" disabled={history.past.length === 0} onClick={() => step(undo(history))}><Icon name="undo" /></button>
            <button type="button" className="icon-button" aria-label="Redo" title="Redo (Ctrl + Y)" disabled={history.future.length === 0} onClick={() => step(redo(history))}><Icon name="redo" /></button>
          </div>
        </div>

        {/* The numbers are what most people come for, so only they are open from the start. */}
        <PageContext value={{ area: 'overlay', query: '', isOpen: (id) => folds[id] ?? id === 'overlay:numbers', onFold }}>
          <div className="categories">
            <Category id="numbers" title="Numbers" icon="gauge" summary={shown.map(({ id }) => GROUPS[id].label || GROUPS[id].name).join(' · ') || 'None'}>
              <Row label="Start from"><Choices label="Start from" options={Object.keys(CONTENTS)} isOn={(name) => sameShow(groups, showOnly(groups, CONTENTS[name]!))} onPick={(name) => change({ groups: showOnly(groups, CONTENTS[name]!) })} /></Row>
              <Groups groups={groups} title={look.title} text={look.text} metrics={config.metrics} refresh={config.refresh} onChange={(next) => change({ groups: next })} onMetrics={(metrics) => change({ metrics })} />
              <Row label="Refresh rate">
                <Segments options={REFRESH_NAMES} order={REFRESH.map(String)} value={String(config.refresh)} onChange={(refresh) => change({ refresh: Number(refresh) })} />
                <More>Use of the graphics card and the processor is read twice a second at most, and the processor’s temperature once.</More>
              </Row>
            </Category>

            <Category id="look" title="Look" icon="palette" summary={`${look.size} px · background ${look.opacity}%`}>
              <Row label="Style"><Choices label="Style" options={Object.keys(LOOKS)} onPick={(name) => change({ look: { ...DEFAULT_LOOK, size: look.size, text: look.text, title: look.title, colourAll: look.colourAll, ...LOOKS[name] } })} /></Row>
              <Row label="Colours">
                <Choices label="Colours" options={Object.keys(COLOURS)} onPick={(name) => { const { titles, look: colours } = COLOURS[name]!; change({ groups: paintTitles(groups, !titles), look: { ...look, ...colours, ...(titles && { title: titles }) } }) }} />
                <div className="ov-line">
                  <Colour label="All titles" value={look.title} onChange={(title) => change({ groups: paintTitles(groups, false), look: { ...look, title } })} />
                  <Colour label="All numbers" value={look.text} onChange={(text) => changeLook({ text, colourAll: false })} />
                </div>
                <div className="ov-line">
                  {check('Numbers like titles', look.colourAll, (colourAll) => changeLook({ colourAll }))}
                  {check('Yellow and red warnings', look.warn, (warn) => changeLook({ warn }))}
                </div>
              </Row>
              <Row label="Text">
                <div className="ov-line">{slider('Size', 'size')}{slider('Alpha', 'textOpacity', '%')}</div>
                <div className="ov-line">
                  {check('Bold numbers', look.bold, (bold) => changeLook({ bold }))}
                  {check('Shadow', look.shadow, (shadow) => changeLook({ shadow }))}
                </div>
              </Row>
              <Row label="Background">
                <div className="ov-line">{slider('Alpha', 'opacity', '%')}{slider('Round corners', 'radius')}</div>
                <Colour label="Colour" value={look.background} onChange={(background) => changeLook({ background })} />
              </Row>
              <Row label="Between groups">
                <div className="ov-line">
                  <Segments options={SEPARATOR_NAMES} value={look.separator} onChange={(separator) => changeLook({ separator })} />
                  {check('Each group on its own line', config.stacked, (stacked) => change({ stacked }))}
                </div>
              </Row>
            </Category>

            <Category id="place" title="Place on the screen" icon="screen" summary={SPOT_NAMES[config.spot]}>
              <div className="ov-place">
                <Stage config={config} onSpot={(spot) => change({ spot })} />
                <div className="ov-place-fields">
                  <label className="field">Spot<select value={config.spot} onChange={(event) => change({ spot: event.target.value as Spot })}>{SPOTS.map((spot) => <option key={spot} value={spot}>{SPOT_NAMES[spot]}</option>)}</select></label>
                  <Slider label="From the side" value={config.marginX} range={MARGIN} unit="px" onChange={(marginX) => change({ marginX })} />
                  <Slider label="From the top or bottom" value={config.marginY} range={MARGIN} unit="px" onChange={(marginY) => change({ marginY })} />
                </div>
              </div>
            </Category>

            <Layouts api={api} layouts={snapshot.settings.overlayLayouts ?? NO_LAYOUTS} history={history} run={run} onApply={change} />

            <Category id="behaviour" title="Shortcut and behaviour" icon="settings" summary={config.enabled ? showShortcut(config.shortcut) : 'No shortcut'}>
              <Switch id="ov-enabled" label="Use a shortcut" help="Turns the overlay on and off, also during a game." checked={config.enabled} onChange={(enabled) => change({ enabled })} />
              {config.enabled && <Part words="" className="under"><div className="switch-row"><Shortcut value={config.shortcut} onChange={(shortcut) => change({ shortcut })} /></div></Part>}
              <Switch id="ov-only" label="Only while a game is open" help="Without it, the overlay also shows on the desktop." checked={config.onlyInGame} onChange={(onlyInGame) => change({ onlyInGame })} />
              <Switch id="ov-windowed" label="Also games in a window" help="Measures games that do not fill the screen." checked={config.windowed} onChange={(windowed) => change({ windowed })} />
              <Part words=""><p>Not showing above a game? Set the game to borderless instead of full screen.</p><More>Nothing is loaded into the game. That is why the overlay cannot show above exclusive full screen.</More></Part>
            </Category>

            <OverlaySources api={api} state={state} run={run} config={config} />
          </div>
        </PageContext>
        <button type="button" className="link ov-reset" onClick={() => change(DEFAULT_OVERLAY)}>Reset the overlay</button>
      </div>
    </main>
  )
}

const sameShow = (a: Group[], b: Group[]): boolean => a.every(({ show }, at) => show.join() === b[at]!.show.join())

/** A name at the left, and what belongs to it at the right. */
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="part ov-row"><h3>{label}</h3><div className="ov-row-body">{children}</div></div>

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
  const [unfolded, setUnfolded] = useState<GroupId>()
  /** What a group showed before its switch turned it off. */
  const before = useRef<Partial<Record<GroupId, Metric[]>>>({})
  const setShow = (id: GroupId, show: Metric[]) => onChange(groups.map((group) => (group.id === id ? { ...group, show } : group)))
  const turn = (id: GroupId, show: Metric[]) => {
    if (show.length > 0) before.current[id] = show
    setShow(id, show.length > 0 ? [] : (before.current[id] ?? [GROUPS[id].metrics[0]]))
  }
  const changed = (metric: Metric) => metrics[metric] && <span className="ov-changed"><span className="sr-only">, with its own options</span></span>
  return (
    <>
    <ul ref={list} className="ov-groups">
      {groups.map(({ id, show, colour }, at) => {
        const { name, metrics: all } = GROUPS[id]
        const only = all.length === 1 ? all[0] : undefined
        const unfold = !only && unfolded === id
        return (
          <li key={id} className={id === dragged ? 'dragged' : ''} data-off={show.length === 0 || undefined}>
            <div className="ov-group-head">
              <button type="button" className="ov-grip" aria-label={`Move ${name}, place ${at + 1} of ${groups.length}. Use the up and down arrows.`} title="Drag to change the order" {...handle(id, at)}><Icon name="list" /></button>
              <input type="color" aria-label={`Colour of ${name}`} title="Colour" value={colour ?? title} onChange={(event) => { const value = event.target.value; onChange(groups.map((group) => (group.id === id ? { ...group, colour: value } : group))) }} />
              <button type="button" className="ov-group-name" {...(only ? { 'aria-haspopup': 'dialog' as const, title: 'Options' } : { 'aria-expanded': unfold, 'aria-controls': `ov-${id}` })} onContextMenu={only && ((event) => openOptions(event, id, only))} onClick={(event) => (only ? openOptions(event, id, only) : setUnfolded(unfold ? undefined : id))}>
                <span>{name}</span>
                <span className="muted">{only ? '' : show.map((metric) => METRICS[metric].name).join(', ')}{only && changed(only)}</span>
                <Icon name={only ? 'settings' : 'chevron'} className={only ? 'ov-gear' : 'chevron'} />
              </button>
              <input type="checkbox" role="switch" aria-label={`Show ${name}`} checked={show.length > 0} onChange={() => turn(id, show)} />
            </div>
            {!only && (
              <ul id={`ov-${id}`} className="ov-metrics" aria-label={name} hidden={!unfold}>
                {all.map((metric) => (
                  <li key={metric}>
                    <label className="check" onContextMenu={(event) => openOptions(event, id, metric)}><input type="checkbox" checked={show.includes(metric)} onChange={() => onChange(toggleMetric(groups, id, metric))} /><span>{METRICS[metric].name}</span>{changed(metric)}</label>
                    <button type="button" className="icon-button" aria-label={`Options for ${METRICS[metric].name}`} title="Options" onClick={(event) => openOptions(event, id, metric)}><Icon name="settings" /></button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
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

function Choices({ label, options, isOn, onPick }: { label: string; options: string[]; isOn?: (name: string) => boolean; onPick: (name: string) => void }): ReactNode {
  return (
    <div className="ov-presets" role="group" aria-label={label}>
      {options.map((name) => <button key={name} type="button" className="chip" aria-pressed={isOn?.(name)} onClick={() => onPick(name)}><span>{name}</span></button>)}
    </div>
  )
}
