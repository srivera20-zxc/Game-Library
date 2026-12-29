import { useState, type ReactNode } from 'react'
import type { FixedGame, GameAnswer, OverlayConfig, OverlayState } from '../../../shared/overlay'
import type { Game, LibraryApi } from '../../../shared/types'
import { copy } from '../copy'
import { checksFor, FIXED, PROFILE, rowsOf, STATES, type Check, type Row, type Step, type Tone } from '../overlay-help'
import '../overlay-status.css'
import { Cover } from './Cover'
import { Dialog } from './Dialog'
import { Icon, type IconName } from './Icon'
import { useRivatuner } from './OverlaySources'
import { Category } from './SettingsParts'

const TONES: Record<Tone, IconName> = { good: 'check', warn: 'warning', wait: 'clock' }
const ASKING = 'Waiting for Windows…'

/** A game that the user wants to know more about. */
export interface Help {
  program: string
  title: string
  /** Why its fix did not work. */
  error?: string
}

/** Does what the user chose for a game. `busy`: the program that Windows is asking about. */
export function useAnswers(api: LibraryApi, help: Help | undefined, onHelp: (help?: Help) => void) {
  const [busy, setBusy] = useState<string>()
  const answer = async ({ program, title }: Pick<Row, 'program' | 'title'>, what: GameAnswer) => {
    setBusy(program)
    if (help?.error) onHelp({ program, title })
    const result = await api.answerOverlayGame(program, what).catch(() => ({ ok: false as const, error: 'That did not work. Try again.' }))
    setBusy(undefined)
    // The steps to do it by hand are there too.
    if (!result.ok) onHelp({ program, title, error: result.error })
    // The button is gone, and the keyboard would start again at the top of the page.
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return
      const near = document.querySelector('dialog[open] [type="submit"]') ?? [...document.querySelectorAll('[data-program]')].find((row) => row.getAttribute('data-program') === program)?.querySelector('.link')
      if (near instanceof HTMLElement) near.focus({ preventScroll: true })
    })
  }
  return { busy, answer }
}
export type Answers = ReturnType<typeof useAnswers>

interface StatusProps {
  api: LibraryApi
  state: OverlayState | undefined
  games: readonly Game[]
  /** How to turn it on and off, or nothing without a shortcut. */
  keys?: string
  answers: Answers
  onHelp: (help: Help) => void
  onSources: () => void
  /** The buttons of the overlay. */
  children: ReactNode
}

/** Whether the overlay is on, and a row for each game that is open. */
export function OverlayStatus({ api, state, games, keys, answers, onHelp, onSources, children }: StatusProps) {
  const on = state?.on === true
  const closed = useRivatuner(api, state) === false
  const rows = rowsOf(state)
  return (
    <section className="ov-status" aria-label="Status" data-state={!on ? 'off' : closed ? 'blocked' : 'on'}>
      <div className="ov-status-head">
        <span className="ov-dot" aria-hidden="true" />
        <div role="status">
          <h2>Overlay is {on ? 'on' : 'off'}{on && closed && ', but cannot show'}</h2>
          <p className="muted">{state?.preview ? 'Example numbers are on your screen now. Your changes show there at once.' : keys ? `${keys} turns it ${on ? 'off' : 'on'}` : ''}</p>
        </div>
        {children}
      </div>
      <div className="ov-games" aria-live="polite">
        {on && closed ? (
          <div className="ov-empty"><p>RivaTuner is not open. It draws the overlay inside the game.</p><button type="button" className="button" onClick={onSources}>How to fix it</button></div>
        ) : rows.length > 0 ? (
          <ul data-many={rows.length > 1 || undefined}>{rows.map((row) => <GameRow key={row.program.toLowerCase()} row={row} game={games.find(({ id }) => id === row.gameId)} still={isStill(state, row)} answers={answers} onHelp={onHelp} />)}</ul>
        ) : (
          <div className="ov-empty"><p className="muted">{on ? 'No game is open. The overlay shows by itself when one starts.' : 'Nothing shows in games while it is off.'}</p></div>
        )}
      </div>
    </section>
  )
}

/** Its fix is there and did not help, so there is only the way back. */
const isStill = (state: OverlayState | undefined, { program }: Row) => state?.fixed?.some((one) => one.program === program && one.state === 'still') ?? false

function GameRow({ row, game, still, answers: { busy, answer }, onHelp }: { row: Row; game: Game | undefined; still: boolean; answers: Answers; onHelp: (help: Help) => void }) {
  const { program, title, state, playing, closed } = row
  const { label, tone } = STATES[state]
  const change = state === 'lost' || (state === 'doubtful' && still) ? 'undo' : state === 'doubtful' ? 'fix' : undefined
  return (
    <li className="ov-game" data-program={program} data-tone={tone}>
      <Cover game={game ?? { id: program, title }} titled={false} eager />
      <div className="ov-game-name">
        <h3 title={title}>{title}</h3>
        <p className="muted">{closed ? 'Not open now' : playing ? 'Playing now' : 'In the background'}</p>
      </div>
      <p className="ov-game-state"><Icon name={TONES[tone]} />{label}</p>
      <div className="ov-game-actions">
        <button type="button" className="link" aria-label={`Can’t see it in ${title}?`} onClick={() => onHelp({ program, title })}>Can’t see it?</button>
        {change && (
          <button type="button" className={`button ${change === 'fix' ? 'primary' : ''}`} aria-label={`${change === 'fix' ? 'Fix it' : 'Undo the fix'} in ${title}`} title="Windows asks for permission" disabled={busy !== undefined} onClick={() => void answer(row, change)}>
            {busy === program ? ASKING : change === 'fix' ? 'Fix it' : 'Undo the fix'}
          </button>
        )}
      </div>
    </li>
  )
}

const STEPS: Record<Step, string> = { on: 'Turn on', fix: 'Fix it', undo: 'Undo the fix', sources: 'How to fix it', windowed: 'Change', textOpacity: 'Change', size: 'Change', spot: 'Change' }

interface HelpProps {
  api: LibraryApi
  help: Help
  state: OverlayState | undefined
  /** What games show now, without changes that are not saved. */
  config: OverlayConfig
  answers: Answers
  onTurnOn: () => void
  /** Closes this and goes there. */
  onGo: (place: Exclude<Step, 'on' | 'fix' | 'undo'>) => void
  onClose: () => void
}

export function HelpDialog({ api, help, state, config, answers: { busy, answer }, onTurnOn, onGo, onClose }: HelpProps) {
  const { program, title, error } = help
  const game = rowsOf(state).find((row) => row.program === program)
  const fixed = state?.fixed?.find((one) => one.program === program)?.state
  const checks = checksFor(title, { on: state?.on === true, riva: useRivatuner(api, state), game, fixed, config })
  const act = (step: Step) => (step === 'on' ? onTurnOn() : step === 'fix' || step === 'undo' ? void answer(help, step) : onGo(step))
  const button = ({ id, step }: Check) => step && (
    <button type="button" className={`button ${step === 'fix' && game?.state === 'doubtful' ? 'primary' : ''}`} disabled={busy !== undefined && (step === 'fix' || step === 'undo')} aria-describedby={`help-${id}`} onClick={() => act(step)}>
      {busy === program && (step === 'fix' || step === 'undo') ? ASKING : STEPS[step]}
    </button>
  )
  const byHand = error !== undefined || checks.some(({ step }) => step === 'fix')
  return (
    <Dialog title={`Can’t see the overlay in ${title}?`} readOnly plain confirm="Close" error={error} onConfirm={onClose} onClose={onClose}
      aside={game?.state === 'doubtful' && <button type="button" className="button" onClick={() => { void answer(help, 'seen'); onClose() }}>I can see it now</button>}>
      <ul className="ov-checks">
        {checks.map((check) => (
          <li key={check.id} data-tone={check.tone}>
            <Icon name={TONES[check.tone]} />
            <div id={`help-${check.id}`}><h3>{check.title}</h3>{check.text && <p>{check.text}</p>}</div>
            {button(check)}
          </li>
        ))}
      </ul>
      {checks.every(({ tone }) => tone === 'good') && (
        <div className="ov-tries"><p>Nothing looks wrong here. This can still help:</p><ol><li>Restart the game.</li><li>Close RivaTuner, open it again, and then the game.</li><li>In the game’s settings, try full screen or borderless.</li></ol></div>
      )}
      {byHand && <ByHand key={error} program={program} open={error !== undefined} onFolder={() => void answer(help, 'folder')} />}
    </Dialog>
  )
}

/** The same fix, without this app. */
function ByHand({ program, open, onFolder }: { program: string; open: boolean; onFolder: () => void }) {
  const [copied, setCopied] = useState<string>()
  const file = `${program}.cfg`
  const copyable = (text: string, what: string) => (
    <span className="ov-copy"><code>{text.trim()}</code><button type="button" className="button compact" aria-label={`Copy ${what}`} onClick={() => copy(text) && setCopied(what)}>{copied === what ? 'Copied' : 'Copy'}</button></span>
  )
  return (
    <details className="more ov-by-hand" open={open}>
      <summary>How to fix it yourself</summary>
      <ol>
        <li>Open Notepad and paste these two lines. {copyable(PROFILE, 'the two lines')}</li>
        <li>Save it on your desktop as “All files”, with this name. {copyable(file, 'the name')}</li>
        <li>Move the file into RivaTuner’s folder for games. Windows asks for permission. <button type="button" className="link" onClick={onFolder}>Open the folder</button></li>
        <li>Restart the game.</li>
      </ol>
      <p>If the folder has a file with that name already, add the two lines at its end instead, or only the second one if the first is there. To undo it, delete them again.</p>
    </details>
  )
}

/** Games whose settings in RivaTuner this app has changed. */
export function FixedGames({ fixed, answers: { busy, answer } }: { fixed: FixedGame[]; answers: Answers }) {
  if (fixed.length === 0) return null
  return (
    <Category id="fixed" title="Fixed games" icon="check" summary={fixed.map(({ title }) => title).join(' · ')}>
      <div className="part"><p>RivaTuner took these games for DirectX 10, so the app turned that off for them in RivaTuner’s settings.</p></div>
      <ul className="ov-fixed">
        {fixed.map((game) => (
          <li key={game.program} data-program={game.program}>
            <div><h3>{game.title}</h3><p className="muted">{FIXED[game.state]}</p></div>
            <button type="button" className="button" aria-label={`Undo the fix in ${game.title}`} title="Windows asks for permission" disabled={busy !== undefined} onClick={() => void answer(game, 'undo')}>{busy === game.program ? ASKING : 'Undo'}</button>
          </li>
        ))}
      </ul>
    </Category>
  )
}
