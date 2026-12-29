import { useEffect, useState, useSyncExternalStore } from 'react'
import type { OverlayConfig, OverlayState } from '../../../shared/overlay'
import type { Need, SourceCheck, SourceFix } from '../../../shared/sources'
import type { LibraryApi } from '../../../shared/types'
import { advise, NEED_NAMES, needsOf, type Advice, type Report } from '../source-advice'
import type { Run } from '../useLibrary'
import '../overlay-sources.css'
import { Icon, type IconName } from './Icon'
import { Category } from './SettingsParts'

/** After a button, because a program needs a moment to start and Windows may ask something first. */
const LOOK_AGAIN_MS = [1500, 4000, 8000, 15_000, 30_000]
const FIXES: Record<SourceFix, string> = {
  startAfterburner: 'Start MSI Afterburner', startRivatuner: 'Start RivaTuner', getAfterburner: 'Get MSI Afterburner', getRivatuner: 'Get RivaTuner', allowRecording: 'Allow recording'
}

const ICONS: Record<Need, IconName> = { frames: 'gauge', latency: 'clock', gpu: 'card', cpuHeat: 'heat' }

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

/** Whether RivaTuner is open, or undefined while that is not known. */
export function useRivatuner(api: LibraryApi, state: OverlayState | undefined): boolean | undefined {
  const { check } = useLooked(api, state)
  return state?.riva ? state.riva === 'open' : check && check.programs.rivatuner === 'running'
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
    if (acted > 0 && document.activeElement === document.body) document.querySelector<HTMLElement>('[aria-controls="sources-body"]')?.focus({ preventScroll: true })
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
  const act = (fixes: SourceFix[], first: string) => fixes.map((name, i) => (
    <button key={name} type="button" className={`button ${i === 0 ? first : ''}`} disabled={busy !== undefined} onClick={() => onFix(name)}>{busy === name ? 'Waiting for Windows…' : FIXES[name]}</button>
  ))
  const steps = (list: string[]) => <ol>{list.map((step) => <li key={step}>{step}</li>)}</ol>
  const problem = ({ id, steps: list, fixes }: Advice) => (
    <div key={id} className="src-advice">
      {steps(list)}
      {fixes.length > 0 && <div className="src-actions">{act(fixes, 'primary')}</div>}
    </div>
  )
  const option = ({ id, title, why, steps: list, fixes }: Advice) => (
    <details key={id} className="src-advice">
      <summary>{title}</summary>
      <p>{why}</p>
      {steps(list)}
      {fixes.length > 0 && <div className="src-actions">{act(fixes, '')}</div>}
    </details>
  )
  return (
    <Category id="sources" title="Where the numbers come from" icon="info" warn={(report?.problems.length ?? 0) > 0} summary={!report ? 'Looking' : report.problems.length > 0 ? (report.problems.length === 1 ? '1 needs a fix' : `${report.problems.length} need a fix`) : report.known ? 'All set' : ''}>
      <div className="part ov-layouts-head">
        <p role="status">{report?.summary ?? 'Looking at this PC…'}</p>
        {report && <button type="button" className="button compact" onClick={onCheck}><Icon name="sync" />Check again</button>}
      </div>
      {report && (
        <ul className="src-rows">
          {report.rows.map(({ need, state, label, source, about }) => {
            // One cause of two missing numbers is explained at the first.
            const here = (list: Advice[]) => list.filter(({ needs }) => needs[0] === need)
            const wrong = report.problems.some(({ needs }) => needs.includes(need))
            const shared = [...report.problems, ...report.options].find(({ needs }) => needs.indexOf(need) > 0)
            return (
              <li key={need} className="src-row" data-state={wrong ? 'problem' : state}>
                <span className="src-icon"><Icon name={ICONS[need]} /></span>
                <div className="src-main">
                  <h3>{NEED_NAMES[need]}</h3>
                  <p className="src-from">{source}</p>
                  <p>{shared ? `The steps under ${NEED_NAMES[shared.needs[0]!].toLowerCase()} bring this back too.` : (here(report.problems)[0]?.why ?? about)}</p>
                </div>
                <span className="src-state"><Icon name={wrong ? 'warning' : state === 'ok' ? 'check' : state === 'none' ? 'plus' : state === 'waiting' ? 'clock' : 'check'} />{label}</span>
                {here(report.problems).map(problem)}
                {here(report.options).map(option)}
              </li>
            )
          })}
        </ul>
      )}
    </Category>
  )
}

/** For the top of the page. Nothing while all is well, while the overlay is off and its shortcut too, or about what the status above it says already. */
export function SourceWarning({ api, state, config, onShow }: { api: LibraryApi; state: OverlayState | undefined; config: OverlayConfig; onShow: () => void }) {
  const { done, check } = useLooked(api, state)
  const wanted = done && (state?.on || config.enabled)
  const said = (id: Advice['id']) => state?.on && (id === 'rivatuner' || (id === 'noFrames' && state.games?.some((game) => game.state === 'absent' || game.state === 'lost')))
  return <WarningLine problems={wanted ? advise(check, state?.sources, needsOf(config.groups)).problems.filter(({ id }) => !said(id)) : []} onShow={onShow} />
}

export function WarningLine({ problems: [first, ...others], onShow }: { problems: Advice[]; onShow: () => void }) {
  // The box for the message is always there, or a screen reader would not say it.
  return (
    <div role="status">
      {first && (
        <div className="src-warning">
          <Icon name="warning" />
          <p><strong>{first.title}.</strong> {first.why}{others.length > 0 && ` And ${others.length} more.`}</p>
          <button type="button" className="button" onClick={onShow}>How to fix it</button>
        </div>
      )}
    </div>
  )
}
