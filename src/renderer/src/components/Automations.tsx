import { useEffect, useRef, useState } from 'react'
import { didFail, MOST_AUTOMATIONS, problemsOf, sayWhy, type Automation, type AutomationDraft, type AutomationsChange, type RunStep, type StepRun } from '../../../shared/automations'
import type { Collection, Game, LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { formatRunTime, formatTook, namesOf, PROBLEMS, RESULTS, stepsLine, usesText, whereRan, type Use } from '../automations'
import { useOrder } from '../order'
import type { Run } from '../useLibrary'
import { AutomationEditor, FILE_TYPES } from './AutomationEditor'
import { AutomationGames } from './AutomationGames'
import { AdminBadge, StepsLine } from './AutomationParts'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Menu } from './Popup'
import { State } from './States'

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  collections: Collection[]
  uses: Map<string, Use>
  now: number
  pending: ReadonlySet<string>
  run: Run
  onGames: (ids: string[], automation: Automation, on: boolean) => void
  onCollection: (collection: Collection, automation: string, on: boolean) => void
  onShow: (game: Game) => void
  onBack: () => void
}

type Asking = { kind: 'edit'; automation: Automation | undefined } | { kind: 'games'; id: string } | { kind: 'delete'; automation: Automation } | { kind: 'clear' }

const FEW_RUNS = 8

export function Automations(props: Props) {
  const { api, snapshot, collections, uses, now, pending, run } = props
  const { games, userData, automations: state } = snapshot
  const [asking, setAsking] = useState<Asking>()
  const [allRuns, setAllRuns] = useState(false)
  /** The one that was just made, by its name: the page asks which games get it. */
  const [made, setMade] = useState<string>()
  const list = state?.list ?? []
  useEffect(() => void api.checkAutomations().catch(() => undefined), [api])
  useEffect(() => {
    const one = made !== undefined && list.find(({ name }) => name === made)
    if (!one) return
    setMade(undefined)
    setAsking({ kind: 'games', id: one.id })
  }, [made, list])

  const [moved, setMoved] = useState<Automation[]>()
  const order = useOrder(moved ?? list, setMoved, (next) => void change({ do: 'order', ids: next.map(({ id }) => id) }).then(() => setMoved(undefined)))

  const busy = pending.has('automations')
  const testing = pending.has('automation-test')
  const change = (wanted: AutomationsChange, success?: string) => run('automations', () => api.changeAutomations(wanted), success)
  const save = async (draft: AutomationDraft): Promise<string | undefined> => {
    try {
      const result = await api.saveAutomation(draft)
      if (!result.ok) return result.error
    } catch {
      return 'Something went wrong. Try again.'
    }
    setAsking(undefined)
    if (!draft.id) setMade(draft.name)
    return undefined
  }
  const having = ({ id }: Automation): Game[] => games.filter((game) => uses.get(id)?.choices.get(game.id)?.on)
  const add = () => setAsking({ kind: 'edit', automation: undefined })
  const open = state?.open ?? []
  const log = state?.log ?? []
  const target = asking?.kind === 'games' ? list.find(({ id }) => id === asking.id) : undefined
  const full = list.length >= MOST_AUTOMATIONS

  return (
    <main className="settings deals mods saves automations">
      <div className="deals-head">
        <div className="mod-title">
          <button type="button" className="icon-button" aria-label="Back to Settings" title="Back to Settings" onClick={props.onBack}><Icon name="chevron" className="left" /></button>
          <h1>Automations</h1>
          <span className="toolbar-gap" />
          {list.length > 0 && <button type="button" className="button primary" disabled={full} title={full ? `You can have up to ${MOST_AUTOMATIONS}` : undefined} onClick={add}><Icon name="plus" />New automation</button>}
          {state && <Menu label="More" items={[
            { label: 'Import…', icon: 'plus', onSelect: () => void change({ do: 'import' }) },
            ...(list.length > 0 ? [{ label: 'Export…', icon: 'save' as const, onSelect: () => void change({ do: 'export' }) }] : [])
          ]} />}
        </div>
      </div>
      <div className="deals-body">
        {!state ? <State title="Not available" text="Automations are not available on this PC." /> : list.length === 0 ? <FirstVisit onAdd={add} /> : (
          <section aria-label="Your automations">
            <ul ref={order.list} className="mod-list auto-list">
              {(moved ?? list).map((automation, at) => {
                const { id, name, icon, before, after, off } = automation
                const problems = problemsOf(automation)
                const uses = usesText(automation, games, collections, userData)
                return (
                  <li key={id} data-off={off} className={order.dragged === id ? 'dragged' : undefined}>
                    {list.length > 1 && <button type="button" className="ov-grip" aria-label={`Move ${name}, place ${at + 1} of ${list.length}. Use the up and down arrows.`} title="Drag to change the order. They run from top to bottom" {...order.handle(id, at)}><Icon name="list" /></button>}
                    <span className="auto-mark"><Icon name={icon} /></span>
                    <div className="mod-words">
                      <span className="save-name"><span className="deal-title" title={name}>{name}</span>{off && <span className="badge">Off</span>}{automation.outside && <span className="badge" title="Its steps after the game also run for games that you start elsewhere">Also started elsewhere</span>}</span>
                      {before.length > 0 && <span className="muted" title={stepsLine(before)}><b>Before</b> <StepsLine steps={before} /></span>}
                      {after.length > 0 && <span className="muted" title={stepsLine(after)}><b>After</b> <StepsLine steps={after} /></span>}
                      <button type="button" className="link auto-uses" aria-label={`${uses}. Choose the games for ${name}`} title={namesOf(having(automation), 20)} onClick={() => setAsking({ kind: 'games', id })}>{uses}</button>
                      {problems.map((step) => <Problem key={step.id} step={step} busy={busy} onUse={() => void change({ do: 'useChanged', id, step: step.id })} onShow={() => void change({ do: 'show', id, step: step.id })} />)}
                    </div>
                    <button type="button" className="button" onClick={() => setAsking({ kind: 'edit', automation })}>Edit</button>
                    <Menu label={`More for ${name}`} items={[
                      { label: 'Choose games', icon: 'library', onSelect: () => setAsking({ kind: 'games', id }) },
                      ...(before.length > 0 && !testing ? [{ label: 'Try the steps before a game', icon: 'play' as const, onSelect: () => void run('automation-test', () => api.testAutomation(id, 'before')) }] : []),
                      ...(after.length > 0 && !testing ? [{ label: 'Try the steps after a game', icon: 'play' as const, onSelect: () => void run('automation-test', () => api.testAutomation(id, 'after')) }] : []),
                      ...(full ? [] : [{ label: 'Duplicate', icon: 'layers' as const, onSelect: () => void change({ do: 'duplicate', id }) }]),
                      { label: 'Delete', icon: 'trash', onSelect: () => setAsking({ kind: 'delete', automation }) }
                    ]} />
                    <input type="checkbox" role="switch" aria-label={`${name} is in use`} title={off ? 'Off for all games' : 'On'} checked={!off} disabled={busy} onChange={({ target }) => void change({ do: 'on', id, on: target.checked })} />
                  </li>
                )
              })}
            </ul>
            <p className="muted auto-note">They run from top to bottom before a game, and from bottom to top after it. You can also switch them in the details of a game, for several selected games, and for a collection.</p>
          </section>
        )}
        {open.length > 0 && (
          <section aria-labelledby="auto-open">
            <h2 id="auto-open">Waiting for a game to close</h2>
            <ul className="mod-list">
              {open.map(({ id, title, automations, asks }) => {
                const game = games.find((one) => one.id === id)
                return (
                  <li key={id}>
                    <div className="mod-words">
                      <span className="deal-title">{title}</span>
                      <span className="muted">{automations.map((one) => list.find((other) => other.id === one)?.name).filter(Boolean).join(', ')}</span>
                      {asks && <span className="mod-share save-calm"><Icon name="info" />{asks === 'old' ? 'It closed a while ago, when this app was not open.' : 'The app cannot see when this game closes.'}</span>}
                    </div>
                    {game && !asks && <button type="button" className="link" onClick={() => props.onShow(game)}>Show the game</button>}
                    <button type="button" className="button" disabled={busy} onClick={() => void change({ do: 'runAfter', game: id })}>Run the steps now</button>
                    <button type="button" className="button" disabled={busy} onClick={() => void change({ do: 'dropAfter', game: id })}>Leave them out</button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        {log.length > 0 && (
          <section aria-labelledby="auto-log">
            <div className="mod-head">
              <h2 id="auto-log">Last runs</h2>
              <button type="button" className="link" onClick={() => setAsking({ kind: 'clear' })}>Clear</button>
            </div>
            <ul className="auto-log">{(allRuns ? log : log.slice(0, FEW_RUNS)).map((one) => <LogLine key={one.id} run={one} now={now} />)}</ul>
            {log.length > FEW_RUNS && !allRuns && <button type="button" className="button mod-more" onClick={() => setAllRuns(true)}>Show all {log.length}</button>}
          </section>
        )}
      </div>

      {asking?.kind === 'edit' && <AutomationEditor api={api} automation={asking.automation} onSave={save} onClose={() => setAsking(undefined)} />}
      {target && uses.get(target.id) && (
        <AutomationGames automation={target} use={uses.get(target.id)!} {...{ games, collections, userData, busy }}
          onAll={(on) => void change({ do: 'all', id: target.id, on })}
          onCollection={(collection, on) => props.onCollection(collection, target.id, on)}
          onGames={(ids, on) => props.onGames(ids, target, on)}
          onClose={() => setAsking(undefined)} />
      )}
      {asking?.kind === 'delete' && (
        <Dialog title={`Delete “${asking.automation.name}”?`} confirm="Delete automation" danger onClose={() => setAsking(undefined)} onConfirm={() => { const { id, name } = asking.automation; setAsking(undefined); void change({ do: 'remove', id }, `Deleted “${name}”.`) }}>
          <Users games={having(asking.automation)} all={asking.automation.all === true} />
          <p>Your files stay where they are. This cannot be undone.</p>
        </Dialog>
      )}
      {asking?.kind === 'clear' && (
        <Dialog title="Clear the last runs?" confirm="Clear" onClose={() => setAsking(undefined)} onConfirm={() => { setAsking(undefined); void change({ do: 'clearLog' }) }}>
          <p>Only this list goes. Your automations stay.</p>
        </Dialog>
      )}
    </main>
  )
}

const Users = ({ games, all }: { games: Game[]; all: boolean }) => (
  <p>{all ? 'It runs for all games now.' : games.length === 0 ? 'No game uses it.' : games.length === 1 ? `${games[0]!.title} uses it.` : `${games.length.toLocaleString('en')} games use it: ${namesOf(games)}.`}</p>
)

function Problem({ step, busy, onUse, onShow }: { step: RunStep; busy: boolean; onUse: () => void; onShow: () => void }) {
  return (
    <span className="mod-share auto-problem">
      <Icon name="warning" />
      <span>{step.file || 'A step'} {PROBLEMS[step.problem!]}</span>
      {step.problem === 'changed' && <><button type="button" className="link" onClick={onShow}>Show the file</button><button type="button" className="link" disabled={busy} onClick={onUse}>Use the changed file</button></>}
    </span>
  )
}

function LogLine({ run, now }: { run: StepRun; now: number }) {
  const { at, ms, automation, step, result, code, output, afterRestart, admin } = run
  const failed = didFail(run)
  const why = failed ? sayWhy(run) : run.why
  const words = <>
    <Icon name={failed ? 'warning' : result === 'done' || result === 'started' ? 'check' : 'info'} />
    <span className="mod-words">
      <span><strong>{step ?? 'Close what was started'}</strong> {admin && <><AdminBadge /> </>}<span className="muted">{automation}, {whereRan(run)}</span></span>
      {why && <span className="auto-why">{why}</span>}
    </span>
    <span className="auto-result">{RESULTS[result]}</span>
    <span className="muted auto-when">{formatRunTime(at, now)}</span>
  </>
  const facts = [code !== undefined && `Code ${code}`, result !== 'left' && result !== 'started' && `Took ${formatTook(ms)}`, afterRestart && 'Ran after a restart of the app'].filter(Boolean).join(' · ')
  return (
    <li data-failed={failed || undefined}>
      {output || facts ? (
        <details>
          <summary>{words}</summary>
          <div className="auto-output"><p className="muted">{facts}</p>{output ? <pre className="selectable">{output}</pre> : result !== 'started' && <p className="muted">{admin ? 'It ran as administrator, so the app cannot see what it wrote.' : 'It wrote nothing.'}</p>}</div>
        </details>
      ) : <div className="auto-line">{words}</div>}
    </li>
  )
}

const FirstVisit = ({ onAdd }: { onAdd: () => void }) => (
  <div className="save-first auto-first">
    <h2>Let your own programs and scripts run with your games</h2>
    <p>Set it up once, give it a name, and it becomes a switch for any game, for a whole collection or for all games. Some ideas:</p>
    <ul className="mod-facts">
      <li><Icon name="heat" /><span><strong>Another fan profile</strong> before a game, and the quiet one after it.</span></li>
      <li><Icon name="drive" /><span><strong>Connect a drive</strong> that a game needs, and wait until it is there.</span></li>
      <li><Icon name="layers" /><span><strong>Open a tool with a game</strong>, such as a map or a tracker, and close it when you have finished.</span></li>
    </ul>
    <p className="muted">It takes {FILE_TYPES} files and shortcuts to them. They run hidden, so that nothing covers your game. Choose only files that you trust, because they can do everything that you can on this PC.</p>
    <div className="save-buttons"><button type="button" className="button primary" onClick={onAdd}><Icon name="plus" />New automation</button></div>
  </div>
)
