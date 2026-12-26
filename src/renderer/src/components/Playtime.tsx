import { useState } from 'react'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { gameCount } from '../format'
import type { Run } from '../useLibrary'
import { Dialog } from './Dialog'

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  pending: ReadonlySet<string>
  run: Run
}

export function Playtime({ api, snapshot, pending, run }: Props) {
  const [asking, setAsking] = useState(false)
  const { settings, countedGames = 0 } = snapshot
  return (
    <section className="card" aria-labelledby="playtime-title">
      <div className="switch-row">
        <div>
          <label htmlFor="countPlaytime">Count hours for games whose store does not</label>
          <p id="countPlaytime-help">For example Game Pass games, and Steam games without a key. Counts only games that you start with Play in this app. When the store gives its own hours, those are shown instead.</p>
        </div>
        <input type="checkbox" role="switch" id="countPlaytime" aria-describedby="countPlaytime-help" checked={settings.countPlaytime !== false} disabled={pending.has('countPlaytime')} onChange={(event) => run('countPlaytime', () => api.updateSettings({ countPlaytime: event.target.checked }))} />
      </div>
      <p className="card-text">{countedGames === 0 ? 'Nothing has been counted yet.' : `The app has counted for ${gameCount(countedGames)}. The numbers stay on this PC.`}</p>
      {countedGames > 0 && (
        <button type="button" className="button card-button" disabled={pending.has('clearPlaytime')} onClick={() => setAsking(true)}>Delete counted hours</button>
      )}
      {asking && (
        <Dialog title="Delete counted hours?" confirm="Delete" danger onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); void run('clearPlaytime', () => api.clearPlaytime(), 'The counted hours were deleted.') }}>
          <p>This deletes the hours and last played dates that this app counted for {gameCount(countedGames)}. It cannot be undone. Numbers from the stores stay.</p>
        </Dialog>
      )}
    </section>
  )
}
