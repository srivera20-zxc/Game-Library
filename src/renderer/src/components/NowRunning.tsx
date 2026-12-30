import type { Game } from '../../../shared/types'
import { Cover } from './Cover'

/** The open games, with a way to close them. */
export function NowRunning({ games, onShow, onClose }: { games: Game[]; onShow: (game: Game) => void; onClose: (game: Game, force: boolean) => void }) {
  if (games.length === 0) return null
  return (
    <section className="now-running" aria-label="Now running">
      <h2>Now running</h2>
      <ul>
        {games.map((game) => (
          <li key={game.id}>
            <button type="button" className="now-cover" tabIndex={-1} aria-hidden="true" onClick={() => onShow(game)}><Cover game={game} titled={false} eager /></button>
            <button type="button" className="now-title" title={`Show ${game.title}`} onClick={() => onShow(game)}>{game.title}</button>
            <div>
              <button type="button" className="button" aria-label={`Close ${game.title}`} onClick={() => onClose(game, false)}>Close</button>
              <button type="button" className="button quit" aria-label={`Force quit ${game.title}`} title="End it at once, as Task Manager does" onClick={() => onClose(game, true)}>Force quit</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
