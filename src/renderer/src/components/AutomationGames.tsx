import { useMemo, useState } from 'react'
import type { Automation } from '../../../shared/automations'
import { normalise } from '../../../shared/collections'
import { isExtra } from '../../../shared/extras'
import type { Collection, Game, UserGameData } from '../../../shared/types'
import type { Use } from '../automations'
import { Cover } from './Cover'
import { Dialog } from './Dialog'
import { Icon } from './Icon'

interface Props {
  automation: Automation
  use: Use
  games: Game[]
  collections: Collection[]
  userData: Record<string, UserGameData>
  busy: boolean
  onAll: (on: boolean) => void
  onCollection: (collection: Collection, on: boolean) => void
  onGames: (ids: string[], on: boolean) => void
  onClose: () => void
}

/** More would make the list slow. The search finds the rest. */
const MOST_ROWS = 200

/** Which games have an automation. Each switch counts at once, like the ones in the details of a game. */
export function AutomationGames({ automation, use, games, collections, userData, busy, onAll, onCollection, onGames, onClose }: Props) {
  const { id, name } = automation
  const [search, setSearch] = useState('')
  const [only, setOnly] = useState(false)
  // Those that had it when this opened stay on show, so that a wrong click is easy to take back.
  const [first] = useState(() => new Set(games.filter((game) => use.choices.get(game.id)?.on || userData[game.id]?.automations?.[id] !== undefined).map((game) => game.id)))
  const offered = useMemo(() => games.filter((game) => game.installed || first.has(game.id)).sort((a, b) => a.title.localeCompare(b.title)), [games, first])
  const wanted = normalise(search)
  const shown = offered.filter((game) => (!only || first.has(game.id) || use.choices.get(game.id)?.on) && normalise(game.title).includes(wanted))
  const on = offered.filter((game) => use.choices.get(game.id)?.on).length

  const why = (game: Game): string => {
    const usual = use.usual.get(game.id)
    const now = use.choices.get(game.id)
    if (!usual?.on) return automation.all && isExtra(game, userData[game.id]) ? 'Not a game, so only its own switch counts' : ''
    const from = usual.from === 'all' ? 'all games' : `“${usual.collection}”`
    return now?.on ? `On for ${from}` : `Off for this game only`
  }
  return (
    <Dialog wide readOnly plain title={`Games with “${name}”`} confirm="Done" onConfirm={onClose} onClose={onClose}>
      <div className="auto-games">
        <section className="switch-row">
          <div>
            <label htmlFor="auto-all">All games</label>
            <p id="auto-all-help">Also those that you add later. Turn it off below for the ones that do not need it.</p>
          </div>
          <input type="checkbox" role="switch" id="auto-all" aria-describedby="auto-all-help" checked={automation.all === true} disabled={busy} onChange={(event) => onAll(event.target.checked)} />
        </section>
        {collections.length > 0 && (
          <section aria-labelledby="auto-collections">
            <h3 id="auto-collections">Collections</h3>
            <div className="auto-collections">
              {collections.map((collection) => (
                <label key={collection.name} className="check">
                  <input type="checkbox" checked={collection.automations?.includes(id) === true} disabled={busy} onChange={(event) => onCollection(collection, event.target.checked)} />
                  <span title={collection.name}>{collection.name}</span>
                </label>
              ))}
            </div>
          </section>
        )}
        <section aria-labelledby="auto-single">
          <h3 id="auto-single">Games <span className="muted">{on.toLocaleString('en')} of {offered.length.toLocaleString('en')}</span></h3>
          <div className="excluded-bar">
            <div className="segmented words" role="group" aria-label="Show">
              <button type="button" aria-pressed={!only} onClick={() => setOnly(false)}>Installed</button>
              <button type="button" aria-pressed={only} onClick={() => setOnly(true)}>With it</button>
            </div>
            <div className="search">
              <Icon name="search" />
              <input data-autofocus type="text" aria-label="Search these games" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} />
            </div>
          </div>
          {shown.length === 0 ? <p className="excluded-none">{wanted ? 'No games match your search.' : 'No game has it yet.'}</p> : (
            <ul className="auto-rows">
              {shown.slice(0, MOST_ROWS).map((game) => (
                <li key={game.id}>
                  <label>
                    <Cover game={game} />
                    <span className="mod-words"><span>{game.title}</span>{why(game) && <span className="muted">{why(game)}</span>}</span>
                    <input type="checkbox" role="switch" checked={use.choices.get(game.id)?.on === true} disabled={busy} onChange={(event) => onGames([game.id], event.target.checked)} />
                  </label>
                </li>
              ))}
            </ul>
          )}
          {shown.length > MOST_ROWS && <p className="muted">The first {MOST_ROWS} of {shown.length.toLocaleString('en')}. Search to find the others.</p>}
        </section>
      </div>
    </Dialog>
  )
}
