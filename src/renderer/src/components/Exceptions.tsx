import { useState } from 'react'
import type { Game } from '../../../shared/types'
import type { Exception } from '../library'
import { Cover } from './Cover'
import { Dialog } from './Dialog'

const CHOICES: Record<Exception, [label: string, hint: string]> = {
  in: ['Always in', 'In this collection, whatever the rules say'],
  rules: ['By rules', 'In this collection only while it matches the rules'],
  out: ['Excluded', 'Never in this collection, even when it matches the rules']
}

interface Props {
  name: string
  included: Game[]
  excluded: Game[]
  onSave: (choices: Map<string, Exception>) => void
  onClose: () => void
}

/** The games that do not simply follow the rules of an automatic collection. */
export function Exceptions({ name, included, excluded, onSave, onClose }: Props) {
  const [choices, setChoices] = useState(() => new Map<string, Exception>([...included.map(({ id }) => [id, 'in'] as const), ...excluded.map(({ id }) => [id, 'out'] as const)]))
  // A game stays where it was until this is saved, so that nothing moves under the pointer.
  const list = (title: string, about: string, games: Game[]) => (
    <section className="exceptions" aria-label={title}>
      <h3>{title}</h3>
      <p className="muted">{games.length > 0 ? about : 'None.'}</p>
      <ul>
        {games.map((game) => (
          <li key={game.id}>
            <span className="exception-cover"><Cover game={game} /></span>
            <span className="exception-title" title={game.title}>{game.title}</span>
            <div className="segmented words" role="group" aria-label={game.title}>
              {(Object.keys(CHOICES) as Exception[]).map((choice) => (
                <button key={choice} type="button" title={CHOICES[choice][1]} aria-pressed={choices.get(game.id) === choice} onClick={() => setChoices(new Map(choices).set(game.id, choice))}>{CHOICES[choice][0]}</button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <Dialog wide title={`Exceptions in “${name}”`} confirm="Save" onConfirm={() => onSave(choices)} onClose={onClose}>
      {list('Excluded', 'You took these out, so the rules skip them.', excluded)}
      {list('Always in', 'You added these by hand, so they stay whatever the rules say.', included)}
      <p className="muted exceptions-note">To always include another game, right-click it and choose Add to collection.</p>
    </Dialog>
  )
}
