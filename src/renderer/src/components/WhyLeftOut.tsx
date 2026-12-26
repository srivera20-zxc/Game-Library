import type { RefObject } from 'react'
import type { Automatic } from '../../../shared/collections'
import type { Game, UserGameData } from '../../../shared/types'
import type { Exception } from '../library'
import { describeRule, describeValue, rulesAgainst } from '../rules'
import { Panel, type Anchor } from './Popup'

interface Props {
  automatic: Automatic
  game: Game
  data: UserGameData | undefined
  now: number
  /** How the game stands without the changes that are not saved yet. */
  exception: Exception
  inside: boolean
  anchor: Anchor
  opener: RefObject<HTMLElement | null>
  onToggle: () => void
  onClose: (refocus: boolean) => void
}

export function WhyLeftOut({ automatic, game, data, now, exception, inside, anchor, opener, onToggle, onClose }: Props) {
  const against = rulesAgainst(automatic, game, data, now)
  const unknown = against.some(({ known }) => !known)
  const byHand = exception === 'out' ? 'You removed it from this collection.' : exception === 'in' ? 'You forced it in.' : ''
  const rules = against.length === 0 ? (byHand ? 'The rules alone would let it in.' : '')
    : automatic.match === 'any' && automatic.rules.length > 1 ? 'It matches none of the rules, and it needs one:'
    : `${byHand ? 'The rules would leave it out too, because of' : 'Left out because of'} ${against.length === 1 ? 'this rule' : 'these rules'}:`
  return (
    <Panel label={`Why ${game.title} is left out`} wide={false} anchor={anchor} opener={opener} onClose={onClose}>
      <div className="why">
        <strong>{game.title}</strong>
        <p>{[byHand, rules].filter(Boolean).join(' ')}</p>
        {against.map(({ rule, known }) => (
          <dl key={JSON.stringify(rule)}>
            <div><dt>Rule</dt><dd>{describeRule(rule)}</dd></div>
            <div><dt>This game</dt><dd>{known ? describeValue(rule.field, game, data, now) : 'Not known'}</dd></div>
          </dl>
        ))}
        {unknown && <p>To let in games whose value is not known, open Edit rules and choose Include them.</p>}
        <button type="button" className="button compact" data-autofocus onClick={() => { onClose(true); onToggle() }}>{inside ? 'Do not force it in' : 'Force it in'}</button>
      </div>
    </Panel>
  )
}
