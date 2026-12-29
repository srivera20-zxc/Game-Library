import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import {
  COLOURS, CONTENTS, DECIMALS, decimalsOf, DEFAULT_LOOK, DEFAULT_OVERLAY, EXAMPLE, GROUPS, isClock, isSame, layoutOf, LOOKS, MARGIN, METRICS, paintTitles, periodOf, periodsOf, RANGES, REFRESH, setMetric, showOnly, SPOTS, toggleMetric,
  type AllMetricOptions, type Group, type GroupId, type LayoutConfig, type Metric, type OverlayConfig, type OverlayLayout, type OverlayLook, type Spot
} from '../../../shared/overlay'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { followDrag } from '../drag'
import { useOrder } from '../order'
import { redo, undo } from '../history'
import { showShortcut } from '../shortcut'
import { useDraft } from '../useDraft'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import { Layouts } from './Layouts'
import { goTo, marks, OverlayLine, reveal, rowOf, type Target } from './OverlayLine'
import { OverlaySources, SourceWarning } from './OverlaySources'
import { FixedGames, HelpDialog, OverlayStatus, useAnswers, type Help } from './OverlayStatus'
import { OverlayView } from './OverlayView'
import { Panel, type Anchor } from './Popup'
import { SaveBar, UnsavedDialog } from './SaveBar'
import { Category, More, PageContext, Part, Switch } from './SettingsParts'
import { Shortcut } from './Shortcut'

/** Dragging a slider changes the look many times a second. */
const PREVIEW_AFTER_MS = 100
const SPOT_NAMES: Record<Spot, string> = { topLeft: 'Top left', top: 'Top', topRight: 'Top right', left: 'Left', right: 'Right', bottomLeft: 'Bottom left', bottom: 'Bottom', bottomRight: 'Bottom right' }
const REFRESH_NAMES: Record<string, string> = { 100: '10 per second', 250: '4 per second', 500: '2 per second', 1000: '1 per second', 2000: 'Every 2 seconds' }
const NO_LAYOUTS: OverlayLayout[] = []
const SEPARATOR_NAMES = { line: 'Line', dot: 'Dash', none: 'None' }

/** Goes to another page, at once or after a question about unsaved changes. */
export type Leave = (go: () => void) => void

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  run: Run
  /** The page puts its question here. */
  guard?: RefObject<Leave | undefined>
  /** The parts that the user opened or closed. */
  folds?: Record<string, boolean>
  onFold?: (id: string, open: boolean) => void
  /** The game that the user cannot see the overlay in. */
  help?: Help
  onHelp?: (help?: Help) => void
}

export function OverlayEditor({ api, snapshot, run, guard, folds = {}, onFold = () => undefined, help, onHelp = () => undefined }: Props) {
  const { settings, overlay: state } = snapshot
  /** Counts presses and clicks, so that a whole drag is one step. */
  const gesture = useRef(0)
  const { history, look: drafted, layout, unsaved, write, change, step, discard, save, saveAs, use } = useDraft(api, settings, run, gesture)
  const saved = settings.overlay ?? DEFAULT_OVERLAY
  const config: OverlayConfig = { ...saved, ...drafted }
  /** Not part of a layout, so it works at once and leaves the draft alone. */
  const setSwitch = (patch: Partial<Omit<OverlayConfig, keyof LayoutConfig>>) => void write(({ overlay = DEFAULT_OVERLAY }) => ({ overlay: { ...overlay, ...patch } }))

  const previewing = state?.preview === true
  useEffect(() => {
    if (!previewing) return
    const timer = setTimeout(() => void api.changeOverlayPreview(drafted), PREVIEW_AFTER_MS)
    return () => clearTimeout(timer)
  }, [api, previewing, drafted])
  useEffect(() => () => void api.previewOverlay(), [api])

  /** What waits for the answer about unsaved changes. */
  const [leaving, setLeaving] = useState<{ go: () => void }>()
  const leave: Leave = (go) => (unsaved ? setLeaving({ go }) : go())
  // Going back to the current one can be undone, and takes nothing to another.
  const apply = (next: OverlayLayout) => (next.id === layout?.id || isSame(next.config, drafted) ? void use(next) : leave(() => void use(next)))
  useEffect(() => {
    if (!guard) return
    guard.current = leave
    return () => { guard.current = undefined }
  })
  const onKeyDown = (event: globalThis.KeyboardEvent) => {
    // Escape only calls off a drag, and a held key goes on with its step.
    if (!event.repeat && event.key !== 'Escape') gesture.current++
    if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector('dialog[open]')) return
    // The box that waits for a new shortcut takes any keys.
    if (event.target instanceof Element && event.target.matches('[data-listening]')) return
    const key = event.key.toLowerCase()
    if (key !== 's' && key !== 'z' && key !== 'y') return
    // Here, these keys never undo something in the library.
    event.preventDefault()
    event.stopPropagation()
    if (key === 's') void save()
    else step(key === 'y' || event.shiftKey ? redo(history) : undo(history))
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

  const styles = mapValues(LOOKS, (style): Painted => ({ groups, look: { ...DEFAULT_LOOK, size: look.size, text: look.text, title: look.title, colourAll: look.colourAll, ...style } }))
  const palettes = mapValues(COLOURS, ({ titles, look: colours }): Painted => ({ groups: paintTitles(groups, !titles), look: { ...look, ...colours, ...(titles && { title: titles }) } }))
  const slider = (label: string, key: keyof typeof RANGES, unit: string) => (
    <Field label={label} setting={key}><input type="range" min={RANGES[key][0]} max={RANGES[key][1]} value={look[key]} onChange={(event) => changeLook({ [key]: Number(event.target.value) })} /><output>{look[key]} {unit}</output></Field>
  )
  const toggle = (label: string, on: boolean, onChange: (on: boolean) => void) => (
    <Field label={label}><input type="checkbox" role="switch" checked={on} onChange={(event) => onChange(event.target.checked)} /></Field>
  )

  const shown = groups.filter(({ show }) => show.length > 0)
  const answers = useAnswers(api, help, onHelp)
  const turn = (on: boolean) => void run('showOverlay', () => api.showOverlay(on))
  const showSources = () => {
    onFold('overlay:sources', true)
    requestAnimationFrame(() => {
      const head = document.querySelector<HTMLElement>('[aria-controls="sources-body"]')
      head?.scrollIntoView({ block: 'start' })
      head?.focus({ preventScroll: true })
    })
  }

  /** Opens the part with a setting that is not a number, and goes there. */
  const seek = (part: string, setting: string) => {
    onFold(`overlay:${part}`, true)
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-setting="${setting}"]`)
      if (row) reveal(row, row.querySelector<HTMLElement>('input, select')!, bench.current!)
    })
  }

  /** What the pointer or the focus is on, in the preview or in its settings. */
  const [near, setNear] = useState<Target>()
  const [unfolded, setUnfolded] = useState<GroupId>()
  /** A new object at each click, so that the same number works again. */
  const [picked, setPicked] = useState<Target>()
  const bench = useRef<HTMLDivElement>(null)
  const pick = (target: Target) => {
    onFold('overlay:numbers', true)
    setUnfolded(target.id)
    setPicked({ ...target })
  }
  // Once everything around the setting is open.
  useLayoutEffect(() => { if (picked) goTo(picked, bench.current!) }, [picked])

  return (
    <main className="settings">
      <div className="settings-inner overlay-editor">
        <div className="card-head">
          <h1>Performance overlay</h1>
        </div>
        <OverlayStatus api={api} state={state} games={snapshot.games} keys={config.enabled ? showShortcut(config.shortcut) : undefined} answers={answers} onHelp={onHelp} onSources={showSources}>
          <div className="ov-switches">
            <button type="button" className="button" aria-pressed={state?.preview ?? false} onClick={() => run('previewOverlay', () => api.previewOverlay(previewing ? undefined : drafted))}><Icon name="screen" />{state?.preview ? 'Stop preview' : 'Preview on screen'}</button>
            <button type="button" className={`button ${state?.on ? '' : 'primary'}`} aria-pressed={state?.on ?? false} onClick={() => turn(!state?.on)}>{state?.on ? 'Turn off' : 'Turn on'}</button>
          </div>
        </OverlayStatus>
        {state?.problem && <p className="card-error" role="alert">{state.problem}</p>}
        <SourceWarning api={api} state={state} config={config} onShow={showSources} />

        <SaveBar layouts={settings.overlayLayouts ?? NO_LAYOUTS} layout={layout} unsaved={unsaved} onSave={() => void save()} onSaveAs={(name) => void saveAs(name)} onDiscard={discard} />
        <div ref={bench} className="ov-stage ov-bench">
          <OverlayLine config={config} near={near} onNear={setNear} onPick={pick} />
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
              <Groups groups={groups} title={look.title} text={look.text} metrics={config.metrics} refresh={config.refresh} unfolded={unfolded} near={near} onUnfold={setUnfolded} onNear={setNear} onChange={(next) => change({ groups: next })} onMetrics={(metrics) => change({ metrics })} />
              <Row label="Refresh rate">
                <Segments options={REFRESH_NAMES} order={REFRESH.map(String)} value={String(config.refresh)} onChange={(refresh) => change({ refresh: Number(refresh) })} />
                <More>Use of the graphics card and the processor is read twice a second at most, and the processor’s temperature once.</More>
              </Row>
            </Category>

            <Category id="look" title="Look" icon="palette" summary={`${look.size} px · background ${look.opacity}%`}>
              <Row label="Style"><Looks label="Style" options={styles} now={config} onPick={change} /></Row>
              <Row label="Colours"><Looks label="Colours" options={palettes} now={config} onPick={change} /></Row>
              <Row label="Text">
                <Fields label="Text">
                  {slider('Size', 'size', 'px')}
                  {slider('Alpha', 'textOpacity', '%')}
                  <Field label="All titles"><input type="color" value={look.title} onChange={(event) => change({ groups: paintTitles(groups, false), look: { ...look, title: event.target.value } })} /></Field>
                  <Field label="All numbers"><input type="color" value={look.text} onChange={(event) => changeLook({ text: event.target.value, colourAll: false })} /></Field>
                  {toggle('Numbers like titles', look.colourAll, (colourAll) => changeLook({ colourAll }))}
                  {toggle('Yellow and red warnings', look.warn, (warn) => changeLook({ warn }))}
                  <div className="ov-field"><span>Font</span><span className="muted">Set in RivaTuner</span></div>
                </Fields>
              </Row>
              <Row label="Background">
                <Fields label="Background">
                  {slider('Alpha', 'opacity', '%')}
                  {slider('Round corners', 'radius', 'px')}
                  <Field label="Colour"><input type="color" value={look.background} onChange={(event) => changeLook({ background: event.target.value })} /></Field>
                </Fields>
              </Row>
              <Row label="Layout">
                <Fields label="Layout">
                  <div className="ov-field" role="group" aria-label="Between groups"><span>Between groups</span><Segments options={SEPARATOR_NAMES} value={look.separator} onChange={(separator) => changeLook({ separator })} /></div>
                  {toggle('Each group on its own line', config.stacked, (stacked) => change({ stacked }))}
                </Fields>
              </Row>
            </Category>

            <Category id="place" title="Place on the screen" icon="screen" summary={SPOT_NAMES[config.spot]}>
              <div className="ov-place">
                <Stage config={config} onSpot={(spot) => change({ spot })} />
                <div className="ov-place-fields">
                  <label className="field" data-setting="spot">Spot<select value={config.spot} onChange={(event) => change({ spot: event.target.value as Spot })}>{SPOTS.map((spot) => <option key={spot} value={spot}>{SPOT_NAMES[spot]}</option>)}</select></label>
                  <Slider label="From the side" value={config.marginX} range={MARGIN} unit="px" onChange={(marginX) => change({ marginX })} />
                  <Slider label="From the top or bottom" value={config.marginY} range={MARGIN} unit="px" onChange={(marginY) => change({ marginY })} />
                </div>
              </div>
            </Category>

            <Layouts layouts={settings.overlayLayouts ?? NO_LAYOUTS} current={layout} changed={unsaved} run={run} write={write} onApply={apply} />

            <Category id="behaviour" title="Shortcut and behaviour" icon="settings" summary={config.enabled ? showShortcut(config.shortcut) : 'No shortcut'}>
              <Switch id="ov-enabled" label="Use a shortcut" help="Turns the overlay on and off, also during a game." checked={config.enabled} onChange={(enabled) => setSwitch({ enabled })} />
              {config.enabled && <Part words="" className="under"><div className="switch-row"><Shortcut value={config.shortcut} onChange={(shortcut) => setSwitch({ shortcut })} /></div></Part>}
              <div data-setting="windowed"><Switch id="ov-windowed" label="Also games in a window" help="Measures games that do not fill the screen." checked={config.windowed} onChange={(windowed) => setSwitch({ windowed })} /></div>
              <Part words=""><p>RivaTuner Statistics Server draws the overlay inside the game, because a window above it would cost many frames.</p><More>A new game shows it after about 15 seconds. While the overlay is on, RivaTuner’s on-screen display is too, so what you show with RivaTuner or MSI Afterburner themselves appears as well. If it was off before, it goes off again with the overlay.</More></Part>
            </Category>

            <OverlaySources api={api} state={state} run={run} config={config} />
            <FixedGames fixed={state?.fixed ?? []} answers={answers} />
          </div>
        </PageContext>
        <button type="button" className="link ov-reset" onClick={() => change(layoutOf(DEFAULT_OVERLAY))}>Reset the look</button>
      </div>
      {help && (
        <HelpDialog api={api} help={help} state={state} config={saved} answers={answers} onTurnOn={() => turn(true)} onClose={() => onHelp()}
          onGo={(place) => {
            onHelp()
            if (place === 'sources') showSources()
            else seek(place === 'windowed' ? 'behaviour' : place === 'spot' ? 'place' : 'look', place)
          }} />
      )}
      {leaving && (
        <UnsavedDialog layout={layout} onClose={() => setLeaving(undefined)} onDiscard={() => { setLeaving(undefined); leaving.go() }}
          onSave={() => { setLeaving(undefined); void save().then((ok) => { if (ok) leaving.go() }) }} />
      )}
    </main>
  )
}

const sameShow = (a: Group[], b: Group[]): boolean => a.every(({ show }, at) => show.join() === b[at]!.show.join())

/** A name at the left, and what belongs to it at the right. */
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="part ov-row"><h3>{label}</h3><div className="ov-row-body">{children}</div></div>

interface GroupsProps {
  groups: Group[]
  title: string
  text: string
  metrics: AllMetricOptions
  refresh: number
  /** The group whose numbers show. */
  unfolded: GroupId | undefined
  near: Target | undefined
  onUnfold: (id?: GroupId) => void
  onNear: (target?: Target) => void
  onChange: (groups: Group[]) => void
  onMetrics: (metrics: AllMetricOptions) => void
}

/** The rows are in the order of the line. */
function Groups({ groups, title, text, metrics, refresh, unfolded, near, onUnfold, onNear, onChange, onMetrics }: GroupsProps) {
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
            <div className="ov-group-head" data-row={id} data-near={(near?.id === id && !(near.metric && unfold)) || undefined} {...marks({ id }, onNear)}>
              <button type="button" className="ov-grip" aria-label={`Move ${name}, place ${at + 1} of ${groups.length}. Use the up and down arrows.`} title="Drag to change the order" {...handle(id, at)}><Icon name="list" /></button>
              <input type="color" aria-label={`Colour of ${name}`} title="Colour" value={colour ?? title} onChange={(event) => { const value = event.target.value; onChange(groups.map((group) => (group.id === id ? { ...group, colour: value } : group))) }} />
              <button type="button" className="ov-group-name" {...(only ? { 'aria-haspopup': 'dialog' as const, title: 'Options' } : { 'aria-expanded': unfold, 'aria-controls': `ov-${id}` })} onContextMenu={only && ((event) => openOptions(event, id, only))} onClick={(event) => (only ? openOptions(event, id, only) : onUnfold(unfold ? undefined : id))}>
                <span>{name}</span>
                <span className="muted">{only ? '' : show.map((metric) => METRICS[metric].name).join(', ')}{only && changed(only)}</span>
                <Icon name={only ? 'settings' : 'chevron'} className={only ? 'ov-gear' : 'chevron'} />
              </button>
              <input type="checkbox" role="switch" aria-label={`Show ${name}`} checked={show.length > 0} onChange={() => turn(id, show)} />
            </div>
            {!only && (
              <ul id={`ov-${id}`} className="ov-metrics" aria-label={name} hidden={!unfold}>
                {all.map((metric) => (
                  <li key={metric} data-row={rowOf({ id, metric })} data-near={(near?.id === id && near.metric === metric) || undefined} {...marks({ id, metric }, onNear)}>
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

/** What a ready look changes. */
type Painted = Pick<OverlayConfig, 'groups' | 'look'>

const mapValues = <T, R>(values: Record<string, T>, change: (value: T) => R): Record<string, R> => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, change(value)]))

/** Each ready look, as a small picture of what it gives. The one that would change nothing is in use. */
function Looks({ label, options, now: { groups, look }, onPick }: { label: string; options: Record<string, Painted>; now: Painted; onPick: (look: Painted) => void }) {
  return (
    <div className="ov-looks" role="group" aria-label={label}>
      {Object.entries(options).map(([name, painted]) => (
        <button key={name} type="button" className="ov-look" aria-pressed={isSame(painted, { groups, look })} onClick={() => onPick(painted)}>
          <span className="ov-picture ov-look-picture" aria-hidden="true"><OverlayView config={{ groups: showOnly(painted.groups, { fps: ['fps'], gpu: ['gpu'] }), metrics: {}, stacked: true, look: { ...painted.look, size: 11 } }} sample={EXAMPLE} /></span>
          <span>{name}</span>
        </button>
      ))}
    </div>
  )
}

const Fields = ({ label, children }: { label: string; children: ReactNode }) => <div className="ov-fields" role="group" aria-label={label}>{children}</div>

/** One setting: its name, its control and its value, each in the same column everywhere. */
const Field = ({ label, setting, children }: { label: string; setting?: string; children: ReactNode }) => <label className="ov-field" data-setting={setting}><span>{label}</span>{children}</label>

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
