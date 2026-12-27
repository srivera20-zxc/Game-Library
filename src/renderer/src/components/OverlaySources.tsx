import { useEffect, useState, useSyncExternalStore } from 'react'
import type { OverlayConfig, OverlayState } from '../../../shared/overlay'
import type { SourceCheck, SourceFix } from '../../../shared/sources'
import type { LibraryApi } from '../../../shared/types'
import { advise, NEED_NAMES, needsOf, type Advice, type Report } from '../source-advice'
import type { Run } from '../useLibrary'
import '../overlay-sources.css'
import { Icon } from './Icon'

const TITLE_ID = 'overlay-sources'
/** After a button, because a program needs a moment to start and Windows may ask something first. */
const LOOK_AGAIN_MS = [1500, 4000, 8000, 15_000, 30_000]
const FIXES: Record<SourceFix, string> = {
  startAfterburner: 'Start MSI Afterburner', startRivatuner: 'Start RivaTuner', getAfterburner: 'Get MSI Afterburner', getRivatuner: 'Get RivaTuner', allowRecording: 'Allow recording'
}

/** The warning and the card show the same answer, so the PC is looked at once for both. */
interface Looked {
  done: boolean
  check?: SourceCheck
}
let looked: Looked = { done: false }
let looking: Promise<void> | undefined
const listeners = new Set<() => void>()
const listen = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
function look(api: LibraryApi): Promise<void> {
  return (looking ??= api.checkOverlaySources().catch(() => undefined).then((check) => {
    looking = undefined
    looked = { done: true, check }
    listeners.forEach((listener) => listener())
  }))
}

/** Looks when the page opens, when the window gets the focus back, and when a source comes or goes. */
function useLooked(api: LibraryApi, state: OverlayState | undefined): Looked {
  const live = JSON.stringify(state?.sources)
  useEffect(() => void look(api), [api, live])
  useEffect(() => {
    const again = () => void look(api)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [api])
  return useSyncExternalStore(listen, () => looked, () => looked)
}

interface SourcesProps {
  api: LibraryApi
  state: OverlayState | undefined
  run: Run
  /** Leaves out warnings about numbers that the user does not show. Missing: all count. */
  config?: OverlayConfig
}

export function OverlaySources({ api, state, run, config }: SourcesProps) {
  const { done, check } = useLooked(api, state)
  const [busy, setBusy] = useState<SourceFix>()
  const [acted, setActed] = useState(0)
  useEffect(() => {
    if (acted === 0) return
    const timers = LOOK_AGAIN_MS.map((ms) => setTimeout(() => void look(api), ms))
    return () => timers.forEach(clearTimeout)
  }, [api, acted])
  // A button that worked goes away, and the keyboard would start again at the top of the page.
  useEffect(() => {
    if (acted > 0 && document.activeElement === document.body) document.getElementById(TITLE_ID)?.focus({ preventScroll: true })
  }, [acted, check])
  const fix = async (name: SourceFix) => {
    setBusy(name)
    await run('fixOverlaySource', () => api.fixOverlaySource(name))
    setBusy(undefined)
    setActed((count) => count + 1)
    void look(api)
  }
  return <SourcesCard report={done ? advise(check, state?.sources, config && needsOf(config.groups)) : undefined} busy={busy} onFix={(name) => void fix(name)} onCheck={() => void look(api)} />
}

/** `report` is missing until the first look at the PC is done. */
export function SourcesCard({ report, busy, onFix, onCheck }: { report: Report | undefined; busy?: SourceFix; onFix: (fix: SourceFix) => void; onCheck: () => void }) {
  const count = report?.problems.length ?? 0
  const advice = ({ id, title, why, steps, fixes }: Advice, problem: boolean) => (
    <li key={id} className={problem ? 'src-problem' : 'src-option'}>
      <h3>{problem && <Icon name="warning" />}{title}</h3>
      <p>{why}</p>
      <ol>{steps.map((step) => <li key={step}>{step}</li>)}</ol>
      {(fixes.length > 0 || problem) && (
        <div className="src-actions">
          {fixes.map((name, i) => <button key={name} type="button" className={`button ${problem && i === 0 ? 'primary' : ''}`} disabled={busy !== undefined} onClick={() => onFix(name)}>{busy === name ? 'Waiting for Windows…' : FIXES[name]}</button>)}
          {problem && <button type="button" className="button" onClick={onCheck}>Check again</button>}
        </div>
      )}
    </li>
  )
  return (
    <section className="card" aria-labelledby={TITLE_ID}>
      <h2 id={TITLE_ID} tabIndex={-1}>Where the numbers come from</h2>
      <p className="card-text" role="status">
        {report?.summary ?? 'Looking at this PC…'}
      </p>
      {report && count > 0 && <ul className="src-list">{report.problems.map((one) => advice(one, true))}</ul>}
      {report && !report.known && count === 0 && <button type="button" className="button src-again" onClick={onCheck}>Check again</button>}
      {report && (
        <details className="src-details">
          <summary>{report.options.length > 0 ? 'Sources and extras' : 'Sources'}</summary>
          <dl className="src-rows">
            {report.rows.map(({ need, state, text }) => <div key={need} data-state={state}><dt>{NEED_NAMES[need]}</dt><dd>{text}</dd></div>)}
          </dl>
          {report.options.length > 0 && <ul className="src-list">{report.options.map((one) => advice(one, false))}</ul>}
          {count === 0 && report.known && <button type="button" className="button src-again" onClick={onCheck}>Check again</button>}
        </details>
      )}
    </section>
  )
}

/** For the top of the page. Nothing while all is well, or while the overlay is off and its shortcut too. */
export function SourceWarning({ api, state, config }: { api: LibraryApi; state: OverlayState | undefined; config: OverlayConfig }) {
  const { done, check } = useLooked(api, state)
  const wanted = done && (state?.on || config.enabled)
  return <WarningLine problems={wanted ? advise(check, state?.sources, needsOf(config.groups)).problems : []} />
}

export function WarningLine({ problems: [first, ...others] }: { problems: Advice[] }) {
  const show = () => {
    const title = document.getElementById(TITLE_ID)
    title?.parentElement?.scrollIntoView({ block: 'start' })
    title?.focus({ preventScroll: true })
  }
  // The box for the message is always there, or a screen reader would not say it.
  return (
    <div role="status">
      {first && (
        <div className="src-warning">
          <Icon name="warning" />
          <p><strong>{first.title}.</strong> {first.why}{others.length > 0 && ` And ${others.length} more.`}</p>
          <button type="button" className="button" onClick={show}>How to fix it</button>
        </div>
      )}
    </div>
  )
}
