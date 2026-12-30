import { useEffect, useState } from 'react'
import { problemsOf, type AutomationChoice, type AutomationsApi, type AutomationsState, type OpenGame, type Progress, type RunAnswer, type Step } from '../../../shared/automations'
import { stepsLine } from '../automations'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'

type AnswerApi = Pick<AutomationsApi, 'answerAutomation' | 'changeAutomations'>

const DOING: Record<Progress['purpose'], (game: string | undefined) => string> = {
  play: (game) => `Before ${game}`,
  after: (game) => `After ${game}`,
  test: () => 'Test'
}

/** On a step that runs as administrator. */
export const AdminBadge = () => <span className="badge auto-admin" title="Runs as administrator. Windows asks each time"><Icon name="shield" />Administrator</span>

/** The steps of a side in one line, with a shield on those that run as administrator. */
export const StepsLine = ({ steps }: { steps: Step[] }) => (
  <>{steps.map((step, i) => <span key={step.id}>{i > 0 && ', '}{step.does === 'run' && step.admin && <span className="auto-shield" role="img" aria-label="As administrator:"><Icon name="shield" /></span>}{stepsLine([step.does === 'run' ? { ...step, admin: undefined! } : step])}</span>)}</>
)

/** What runs now, with a way out. In the window of the app, never above a game. */
export function RunPanel({ now, api, busy, run }: { now: Progress; api: AnswerApi; busy: boolean; run: Run }) {
  const left = (): number => Math.max(0, Math.round(((now.waiting && now.until ? now.until : Date.now()) - (now.waiting ? Date.now() : now.since)) / 1000))
  const [seconds, setSeconds] = useState(left)
  useEffect(() => {
    setSeconds(left())
    const timer = setInterval(() => setSeconds(left()), 1000)
    return () => clearInterval(timer)
  }, [now.since, now.until, now.waiting])
  const answer = (wanted: RunAnswer) => void run('automation-answer', () => api.answerAutomation(wanted))
  const limit = now.until && !now.waiting ? Math.round((now.until - now.since) / 1000) : undefined
  return (
    <div className="toast auto-run" data-now>
      <Icon name={now.icon} />
      <div className="auto-run-words">
        <strong role="status">{DOING[now.purpose](now.game)}: {now.automation}</strong>
        <span className="muted">
          {now.of > 1 && `Step ${now.number} of ${now.of} · `}{now.step ?? 'Close what was started'}
          {now.asking && ' · Windows asks for permission. Answer it there first'}
          <span aria-hidden="true">{now.asking ? '' : now.waiting ? ` · starts in ${seconds} s` : seconds > 0 ? ` · ${seconds}${limit ? ` of ${limit}` : ''} s` : ''}</span>
        </span>
      </div>
      <div className="auto-run-buttons">
        {(now.purpose === 'play' || now.of > now.number) && <button type="button" className="link" disabled={busy} onClick={() => answer('skip')}>Skip this step</button>}
        {now.purpose === 'play' && <button type="button" className="link" disabled={busy} onClick={() => answer('start')}>Start the game now</button>}
        <button type="button" className="button" disabled={busy} onClick={() => answer('cancel')}>{now.purpose === 'play' ? 'Do not play' : 'Stop'}</button>
      </div>
    </div>
  )
}

/** The app cannot know by itself whether the steps after this game are to run. */
export function AfterCard({ game, api, busy, run }: { game: OpenGame; api: AnswerApi; busy: boolean; run: Run }) {
  const answer = (what: 'runAfter' | 'dropAfter') => void run('automations', () => api.changeAutomations({ do: what, game: game.id }))
  return (
    <div className="toast auto-run">
      <Icon name="clock" />
      <div className="auto-run-words">
        <strong>{game.asks === 'old' ? `${game.title} has closed` : `Finished with ${game.title}?`}</strong>
        <span className="muted">{game.asks === 'old' ? 'That was a while ago, when this app was not open. Its steps after the game have not run yet.' : 'The app cannot see when this game closes. Run its steps after the game when you are done.'}</span>
      </div>
      <div className="auto-run-buttons">
        <button type="button" className="link" disabled={busy} onClick={() => answer('dropAfter')}>Not needed</button>
        <button type="button" className="button" disabled={busy} onClick={() => answer('runAfter')}>Run them now</button>
      </div>
    </div>
  )
}

interface DetailsProps {
  state: AutomationsState
  /** For this game. */
  choiceOf: (automation: string) => { now: AutomationChoice; usual: AutomationChoice }
  onChange: (automation: string, on: boolean) => void
  onPage: () => void
}

const FEW = 5

const because = ({ from, collection }: AutomationChoice): string => (from === 'all' ? 'all games' : `“${collection}”`)

/** The automations of a game, in its details. */
export function AutomationsInDetails({ state, choiceOf, onChange, onPage }: DetailsProps) {
  const [all, setAll] = useState(false)
  const { list } = state
  // The ones in use show first only while the list is folded, so that no row moves under the pointer.
  const [first] = useState(() => new Set([...list].sort((a, b) => Number(choiceOf(b.id).now.on) - Number(choiceOf(a.id).now.on)).slice(0, FEW).map(({ id }) => id)))
  const shown = all || list.length <= FEW ? list : list.filter(({ id }) => first.has(id))
  return (
    <section className="auto-details" aria-label="Automations">
      <div className="mod-head">
        <h3>Automations</h3>
        {list.length > 0 && <button type="button" className="link" onClick={onPage}>Manage</button>}
      </div>
      {list.length === 0 && (
        <div className="auto-none">
          <p className="muted">Run your own programs or scripts before this game and after it.</p>
          <button type="button" className="button compact" onClick={onPage}><Icon name="plus" />Set up</button>
        </div>
      )}
      {shown.map((automation) => {
        const { id, name, icon, off } = automation
        const { now, usual } = choiceOf(id)
        const notes = [
          usual.on && (now.on ? `On for ${because(usual)}` : `Off for this game only. On for ${because(usual)}`),
          off && 'Turned off for now',
          !off && now.on && problemsOf(automation).length > 0 && 'Needs attention'
        ].filter(Boolean)
        return (
          <div key={id} className="auto-switch" data-off={off}>
            <Icon name={icon} />
            <span className="mod-words">
              <label htmlFor={`auto-${id}`} title={name}>{name}</label>
              {notes.length > 0 && <small className="muted" id={`auto-${id}-why`} title={notes.join('. ')}>{notes.join('. ')}</small>}
            </span>
            <input type="checkbox" role="switch" id={`auto-${id}`} aria-describedby={notes.length > 0 ? `auto-${id}-why` : undefined} checked={now.on} onChange={({ target }) => onChange(id, target.checked)} />
          </div>
        )
      })}
      {shown.length < list.length && <button type="button" className="link" onClick={() => setAll(true)}>Show all {list.length}</button>}
    </section>
  )
}
