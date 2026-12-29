/** What the page can say about the overlay in one game. It never says more than the app knows. */
import type { FixedGame, OverlayConfig, OverlayGame, OverlayState, OverlayWarning, Spot } from '../../shared/overlay'

export type Tone = 'good' | 'warn' | 'wait'

/** A game with a row: open, or with a warning that the user has not answered yet. */
export type Row = Omit<OverlayGame, 'state'> & { state: OverlayGame['state']; closed?: true }

export const rowsOf = ({ games = [], warning }: Partial<OverlayState> = {}): Row[] =>
  !warning || games.some(({ program }) => program === warning.program) ? games : [...games, { ...warning, closed: true }]

/** Text below these is easy to miss in a game. */
const CLEAR = { textOpacity: 60, size: 11 }

export const STATES: Record<OverlayGame['state'], { label: string; tone: Tone }> = {
  showing: { label: 'Showing', tone: 'good' },
  starting: { label: 'Starting', tone: 'wait' },
  waiting: { label: 'Not showing now', tone: 'wait' },
  absent: { label: 'Not showing', tone: 'warn' },
  doubtful: { label: 'May not show', tone: 'warn' },
  restart: { label: 'Restart the game to see it', tone: 'wait' },
  lost: { label: 'Not showing', tone: 'warn' }
}

export const FIXED: Record<FixedGame['state'], string> = { restart: 'Shows after its next start', works: 'It works', still: 'It did not help', lost: 'The overlay is gone since' }

export const noticeOf = ({ title, state }: OverlayWarning): string =>
  state === 'lost' ? `The overlay is gone in ${title} since its fix. You can undo that.` : `The overlay may not show in ${title}. If you did not see it, there is a fix.`

/** Where a button leads. The first three change something, the others go to a place on the page. */
export type Step = 'on' | 'fix' | 'undo' | 'sources' | 'windowed' | 'textOpacity' | 'size' | 'spot'
export interface Check {
  id: 'on' | 'rivatuner' | 'game' | 'directx' | 'text'
  tone: Tone
  title: string
  text?: string
  step?: Step
}

const PLACES: Record<Spot, string> = {
  topLeft: 'in the top left corner', top: 'at the top', topRight: 'in the top right corner', left: 'at the left', right: 'at the right',
  bottomLeft: 'in the bottom left corner', bottom: 'at the bottom', bottomRight: 'in the bottom right corner'
}

export interface Scene {
  on: boolean
  /** RivaTuner is open. Undefined: not known yet. */
  riva?: boolean
  game?: Row
  fixed?: FixedGame['state']
  config: OverlayConfig
}

/** The usual causes, the most common ones first. */
export function checksFor(title: string, { on, riva, game, fixed, config }: Scene): Check[] {
  const checks: Check[] = []
  if (!on) checks.push({ id: 'on', tone: 'warn', title: 'The overlay is off', step: 'on' })
  if (riva !== undefined) checks.push(riva ? { id: 'rivatuner', tone: 'good', title: 'RivaTuner is open' } : { id: 'rivatuner', tone: 'warn', title: 'RivaTuner is not open', text: 'It draws the overlay inside the game.', step: 'sources' })
  const state = game?.closed ? undefined : game?.state
  // Without these two, nothing is known about the game.
  if (on && riva !== false) checks.push(attached(title, state, config))
  const directx = mixUp(game?.state, game?.api, fixed)
  if (directx) checks.push(directx)
  checks.push(text(config))
  return checks
}

function attached(title: string, state: Row['state'] | undefined, { windowed }: OverlayConfig): Check {
  if (!state) return { id: 'game', tone: 'wait', title: `${title} is not open`, text: 'Open it and wait about 20 seconds.' }
  if (state === 'starting') return { id: 'game', tone: 'wait', title: 'The game has just started', text: 'The overlay can take about 20 seconds.' }
  if (state === 'absent') return { id: 'game', tone: 'warn', title: 'RivaTuner is not in this game', text: 'Some online games keep it out to stop cheating. If this is not one of them, restart RivaTuner and then the game.' }
  if (state === 'lost') return { id: 'game', tone: 'warn', title: 'RivaTuner is no longer in this game', text: 'That came with the fix for DirectX 10, so undo it and restart the game.', step: 'undo' }
  if (state === 'waiting') return { id: 'game', tone: 'wait', title: 'RivaTuner is in this game, but shows nothing now', text: windowed ? 'The overlay comes back when you are in the game.' : 'The overlay shows while a game fills the screen.', ...(!windowed && { step: 'windowed' as const }) }
  return { id: 'game', tone: 'good', title: 'RivaTuner is in this game' }
}

function mixUp(state: Row['state'] | undefined, api: string | undefined, fixed: FixedGame['state'] | undefined): Check | undefined {
  const id = 'directx'
  if (!state && fixed === 'restart') return { id, tone: 'wait', title: 'Fixed. It shows from the next start' }
  if (state === 'restart') return { id, tone: 'wait', title: 'Fixed. Restart the game to see it', text: 'RivaTuner no longer takes this game for DirectX 10.' }
  if (state === 'doubtful' && fixed === 'still') return { id, tone: 'warn', title: 'The fix for DirectX 10 did not help', text: 'You can undo it.', step: 'undo' }
  if (state === 'doubtful') return { id, tone: 'warn', title: 'RivaTuner may have mistaken this game for DirectX 10', text: 'It then draws where you cannot see it. Windows asks for permission for the fix, and the game must be restarted.', step: 'fix' }
  if (state !== 'showing' && state !== 'waiting') return undefined
  if (api === 'DirectX 10') return { id, tone: 'good', title: 'RivaTuner takes this game for DirectX 10', text: 'You said that you see the overlay. If you do not, fix it. Windows asks for permission, and the game must be restarted.', step: 'fix' }
  return { id, tone: 'good', title: 'Not mistaken for DirectX 10' }
}

function text({ look: { textOpacity, size }, spot }: OverlayConfig): Check {
  const id = 'text'
  const place = `It is ${PLACES[spot]}.`
  if (textOpacity < CLEAR.textOpacity) return { id, tone: 'warn', title: `Your text is only ${textOpacity}% visible`, text: place, step: 'textOpacity' }
  if (size < CLEAR.size) return { id, tone: 'warn', title: `Your text is only ${size} px high`, text: place, step: 'size' }
  return { id, tone: 'good', title: 'Your text is easy to see', text: place, step: 'spot' }
}

/** The file that the fix writes, for who wants to do it by hand. */
export const PROFILE = '[RendererDirect3D10]\r\nEnable=0\r\n'
